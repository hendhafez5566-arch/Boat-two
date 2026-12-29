import { PlansService } from '../plans/plans.service';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { Public } from '../auth/decorators';
import { parse } from '../common/zod';
import { env } from '../config/env';
import { DatabaseService } from '../database/database.service';
import { ChannelRow, ChannelsService, widgetSettingsSchema } from './channels.service';
import { MessagingService } from './messaging.service';
import { signWidgetToken, verifyWidgetToken, WIDGET_TOKEN_LIFETIME_SECONDS } from '../security/widget-token';

const VISITOR_ID = /^[A-Za-z0-9_-]{8,64}$/;
const sessionSchema = z.object({
  visitorId: z.string().regex(VISITOR_ID).optional(),
  name: z.string().max(80).optional(),
});
const sendSchema = z
  .object({
    clientMsgId: z.string().min(8).max(64),
    text: z.string().min(1).max(2000).optional(),
    reply: z.object({ id: z.string().max(200), title: z.string().max(200) }).optional(),
  })
  .refine((v) => v.text || v.reply, 'text or reply required');

function widgetSecret(): string {
  if (!env.WIDGET_TOKEN_SECRET)
    throw new ServiceUnavailableException('Widget signing key is not configured');
  return env.WIDGET_TOKEN_SECRET;
}

@Controller()
export class WidgetAssetController {
  private readonly script = readFileSync(join(__dirname, '../../assets/widget.js'), 'utf8');

  @Public()
  @Get('widget.js')
  @Header('Content-Type', 'application/javascript; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=300')
  asset() {
    return this.script;
  }
}

@Controller('widget')
export class WidgetController {
  constructor(
    private readonly channels: ChannelsService,
    private readonly messaging: MessagingService,
    private readonly db: DatabaseService,
    private readonly plans: PlansService,
  ) {}

  private async channel(key: string, req: Request): Promise<ChannelRow> {
    const ch = await this.channels.lookup('web', key);
    if (!ch || ch.status !== 'active') throw new NotFoundException('Widget not found');
    const allowed = (ch.settings.allowedOrigins as string[] | undefined) ?? [];
    const origin = req.headers.origin;
    if (allowed.length && origin && !allowed.includes(origin))
      throw new ForbiddenException('Origin not allowed');
    widgetSecret();
    return ch;
  }

  private checkToken(ch: ChannelRow, visitorId: string, given?: string) {
    if (!VISITOR_ID.test(visitorId) || !given)
      throw new UnauthorizedException('Invalid visitor token');
    if (!verifyWidgetToken(widgetSecret(), ch.id, visitorId, given, Math.floor(Date.now() / 1000)))
      throw new UnauthorizedException('Invalid visitor token');
  }

  @Public()
  @Get(':key/config')
  async config(@Param('key') key: string, @Req() req: Request) {
    const ch = await this.channel(key, req);
    const s = widgetSettingsSchema.parse(ch.settings);
    const brand = await this.db.withTenant(ch.tenant_id, async (c) => {
      const plan = await this.plans.getTenantPlan(c);
      return plan.features.white_label
        ? (await c.query('SELECT widget_title,primary_color FROM workspace_branding')).rows[0]
        : null;
    });
    return {
      title: brand?.widget_title || s.title,
      color: brand?.primary_color || s.color,
      welcomeMessage: s.welcomeMessage,
      direction: s.direction,
      position: s.position,
      verticalPosition: s.verticalPosition,
      offsetX: s.offsetX,
      offsetY: s.offsetY,
      loadingDelay: s.loadingDelay,
      startup: s.startup,
      themeBackground: ch.settings.themeBackground ? s.themeBackground : undefined,
      themeText: ch.settings.themeText ? s.themeText : undefined,
      bubbleBackground: s.bubbleBackground,
      bubbleText: s.bubbleText,
      wallpaper: ch.settings.wallpaper ? s.wallpaper : undefined,
      font: s.font,
      logoUrl: s.logoUrl,
    };
  }

  @Public()
  @Post(':key/session')
  async session(@Param('key') key: string, @Body() body: unknown, @Req() req: Request) {
    const ch = await this.channel(key, req);
    const input = parse(sessionSchema, body);
    const visitorId = input.visitorId ?? randomBytes(12).toString('hex');
    return { visitorId, token: signWidgetToken(widgetSecret(), ch.id, visitorId, Math.floor(Date.now() / 1000) + WIDGET_TOKEN_LIFETIME_SECONDS) };
  }

  @Public()
  @Post(':key/opt-out')
  async optOut(
    @Param('key') key: string,
    @Query('visitorId') visitorId: string,
    @Headers('x-visitor-token') given: string | undefined,
    @Req() req: Request,
  ) {
    const ch = await this.channel(key, req);
    this.checkToken(ch, visitorId, given);
    return this.db.withTenant(ch.tenant_id, async (c) => {
      const contact = (
        await c.query(
          'SELECT contact_id FROM contact_channels WHERE channel_id=$1 AND external_id=$2',
          [ch.id, visitorId],
        )
      ).rows[0];
      if (!contact) return { status: 'opted_out' };
      await c.query(
        "INSERT INTO contact_consents(tenant_id,contact_id,channel_id,status,evidence) VALUES($1,$2,$3,'opted_out','Authenticated website visitor requested opt-out') ON CONFLICT(tenant_id,contact_id,channel_id) DO UPDATE SET status='opted_out',evidence=EXCLUDED.evidence,updated_at=now()",
        [ch.tenant_id, contact.contact_id, ch.id],
      );
      return { status: 'opted_out' };
    });
  }
  @Public()
  @Get(':key/messages')
  async messages(
    @Param('key') key: string,
    @Query('visitorId') visitorId: string,
    @Query('after') after: string | undefined,
    @Headers('x-visitor-token') given: string | undefined,
    @Req() req: Request,
  ) {
    const ch = await this.channel(key, req);
    this.checkToken(ch, visitorId, given);
    const afterSeq = parse(z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0), after);

    return this.db.withTenant(ch.tenant_id, async (c) => {
      const r = await c.query(
        `SELECT m.id, m.seq, m.direction, m.sender_type, m.type, m.content, m.created_at
         FROM messages m
         WHERE m.conversation_id = (
                 SELECT cv.id FROM conversations cv
                 JOIN contact_channels cc ON cc.contact_id = cv.contact_id AND cc.channel_id = cv.channel_id
                 WHERE cv.channel_id = $1 AND cc.external_id = $2
                 ORDER BY cv.created_at DESC LIMIT 1)
           AND m.seq > $3 AND m.is_internal = false
           AND (m.sender_type <> 'system' OR (
             m.direction = 'out' AND m.status = 'sent'
             AND EXISTS (
               SELECT 1 FROM campaign_recipients cr
               JOIN campaigns cp ON cp.id=cr.campaign_id
               WHERE cr.message_id=m.id AND cr.tenant_id=m.tenant_id
                 AND cp.channel_id=m.channel_id
             )
           ))
         ORDER BY m.seq LIMIT 101`,
        [ch.id, visitorId, afterSeq],
      );
      return {
        hasMore: r.rows.length > 100,
        messages: r.rows.slice(0, 100).map((m) => ({
          id: m.id,
          seq: Number(m.seq),
          senderType: m.sender_type,
          type: m.type,
          content: m.content,
          createdAt: m.created_at,
        })),
      };
    });
  }

  @Public()
  @Post(':key/messages')
  async send(
    @Param('key') key: string,
    @Query('visitorId') visitorId: string,
    @Headers('x-visitor-token') given: string | undefined,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const ch = await this.channel(key, req);
    this.checkToken(ch, visitorId, given);
    const input = parse(sendSchema, body);
    const r = await this.messaging.receive(ch, {
      contactExternalId: visitorId,
      contactName: 'Visitor',
      externalMessageId: `w-${input.clientMsgId}`,
      content: input.reply ? { text: input.reply.title, reply: input.reply } : { text: input.text },
    });
    return { ok: true, duplicate: r.duplicate };
  }
}
