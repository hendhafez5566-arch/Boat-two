import { PROVIDER_TEMPLATE_STATUS } from './template-status';
import { carouselFormat, TemplateComponent } from './template-contract';
import { templateBinding } from './template-bindings';
import { parseTemplateDraft } from './template-draft';
import { canManageWhatsAppTemplates, syncWhatsAppTemplates } from './whatsapp-template-sync';
import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  Patch,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  ServiceUnavailableException,
  UploadedFile,
  UseInterceptors,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { FileInterceptor } from '@nestjs/platform-express';
import { sniffMatches } from '../inbox/files/storage';
import { Roles } from '../auth/decorators';
import { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { DatabaseService } from '../database/database.service';
import { env } from '../config/env';
import { ChannelsService } from './channels.service';
import { GRAPH, graphPost } from './adapters/adapter';
function portableDraft(input: unknown) {
  const draft = parseTemplateDraft(input);
  if ('mediaCarousel' in draft && draft.mediaCarousel)
    throw new BadRequestException('Portable drafts cannot contain media carousel samples');
  if (draft.header && draft.header.format !== 'TEXT')
    throw new BadRequestException('Portable drafts require a text header or no header');
  return draft;
}

const templateDeliveryCounts = `
          count(*)::int AS total,
          count(*) FILTER(WHERE status='queued')::int AS queued,
          count(*) FILTER(WHERE status IN ('sent','delivered','read'))::int AS sent,
          count(*) FILTER(WHERE status IN ('delivered','read'))::int AS delivered,
          count(*) FILTER(WHERE status='read')::int AS read,
          count(*) FILTER(WHERE status='failed')::int AS failed
`;

@Controller('channels/:channelId/templates')
@Roles('owner', 'admin')
export class TemplatesController {
  constructor(
    private db: DatabaseService,
    private channels: ChannelsService,
  ) {}
  private async channel(r: AuthedRequest, id: string) {
    return this.db.withTenant(r.user.tenantId, async (c) => {
      const row = (await c.query("SELECT * FROM channels WHERE id=$1 AND deleted_at IS NULL AND type='whatsapp'", [id]))
        .rows[0];
      if (!row) throw new NotFoundException('WhatsApp channel not found');
      return row;
    });
  }
  @Get() async list(@Req() r: AuthedRequest, @Param('channelId', ParseUUIDPipe) id: string) {
    await this.channel(r, id);
    return this.db.withTenant(
      r.user.tenantId,
      async (c) =>
        (
          await c.query(
            `SELECT t.*,CASE WHEN t.supported THEN NULL ELSE 'TEMPLATE_UNSUPPORTED_DEFINITION' END AS send_block_reason,CASE WHEN t.category<>'AUTHENTICATION' AND ch.settings->'templateParameters'->(t.id::text)->>'body'=t.body THEN ch.settings->'templateParameters'->(t.id::text)->'parameters' ELSE NULL END AS parameter_settings FROM whatsapp_templates t JOIN channels ch ON ch.id=t.channel_id AND ch.tenant_id=t.tenant_id WHERE t.channel_id=$1 ORDER BY t.updated_at DESC`,
            [id],
          )
        ).rows,
    );
  }
  @Get(':id/history')
  async history(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.channel(r, channelId);
    return this.db.withTenant(r.user.tenantId, async (c) => {
      const template = await c.query(
        'SELECT id FROM whatsapp_templates WHERE id=$1 AND channel_id=$2',
        [id, channelId],
      );
      if (!template.rowCount) throw new NotFoundException('Template not found');
      const result = await c.query(
        `SELECT id, saved_at, action, snapshot FROM whatsapp_template_history
         WHERE tenant_id=$1 AND template_id=$2 ORDER BY saved_at DESC, id DESC LIMIT 101`,
        [r.user.tenantId, id],
      );
      return { entries: result.rows.slice(0, 100), truncated: result.rows.length > 100 };
    });
  }
  @Post(':id/history/:versionId/restore')
  async restoreVersion(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @Body() input: unknown,
  ) {
    await this.channel(r, channelId);
    const { revision } = parse(z.object({ revision: z.number().int().positive() }).strict(), input);
    const result = await this.db.withTenant(r.user.tenantId, (c) => c.query(
      `UPDATE whatsapp_templates AS draft
         SET body=h.snapshot->>'body', category=h.snapshot->>'category',
             examples=h.snapshot->'examples', components=h.snapshot->'components',
             revision=draft.revision+1, updated_at=now()
        FROM whatsapp_template_history AS h
        WHERE draft.id=$1 AND draft.channel_id=$2 AND draft.tenant_id=$3 AND draft.revision=$4
          AND draft.status='DRAFT' AND draft.provider_id IS NULL
          AND h.id=$5 AND h.template_id=draft.id AND h.tenant_id=draft.tenant_id
          AND h.snapshot->>'status'='DRAFT' AND h.snapshot->>'language'=draft.language
        RETURNING draft.id, draft.revision`,
      [id, channelId, r.user.tenantId, revision, versionId],
    ));
    if (!result.rowCount) throw new ConflictException('Draft or historical version is no longer available');
    return result.rows[0];
  }
  @Get(':id/references')
  async references(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.channel(r, channelId);
    return this.db.withTenant(r.user.tenantId, async (c) => {
      const template = (await c.query(
        'SELECT name, language FROM whatsapp_templates WHERE id=$1 AND channel_id=$2',
        [id, channelId],
      )).rows[0];
      if (!template) throw new NotFoundException('Template not found');
      const result = await c.query(
        `WITH flow_graphs AS (
           SELECT id, name, 'draft' AS status, draft_graph AS graph
           FROM flows WHERE tenant_id=$1 AND $2::uuid=ANY(channel_ids)
           UNION ALL
           SELECT f.id, f.name, 'published', v.graph
           FROM flows f JOIN flow_versions v ON v.id=f.published_version_id AND v.flow_id=f.id
           WHERE f.tenant_id=$1 AND v.tenant_id=$1 AND f.status='published' AND $2::uuid=ANY(v.channel_ids)
         ), refs AS (
           SELECT 'campaign' AS kind, id, name, status
           FROM campaigns WHERE tenant_id=$1 AND channel_id=$2
             AND content @> jsonb_build_object('template', $3::jsonb)
           UNION ALL
           SELECT 'sequence', id, name, status
           FROM sequences WHERE tenant_id=$1 AND channel_id=$2
             AND steps @> jsonb_build_array(jsonb_build_object('content', jsonb_build_object('template', $3::jsonb)))
           UNION ALL
           SELECT 'automation', id, name, CASE WHEN enabled THEN 'active' ELSE 'disabled' END
           FROM automation_rules WHERE tenant_id=$1
             AND jsonb_path_exists(actions, 'strict $.** ? (@.type == "whatsapp_template" && @.channelId == $channel && @.template.name == $name && @.template.language == $language)',
               jsonb_build_object('channel', $2::uuid::text, 'name', $3::jsonb->>'name', 'language', $3::jsonb->>'language'), true)
           UNION ALL
           SELECT 'flow', id, name, status FROM flow_graphs
           WHERE EXISTS (
             SELECT 1 FROM jsonb_array_elements(
               COALESCE(graph->'nodes','[]'::jsonb) ||
               COALESCE(graph#>'{policy,businessHours,offHoursGraph,nodes}','[]'::jsonb)
             ) AS node
             WHERE node->>'type'='template' AND node#>>'{data,name}'=$3::jsonb->>'name'
               AND COALESCE(NULLIF(node#>>'{data,language}',''),'ar')=$3::jsonb->>'language'
           )
         )
         SELECT kind, id, name, status FROM refs ORDER BY kind, name, id, status LIMIT 101`,
        [r.user.tenantId, channelId, JSON.stringify(template)],
      );
      return { entries: result.rows.slice(0, 100), truncated: result.rows.length > 100 };
    });
  }
  @Get(':id/usage')
  async usage(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('days') rawDays: unknown,
  ) {
    await this.channel(r, channelId);
    const days = parse(z.coerce.number().int().min(1).max(90).default(30), rawDays);
    return this.db.withTenant(r.user.tenantId, async (c) => {
      const template = (await c.query(
        'SELECT name, language FROM whatsapp_templates WHERE id=$1 AND channel_id=$2',
        [id, channelId],
      )).rows[0];
      if (!template) throw new NotFoundException('Template not found');
      const result = await c.query(
        `WITH selected AS (
           SELECT created_at,status,error FROM messages
           WHERE tenant_id=$1 AND channel_id=$2 AND direction='out' AND NOT is_internal
             AND content->'template'->>'name'=$3 AND content->'template'->>'language'=$4
             AND created_at >= now()-($5::int * interval '1 day')
         ), daily AS (
           SELECT (created_at AT TIME ZONE 'UTC')::date::text AS day, ${templateDeliveryCounts}
           FROM selected GROUP BY 1
         ), failures AS (
           SELECT CASE
             WHEN error IN ('WINDOW_EXPIRED','TEMPLATE_DEFINITION_INVALID','MARKETING_PERMISSION_REVOKED') THEN error
             WHEN NULLIF(btrim(error),'') IS NULL THEN 'UNKNOWN'
             ELSE 'OTHER'
           END AS reason, count(*)::int AS count
           FROM selected WHERE status='failed' GROUP BY 1
         )
         SELECT COALESCE((SELECT jsonb_agg(daily ORDER BY day DESC) FROM daily),'[]') AS rows,
                COALESCE((SELECT jsonb_agg(failures ORDER BY count DESC,reason) FROM failures),'[]') AS failures`,
        [r.user.tenantId, channelId, template.name, template.language, days],
      );
      return { days, ...result.rows[0] };
    });
  }
  @Get('analytics') async analytics(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) id: string,
    @Query('days') rawDays: unknown,
  ) {
    await this.channel(r, id);
    const days = parse(z.coerce.number().int().min(1).max(90).default(30), rawDays);
    return this.db.withTenant(r.user.tenantId, async (c) => {
      const result = await c.query(
        `SELECT content->'template'->>'name' AS name,content->'template'->>'language' AS language,
          ${templateDeliveryCounts}
        FROM messages WHERE tenant_id=$1 AND channel_id=$2 AND direction='out' AND NOT is_internal
          AND created_at >= now()-($3::int * interval '1 day')
          AND content->'template'->>'name' IS NOT NULL
        GROUP BY 1,2 ORDER BY total DESC, name, language`,
        [r.user.tenantId,id,days],
      );
      return { days, rows: result.rows };
    });
  }
  @Get('availability')
  @Header('Cache-Control', 'no-store')
  async availability(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) id: string,
  ) {
    const channel = await this.channel(r, id);
    if (!canManageWhatsAppTemplates(id)) return { state: 'environment_disabled' };
    const creds = this.channels.credentials(channel);
    const ready = !!creds.wabaId && !!creds.accessToken;
    return {
      state: ready ? 'ready' : 'account_required',
      mediaUpload: ready && /^\d+$/.test(env.META_APP_ID || ''),
      lastAutomaticSyncAt: channel.template_sync_completed_at ?? null,
      lastManualSyncAt: channel.settings?.lastManualTemplateSyncAt ?? null,
      nextAutomaticSyncAt: ready && channel.status === 'active' ? channel.template_sync_due_at ?? null : null,
      automaticSyncRetryAt: ready && channel.status === 'active' && channel.template_sync_failed_at
        ? channel.template_sync_due_at
        : null,
    };
  }
  @Post('media')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 16 * 1024 * 1024, files: 1 } }))
  async uploadMedia(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) id: string,
    @Query('format') requestedFormat: unknown,
    @UploadedFile() file?: { originalname: string; mimetype: string; buffer: Buffer },
  ) {
    const channel = await this.channel(r, id);
    this.requireExternal(id);
    const format = parse(z.enum(['IMAGE', 'VIDEO', 'DOCUMENT']), requestedFormat);
    const mimeTypes = {
      IMAGE: ['image/jpeg', 'image/png'],
      VIDEO: ['video/mp4'],
      DOCUMENT: ['application/pdf'],
    };
    const limit = (format === 'VIDEO' ? 16 : 5) * 1024 * 1024;
    if (
      !file ||
      !mimeTypes[format].includes(file.mimetype) ||
      file.buffer.length > limit ||
      !sniffMatches(file.mimetype, file.buffer)
    )
      throw new BadRequestException('Invalid template media file');
    const appId = env.META_APP_ID || '';
    const { wabaId, accessToken } = this.channels.credentials(channel);
    if (!/^\d+$/.test(appId) || !wabaId || !accessToken)
      throw new ServiceUnavailableException('Meta template media upload is not configured');
    const query = new URLSearchParams({
      file_name: file.originalname.replace(/[\r\n]/g, '').slice(0, 160) || 'sample',
      file_length: String(file.buffer.length),
      file_type: file.mimetype,
    });
    const providerPost = async (url: string, headers: Record<string, string>, body?: BodyInit) => {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error('Meta rejected upload');
      return response.json() as Promise<unknown>;
    };
    try {
      const session = z
        .object({
          id: z
            .string()
            .max(3000)
            .regex(/^upload:[a-zA-Z0-9_+=-]+(?:\?sig=[a-zA-Z0-9_+=%-]+)?$/),
        })
        .parse(
          await providerPost(`${GRAPH}/${appId}/uploads?${query}`, {
            Authorization: `Bearer ${accessToken}`,
          }),
        );
      return z.object({ h: z.string().min(1).max(4096) }).parse(
        await providerPost(
          `${GRAPH}/${session.id}`,
          {
            Authorization: `OAuth ${accessToken}`,
            file_offset: '0',
            'Content-Type': file.mimetype,
          },
          new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }),
        ),
      );
    } catch {
      throw new ServiceUnavailableException('Meta could not complete the template media upload');
    }
  }

  @Get(':id/portable')
  async exportDraft(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.channel(r, channelId);
    const row = await this.db.withTenant(r.user.tenantId, async (c) => (
      await c.query(
        `SELECT name, language, category, body, examples, components FROM whatsapp_templates
         WHERE id=$1 AND channel_id=$2 AND tenant_id=$3 AND status='DRAFT' AND provider_id IS NULL`,
        [id, channelId, r.user.tenantId],
      )
    ).rows[0]);
    if (!row) throw new NotFoundException('Portable draft not found');
    if (row.category === 'AUTHENTICATION') {
      const body = row.components.find((c: { type: string }) => c.type === 'BODY');
      const footer = row.components.find((c: { type: string }) => c.type === 'FOOTER');
      const draft = {
        name: row.name,
        language: row.language,
        category: row.category,
        authentication: {
          securityRecommendation: body?.add_security_recommendation === true,
          expirationMinutes: footer?.code_expiration_minutes,
        },
      };
      portableDraft(draft);
      return { format: 'bot-two-whatsapp-draft', version: 1, draft };
    }
    const carousel = row.components.find((c: TemplateComponent) => c.type === 'CAROUSEL');
    if (carousel && carouselFormat(carousel) !== 'PRODUCT')
      throw new BadRequestException('Portable drafts cannot contain media carousel samples');
    const header = row.components.find((c: { type: string }) => c.type === 'HEADER');
    const footer = row.components.find((c: { type: string }) => c.type === 'FOOTER')?.text;
    const buttons = row.components.find((c: { type: string }) => c.type === 'BUTTONS')?.buttons;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Exclude provider components from the portable draft.
    const { components: _components, ...draft } = portableDraft({
      name: row.name, language: row.language, category: row.category,
      body: row.body, examples: row.examples, header, footer, buttons,
      ...(carousel ? { productCarousel: true } : {}),
    });
    return { format: 'bot-two-whatsapp-draft', version: 1, draft };
  }

  @Post('portable/preview')
  @HttpCode(200)
  async previewImport(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Body() input: unknown,
  ) {
    await this.channel(r, channelId);
    const { draft } = parse(z.object({
      format: z.literal('bot-two-whatsapp-draft'),
      version: z.literal(1),
      draft: z.unknown(),
    }).strict(), input);
    const { name, language, category, body, examples, components } = portableDraft(draft);
    return { name, language, category, body, examples, components };
  }

  @Post() async create(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    await this.channel(r, id);
    const b = parseTemplateDraft(body);
    const result = await this.db.withTenant(r.user.tenantId, (c) =>
      c.query(
        `INSERT INTO whatsapp_templates(tenant_id,channel_id,name,language,category,body,examples,components,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(channel_id,name,language) DO NOTHING RETURNING *`,
        [r.user.tenantId, id, b.name, b.language, b.category, b.body,
          JSON.stringify(b.examples), JSON.stringify(b.components), r.user.userId],
      ),
    );
    if (!result.rowCount) throw new ConflictException('A template already uses this name and language');
    return result.rows[0];
  }
  @Patch(':id') async edit(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: unknown,
  ) {
    await this.channel(r, channelId);
    const { revision, draft } = parse(
      z.object({ revision: z.number().int().positive(), draft: z.unknown() }).strict(),
      input,
    );
    const b = parseTemplateDraft(draft);
    return this.db.withTenant(r.user.tenantId, async (c) => {
      const row = (
        await c.query(
          "UPDATE whatsapp_templates SET name=$4,language=$5,category=$6,body=$7,examples=$8,components=$9,revision=revision+1,updated_at=now() WHERE id=$1 AND channel_id=$2 AND revision=$3 AND status='DRAFT' RETURNING *",
          [
            id,
            channelId,
            revision,
            b.name,
            b.language,
            b.category,
            b.body,
            JSON.stringify(b.examples),
            JSON.stringify(b.components),
          ],
        )
      ).rows[0];
      if (!row)
        throw new ConflictException(
          'Draft changed or is no longer editable; reload before editing',
        );
      return row;
    });
  }
  @Get(':id/parameter-settings')
  async parameterSettings(@Req() r: AuthedRequest, @Param('channelId', ParseUUIDPipe) channelId: string, @Param('id', ParseUUIDPipe) id: string) {
    const channel = await this.channel(r, channelId);
    return this.db.withTenant(r.user.tenantId, async c => {
      const row = (await c.query('SELECT body,category FROM whatsapp_templates WHERE id=$1 AND channel_id=$2 AND tenant_id=$3', [id,channelId,r.user.tenantId])).rows[0];
      if (!row) throw new NotFoundException('Template not found');
      const config = channel.settings?.templateParameters?.[id];
      return {parameters: row.category !== 'AUTHENTICATION' && config?.body === row.body ? config.parameters : []};
    });
  }

  @Patch(':id/parameter-settings')
  async saveParameterSettings(@Req() r: AuthedRequest, @Param('channelId', ParseUUIDPipe) channelId: string, @Param('id', ParseUUIDPipe) id: string, @Body() input: unknown) {
    await this.channel(r, channelId);
    const config = parse(z.object({
      body:z.string().max(4096),
      parameters:z.array(z.object({label:z.string().trim().max(80),source:z.string().trim().max(150).refine(v=>!v||!!templateBinding(v),'Invalid data source')}).strict()).max(20),
    }).strict(),input);
    return this.db.withTenant(r.user.tenantId, async c => {
      const row = (await c.query("SELECT body,category FROM whatsapp_templates WHERE id=$1 AND channel_id=$2 AND tenant_id=$3 AND status<>'ARCHIVED' FOR SHARE", [id,channelId,r.user.tenantId])).rows[0];
      if (!row) throw new NotFoundException('Template not found');
      if (row.category === 'AUTHENTICATION' || row.body !== config.body || new Set(row.body.match(/\{\{\d+\}\}/g) ?? []).size !== config.parameters.length)
        throw new ConflictException('Template changed or variable settings are unavailable');
      const result = await c.query(
        `UPDATE channels SET settings=COALESCE(settings,'{}'::jsonb)||jsonb_build_object('templateParameters',COALESCE(settings->'templateParameters','{}'::jsonb)||jsonb_build_object($2::text,$3::jsonb))
         WHERE id=$1 AND tenant_id=$4 AND type='whatsapp'`,[channelId,id,JSON.stringify(config),r.user.tenantId]);
      if (!result.rowCount) throw new NotFoundException('WhatsApp channel not found');
      return {parameters:config.parameters};
    });
  }

  @Patch(':id/organization')
  async organize(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: unknown,
  ) {
    await this.channel(r, channelId);
    const { revision, folder, tags, favorite } = parse(z.object({
      revision: z.number().int().positive(),
      folder: z.string().trim().max(60),
      tags: z.array(z.string().trim().min(1).max(40).regex(/^[^,،]+$/)).max(10),
      favorite: z.boolean(),
    }).strict(), input);
    const uniqueTags = [...new Map(tags.map(tag => [tag.toLowerCase(), tag])).values()];
    return this.db.withTenant(r.user.tenantId, async (c) => {
      const result = await c.query(
        `UPDATE whatsapp_templates
         SET folder=$4, tags=$5, favorite=$6, organization_revision=organization_revision+1
         WHERE id=$1 AND channel_id=$2 AND organization_revision=$3 AND status<>'ARCHIVED'
         RETURNING id, folder, tags, favorite, organization_revision`,
        [id, channelId, revision, folder, JSON.stringify(uniqueTags), favorite],
      );
      if (!result.rowCount) throw new ConflictException('Template changed or is unavailable; reload before editing');
      return result.rows[0];
    });
  }
  @Post(':id/archive') async archive(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.changeDraftVisibility(r, channelId, id, body, 'DRAFT', 'ARCHIVED');
  }

  @Post(':id/restore') async restore(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.changeDraftVisibility(r, channelId, id, body, 'ARCHIVED', 'DRAFT');
  }

  private async changeDraftVisibility(
    r: AuthedRequest,
    channelId: string,
    id: string,
    body: unknown,
    from: string,
    to: string,
  ) {
    await this.channel(r, channelId);
    const { revision } = parse(z.object({ revision: z.number().int().positive() }).strict(), body);
    const result = await this.db.withTenant(r.user.tenantId, (c) =>
      c.query(
        'UPDATE whatsapp_templates SET status=$5,revision=revision+1,updated_at=now() WHERE id=$1 AND channel_id=$2 AND revision=$3 AND status=$4 AND provider_id IS NULL RETURNING id',
        [id, channelId, revision, from, to],
      ),
    );
    if (!result.rowCount) throw new ConflictException('Draft changed or is no longer available');
    return { id, status: to };
  }
  private requireExternal(channelId: string) {
    if (!canManageWhatsAppTemplates(channelId))
      throw new ServiceUnavailableException(
        'External provider access is disabled by the environment operator',
      );
  }
  private async backfillWabaId(tenantId: string, id: string, wabaId: string, credentials: string | null) {
    await this.db.withTenant(tenantId, (c) => c.query(
      `UPDATE channels SET waba_id=$3
       WHERE id=$1 AND tenant_id=$2 AND type='whatsapp' AND deleted_at IS NULL
         AND waba_id IS NULL AND credentials_enc IS NOT DISTINCT FROM $4 AND $3 ~ '^[0-9]{1,32}$'`,
      [id, tenantId, wabaId, credentials],
    ));
  }

  @Post('sync') async sync(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) id: string,
    @Query('cursor') cursor?: string,
  ) {
    const ch = await this.channel(r, id);
    this.requireExternal(id);
    const creds = this.channels.credentials(ch);
    if (!creds.wabaId)
      throw new BadRequestException('Reconnect this channel with its WhatsApp Business Account ID');
    await this.backfillWabaId(r.user.tenantId, id, creds.wabaId, ch.credentials_enc);
    const initialCursor = parse(z.string().min(1).max(4096).optional(), cursor);
    const result = await syncWhatsAppTemplates(this.db, r.user.tenantId, id, creds, initialCursor);
    // Only a successfully completed provider sync advances the durable manual timestamp.
    // Partial pages and failed requests must not appear as a complete synchronization.
    if (result.moreAvailable) return { ...result, lastManualSyncAt: null };
    const updated = await this.db.withTenant(r.user.tenantId, c => c.query(
      `UPDATE channels SET settings=jsonb_set(COALESCE(settings,'{}'::jsonb),'{lastManualTemplateSyncAt}',to_jsonb(clock_timestamp()),true)
       WHERE id=$1 AND tenant_id=$2 AND type='whatsapp' AND credentials_enc IS NOT DISTINCT FROM $3
       RETURNING settings->>'lastManualTemplateSyncAt' AS synced_at`,
      [id,r.user.tenantId,ch.credentials_enc],
    ));
    if (!updated.rowCount) throw new ConflictException('WhatsApp channel changed during synchronization');
    return { ...result, lastManualSyncAt: updated.rows[0].synced_at };

  }
  @Post(':id/submit') async submit(
    @Req() r: AuthedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const ch = await this.channel(r, channelId);
    this.requireExternal(channelId);
    const creds = this.channels.credentials(ch);
    if (!creds.wabaId) throw new BadRequestException('WABA ID required');
    await this.backfillWabaId(r.user.tenantId, channelId, creds.wabaId, ch.credentials_enc);
    // Durable claim prevents double submission and freezes edits across replicas.
    const template = await this.db.withTenant(r.user.tenantId, async (c) => {
      const row = (
        await c.query('SELECT * FROM whatsapp_templates WHERE id=$1 AND channel_id=$2 FOR UPDATE', [
          id,
          channelId,
        ])
      ).rows[0];
      if (!row) throw new NotFoundException('Draft template not found');
      if (row.status !== 'DRAFT')
        throw new ConflictException(
          'Template already submitted or uncertain; synchronize provider evidence',
        );
      await c.query(
        "UPDATE whatsapp_templates SET status='SUBMITTING',revision=revision+1,error=NULL,updated_at=now() WHERE id=$1",
        [id],
      );
      return row;
    });
    try {
      const result = await graphPost(
        `${GRAPH}/${creds.wabaId}/message_templates`,
        creds.accessToken,
        {
          name: template.name,
          language: template.language,
          category: template.category,
          components: template.components.length
            ? template.components
            : [
                {
                  type: 'BODY',
                  text: template.body,
                  ...(template.examples.length
                    ? { example: { body_text: [template.examples] } }
                    : {}),
                },
              ],
        },
      );
      if (typeof result.id !== 'string' || !result.id) throw new Error('Missing provider evidence');
      await this.db.withTenant(r.user.tenantId, (c) =>
        c.query(
          "UPDATE whatsapp_templates SET provider_id=$2,status=$4,submitted_at=now(),updated_at=now() WHERE id=$1 AND status='SUBMITTING' AND revision=$3",
          [id, result.id, template.revision + 1, PROVIDER_TEMPLATE_STATUS.pending],
        ),
      );
    } catch {
      await this.db.withTenant(r.user.tenantId, (c) =>
        c.query(
          "UPDATE whatsapp_templates SET status='SUBMISSION_UNKNOWN',error='Synchronize provider status before any further submission',updated_at=now() WHERE id=$1 AND status='SUBMITTING' AND revision=$2",
          [id, template.revision + 1],
        ),
      );
      throw new ServiceUnavailableException(
        'Submission outcome requires provider synchronization; automatic retry is disabled',
      );
    }
    return { submitted: true, status: PROVIDER_TEMPLATE_STATUS.pending };
  }
}
