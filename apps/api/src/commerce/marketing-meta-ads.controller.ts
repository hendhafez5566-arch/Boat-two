import { readAdAttribution } from './marketing-ad-attribution';
import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../auth/decorators';
import type { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { DatabaseService } from '../database/database.service';
import { env } from '../config/env';
import { CryptoService } from '../messaging/crypto.service';
import { inspectMetaMessagingPermission } from '../messaging/meta-messaging-inspection';
import { PlansService } from '../plans/plans.service';
import { GRAPH } from '../messaging/adapters/adapter';
import type { PoolClient } from 'pg';

const identifier = z.string().regex(/^\d{1,32}$/);
const credentials = z.object({ token: z.string().trim().min(20).max(4096), accountId: identifier });
const pagination = z.object({
  kind: z.enum(['ads', 'campaigns']).default('ads'),
  after: z.string().max(2048).optional(),
});
type Account = {
  id: string;
  provider_id: string;
  name: string;
  currency: string;
  credentials_enc: string;
};
type Row = Record<string, unknown>;
const metric = (value: unknown) =>
  typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value))
    ? value
    : null;

@Controller('commerce/social/meta-ads')
@Roles('owner', 'admin')
export class MarketingMetaAdsController {
  constructor(
    private readonly db: DatabaseService,
    private readonly crypto: CryptoService,
    private readonly plans: PlansService,
  ) {}

  private async allowed(c: PoolClient) {
    if ((await this.plans.getTenantPlan(c)).features.social_ads === false)
      throw new ForbiddenException('Ads management is disabled in this plan');
  }

  private async request(
    token: string,
    path: string,
    fields: Record<string, string> = {},
    body?: Row,
  ): Promise<Row> {
    try {
      const url = new URL(GRAPH + '/' + path);
      url.search = new URLSearchParams(fields).toString();
      const response = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: 'Bearer ' + token,
          ...(body && { 'Content-Type': 'application/json' }),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        ...(body && { body: JSON.stringify(body) }),
      });
      if (response.ok) return await response.json();
      const result = await response.json().catch(() => null);
      const code = Number.isInteger(result?.error?.code) ? ' (Meta ' + result.error.code + ')' : '';
      throw new BadGatewayException('Meta rejected the operation' + code);
    } catch (error) {
      if (error instanceof BadGatewayException) throw error;
      throw new BadGatewayException('Meta response unavailable');
    }
  }

  private async account(tenant: string, id: string) {
    return this.db.withTenant(tenant, async (c) => {
      await this.allowed(c);
      const row = (
        await c.query<Account>(
          'SELECT * FROM marketing_meta_ad_accounts WHERE id=$1 AND disconnected_at IS NULL',
          [id],
        )
      ).rows[0];
      if (!row) throw new BadRequestException('Ad account not found');
      return { row, token: this.crypto.decrypt<{ token: string }>(row.credentials_enc).token };
    });
  }

  @Get('attribution') attribution(@Req() req: AuthedRequest, @Query() query: unknown) {
    const { from, until } = parse(z.object({ from: z.iso.date(), until: z.iso.date() }), query);
    const duration = Date.parse(until) - Date.parse(from);
    if (duration < 0 || duration > 365 * 86400_000)
      throw new BadRequestException('Choose an ordered reporting range of up to 366 days');
    return this.db.withTenant(req.user.tenantId, async (c) => {
      await this.allowed(c);
      return readAdAttribution(c, req.user.tenantId, from, until);
    });
  }

  @Get('accounts') list(@Req() req: AuthedRequest) {
    return this.db.withTenant(req.user.tenantId, async (c) => {
      await this.allowed(c);
      const accounts = (
        await c.query(
          'SELECT id,provider_id,name,currency FROM marketing_meta_ad_accounts WHERE disconnected_at IS NULL ORDER BY name,id',
        )
      ).rows;
      return {
        accounts,
        oauthEnabled:
          !!env.META_APP_ID &&
          !!env.META_APP_SECRET &&
          (env.META_CONNECT_ENABLED === 'true' || env.EXTERNAL_DELIVERY_ENABLED === 'true'),
        externalWritesEnabled: env.EXTERNAL_DELIVERY_ENABLED === 'true',
      };
    });
  }

  @Post('accounts') connect(@Req() req: AuthedRequest, @Body() raw: unknown) {
    const { token, accountId } = parse(credentials, raw);
    return this.saveAccount(req.user, token, accountId);
  }

  private async oauthSession(user: AuthedRequest['user'], sessionId?: string) {
    return this.db.withTenant(user.tenantId, async (c) => {
      await this.allowed(c);
      const session = (
        await c.query<{ id: string; assets_enc: string }>(
          `SELECT id,assets_enc FROM meta_connections WHERE kind='ads' AND consumed
          AND assets_enc IS NOT NULL AND expires_at>now() AND user_id=$1
          AND ($2::uuid IS NULL OR id=$2) ORDER BY created_at DESC LIMIT 1`,
          [user.userId, sessionId ?? null],
        )
      ).rows[0];
      return (
        session && { id: session.id, ...this.crypto.decrypt<{ token: string }>(session.assets_enc) }
      );
    });
  }

  @Get('oauth/accounts') async oauthAccounts(
    @Req() req: AuthedRequest,
    @Query('after') cursor?: string,
  ) {
    const after = parse(z.string().max(2048).optional(), cursor);
    const session = await this.oauthSession(req.user);
    if (!session) return { items: [], sessionId: null, nextCursor: null };
    const result = await this.request(session.token, 'me/adaccounts', {
      fields: 'account_id,name,currency,user_tasks',
      limit: '50',
      ...(after && { after }),
    });
    if (!Array.isArray(result.data))
      throw new BadGatewayException('Meta returned an invalid account list');
    const paging = result.paging as { next?: string; cursors?: { after?: string } } | undefined;
    return {
      sessionId: session.id,
      items: result.data
        .filter(
          (item) =>
            identifier.safeParse(item?.account_id).success &&
            Array.isArray(item?.user_tasks) &&
            item.user_tasks.some((task: string) => ['MANAGE', 'ADVERTISE'].includes(task)),
        )
        .map((item) => ({ id: item.account_id, name: item.name, currency: item.currency })),
      nextCursor: paging?.next ? (paging.cursors?.after ?? null) : null,
    };
  }

  @Post('oauth/attach') async oauthAttach(@Req() req: AuthedRequest, @Body() raw: unknown) {
    const { sessionId, accountId } = parse(
      z.object({ sessionId: z.uuid(), accountId: identifier }),
      raw,
    );
    const session = await this.oauthSession(req.user, sessionId);
    if (!session)
      throw new BadRequestException('Meta authorization expired; reconnect on Facebook');
    return this.saveAccount(req.user, session.token, accountId, session.id);
  }

  @Get('accounts/:id/health') async health(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { token } = await this.account(req.user.tenantId, id);
    const management = await inspectMetaMessagingPermission(token, 'ads_management');
    const read =
      management.status === 'missing_permission'
        ? await inspectMetaMessagingPermission(token, 'ads_read')
        : management;
    return {
      status: read.status,
      expiresAt: read.expiresAt,
      canManage: management.status === 'granted',
    };
  }

  @Delete('accounts/:id') disconnect(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.db.withTenant(req.user.tenantId, async (c) => {
      const result = await c.query(
        "UPDATE marketing_meta_ad_accounts SET disconnected_at=now(),credentials_enc='' WHERE id=$1 AND disconnected_at IS NULL",
        [id],
      );
      if (!result.rowCount) throw new BadRequestException('Ad account not found');
      await c.query(
        "INSERT INTO audit_logs(tenant_id,actor_id,action,resource_type,resource_id) VALUES($1,$2,'disconnect','marketing_meta_ad_accounts',$3)",
        [req.user.tenantId, req.user.userId, id],
      );
      return { disconnected: true };
    });
  }

  private saveAccount(
    user: AuthedRequest['user'],
    token: string,
    accountId: string,
    sessionId?: string,
  ) {
    const { tenantId, userId } = user;
    return this.db.withTenant(tenantId, async (c) => {
      await this.allowed(c);
      if (
        (await inspectMetaMessagingPermission(token, 'ads_read')).status !== 'granted' &&
        (await inspectMetaMessagingPermission(token, 'ads_management')).status !== 'granted'
      )
        throw new ForbiddenException(
          'Meta ads_read or ads_management permission is required for this app',
        );
      const row = await this.request(token, 'act_' + accountId, {
        fields: 'id,account_id,name,currency' + (sessionId ? ',user_tasks' : ''),
      });
      if (
        row.account_id !== accountId ||
        typeof row.currency !== 'string' ||
        !/^[A-Z]{3}$/.test(row.currency)
      )
        throw new BadRequestException('Meta did not verify the selected account');
      if (
        sessionId &&
        (!Array.isArray(row.user_tasks) ||
          !row.user_tasks.some((task) => ['MANAGE', 'ADVERTISE'].includes(task)))
      )
        throw new ForbiddenException('Meta ad account management access is required');
      if (
        sessionId &&
        !(
          await c.query(
            "UPDATE meta_connections SET assets_enc=NULL WHERE id=$1 AND kind='ads' AND user_id=$2 AND assets_enc IS NOT NULL AND expires_at>now()",
            [sessionId, userId],
          )
        ).rowCount
      )
        throw new BadRequestException('Meta authorization expired or already used');
      const saved = (
        await c.query<{ id: string }>(
          `INSERT INTO marketing_meta_ad_accounts(tenant_id,provider_id,name,currency,credentials_enc)
         VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,provider_id) DO UPDATE
         SET name=excluded.name,currency=excluded.currency,credentials_enc=excluded.credentials_enc,disconnected_at=NULL
         RETURNING id`,
          [
            tenantId,
            accountId,
            typeof row.name === 'string' ? row.name.slice(0, 160) : accountId,
            row.currency,
            this.crypto.encrypt({ token }),
          ],
        )
      ).rows[0];
      await c.query(
        "INSERT INTO audit_logs(tenant_id,actor_id,action,resource_type,resource_id) VALUES($1,$2,'connect','marketing_meta_ad_accounts',$3)",
        [tenantId, userId, saved.id],
      );
      return saved;
    });
  }

  @Get('accounts/:id/objects') objects(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: unknown,
  ) {
    const { kind, after } = parse(pagination, query);
    return this.readObjects(req.user.tenantId, id, kind, after);
  }

  private async readObjects(tenant: string, id: string, kind: 'ads' | 'campaigns', after?: string) {
    const { row, token } = await this.account(tenant, id);
    const fields =
      'id,name,status,effective_status' +
      (kind === 'ads' ? ',campaign_id,ad_review_feedback' : ',objective');
    const result = await this.request(token, 'act_' + row.provider_id + '/' + kind, {
      fields,
      limit: '25',
      ...(after && { after }),
    });
    if (!Array.isArray(result.data))
      throw new BadGatewayException('Meta returned an invalid object list');
    const paging = z
      .object({
        next: z.string().optional(),
        cursors: z.object({ after: z.string().max(2048).optional() }).optional(),
      })
      .safeParse(result.paging);
    const links =
      kind === 'ads'
        ? await this.db.withTenant(
            tenant,
            async (c) =>
              (
                await c.query(
                  'SELECT provider_ad_id,flow_id FROM marketing_meta_ad_routes WHERE account_id=$1',
                  [id],
                )
              ).rows,
          )
        : [];
    const routes = new Map(links.map((link) => [link.provider_ad_id, link.flow_id]));
    return {
      items: result.data
        .filter((x) => identifier.safeParse(x?.id).success)
        .map((x: Row) => ({
          id: x.id,
          name: x.name,
          status: x.status,
          effectiveStatus: x.effective_status,
          campaignId: x.campaign_id ?? null,
          objective: x.objective ?? null,
          reviewFeedback: x.ad_review_feedback ?? null,
          flowId: routes.get(x.id) ?? null,
        })),
      nextCursor: paging.success && paging.data.next ? (paging.data.cursors?.after ?? null) : null,
    };
  }

  @Get('accounts/:id/insights') async insights(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { row, token } = await this.account(req.user.tenantId, id);
    const response = await this.request(token, 'act_' + row.provider_id + '/insights', {
      level: 'ad',
      date_preset: 'last_30d',
      fields: 'ad_id,ad_name,spend,impressions,reach,clicks,actions,date_start,date_stop',
      limit: '100',
    });
    if (!Array.isArray(response.data))
      throw new BadGatewayException('Meta returned an invalid insights response');
    return {
      currency: row.currency,
      partial: !!(response.paging as { next?: string } | undefined)?.next,
      items: response.data.map((item: Row) => ({
        adId: item.ad_id,
        adName: item.ad_name,
        start: item.date_start,
        end: item.date_stop,
        spend: metric(item.spend),
        impressions: metric(item.impressions),
        reach: metric(item.reach),
        clicks: metric(item.clicks),
        actions: Array.isArray(item.actions)
          ? item.actions.flatMap((action) =>
              typeof action?.action_type === 'string' && metric(action.value) !== null
                ? [{ type: action.action_type, value: metric(action.value) }]
                : [],
            )
          : null,
      })),
    };
  }

  private async ownsAd(providerId: string, token: string, adId: string) {
    const object = await this.request(token, adId, { fields: 'id,account_id' });
    if (object.id !== adId || object.account_id !== providerId)
      throw new BadRequestException('Ad does not belong to this account');
  }

  @Post('accounts/:id/ads/:adId/flow') async linkFlow(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('adId') rawAdId: string,
    @Body() raw: unknown,
  ) {
    const adId = parse(identifier, rawAdId);
    const { flowId } = parse(z.object({ flowId: z.uuid().nullable() }), raw);
    const { tenantId, userId } = req.user;
    const { row, token } = await this.account(tenantId, id);
    await this.ownsAd(row.provider_id, token, adId);
    await this.db.withTenant(tenantId, async (c) => {
      await this.allowed(c);
      if (flowId) {
        if (
          !(await c.query('SELECT id FROM flows WHERE id=$1 AND NOT is_component', [flowId]))
            .rowCount
        )
          throw new BadRequestException('Flow unavailable in this workspace');
        await c.query(
          `INSERT INTO marketing_meta_ad_routes(tenant_id,account_id,provider_ad_id,flow_id)
         VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,account_id,provider_ad_id) DO UPDATE SET flow_id=excluded.flow_id`,
          [tenantId, id, adId, flowId],
        );
      } else
        await c.query(
          'DELETE FROM marketing_meta_ad_routes WHERE account_id=$1 AND provider_ad_id=$2',
          [id, adId],
        );
      await c.query(
        "INSERT INTO audit_logs(tenant_id,actor_id,action,resource_type,resource_id) VALUES($1,$2,'flow','marketing_meta_ads',$3)",
        [tenantId, userId, adId],
      );
    });
    return { saved: true };
  }

  @Post('accounts/:id/ads/:adId/status') async status(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('adId') rawAdId: string,
    @Body() raw: unknown,
  ) {
    const adId = parse(identifier, rawAdId);
    const { status } = parse(
      z.object({ status: z.enum(['PAUSED', 'ACTIVE']), confirm: z.literal(true) }),
      raw,
    );
    if (env.EXTERNAL_DELIVERY_ENABLED !== 'true')
      throw new ForbiddenException('Meta ad changes are disabled in this environment');
    const { tenantId, userId } = req.user;
    const { row, token } = await this.account(tenantId, id);
    if ((await inspectMetaMessagingPermission(token, 'ads_management')).status !== 'granted')
      throw new ForbiddenException('Meta ads_management permission is required');
    await this.ownsAd(row.provider_id, token, adId);
    const result = await this.request(token, adId, {}, { status });
    if (result.success !== true)
      throw new BadGatewayException('Meta did not confirm the requested status');
    await this.db.withTenant(tenantId, (c) =>
      c.query(
        "INSERT INTO audit_logs(tenant_id,actor_id,action,resource_type,resource_id) VALUES($1,$2,$3,'marketing_meta_ads',$4)",
        [tenantId, userId, status === 'ACTIVE' ? 'resume' : 'pause', adId],
      ),
    );
    return { saved: true };
  }
}
