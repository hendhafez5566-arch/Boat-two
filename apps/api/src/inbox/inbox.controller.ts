import { CommerceService } from '../commerce/commerce.service';
import { selectionSchema } from '../commerce/checkout';
/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  ForbiddenException,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Response } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { Roles } from '../auth/decorators';
import { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { env } from '../config/env';
import { conversationTemplateFields } from '../messaging/template-bindings';
import { DatabaseService } from '../database/database.service';
import { telegramFile } from '../messaging/adapters/telegram.adapter';
import { GRAPH } from '../messaging/adapters/adapter';
import { ChannelRow, ChannelsService } from '../messaging/channels.service';
import { contentSchema } from '../messaging/message-content';
import { previewInboxTemplateAllowed } from '../messaging/preview-bot-delivery';
import { MessagingService } from '../messaging/messaging.service';
import { AssignmentService } from './assignment.service';
import { escapeLike } from './assignment';

const listQuery = z.object({
  view: z.enum(['all', 'important', 'archived', 'blocked']).default('all'),
  status: z.enum(['active', 'open', 'pending', 'closed']).optional(),
  channelId: z.string().uuid().optional(),
  assignee: z.union([z.enum(['me', 'unassigned']), z.string().uuid()]).optional(),
  handledBy: z.enum(['bot', 'human']).optional(),
  unread: z.enum(['true', 'false']).optional(),
  needsReply: z.enum(['true', 'false']).optional(),
  q: z.string().max(100).optional(),
  tag: z.string().max(50).optional(),
  sequenceId: z.string().uuid().optional(),
  orderBy: z.enum(['communication', 'subscriber']).default('communication'),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  before: z.string().datetime().optional(),
  cursor: z
    .string()
    .max(300)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
const messagesQuery = z.object({
  afterSeq: z.coerce.number().int().min(0).optional(),
  beforeSeq: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const patchSchema = z.object({
  important: z.boolean().optional(),
  archived: z.boolean().optional(),
  blocked: z.boolean().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  status: z.enum(['open', 'pending', 'closed']).optional(),
  handledBy: z.enum(['bot', 'human']).optional(),
  assignedTo: z.string().uuid().nullable().optional(),
});
const noteSchema = z.object({ text: z.string().trim().min(1).max(2000) });
const availabilitySchema = z.object({ available: z.boolean() });
const settingsSchema = z.object({
  signature_enabled: z.boolean().optional(),
  signature_template: z.string().max(200).optional(),
  human_session_minutes: z.number().int().min(0).max(10080).optional(),
  delivery_error_tag: z.string().max(50).optional(),
  sla_escalation_enabled: z.boolean().optional(),
  escalation_user_id: z.string().uuid().nullable().optional(),
  auto_assign: z.boolean().optional(),
  max_open_per_agent: z.number().int().min(1).max(500).optional(),
});

const MEDIA_TYPES =
  /^(image\/(jpeg|png|webp|gif)|video\/mp4|audio\/(ogg|mpeg|mp4|aac|amr)|application\/pdf)$/;

@Controller()
export class InboxController {
  constructor(
    private readonly db: DatabaseService,
    private readonly messaging: MessagingService,
    private readonly assignment: AssignmentService,
    private readonly channels: ChannelsService,
    private readonly events: EventEmitter2,
    private readonly commerce: CommerceService,
  ) {}

  private changed(tenantId: string, conversationId: string, reason: string) {
    this.events.emit('conversation.updated', { tenantId, conversationId, reason });
  }

  /** سجل نشاط داخلي يظهر في الخيط للموظفين فقط */
  private async logEvent(c: PoolClient, conversationId: string, content: Record<string, unknown>) {
    await c.query(
      `INSERT INTO messages (tenant_id, conversation_id, channel_id, direction, sender_type, type, content, status, is_internal)
       SELECT tenant_id, id, channel_id, 'out', 'system', 'event', $2::jsonb, 'sent', true FROM conversations WHERE id = $1`,
      [conversationId, JSON.stringify(content)],
    );
  }

  private expireSessions(c: PoolClient, conversationId: string) {
    return c.query(
      "UPDATE flow_sessions SET status = 'expired', updated_at = now() WHERE conversation_id = $1 AND status = 'waiting'",
      [conversationId],
    );
  }

  // ---------------------------------------------------------------- list / counts / detail

  @Get('conversations')
  list(@Req() req: AuthedRequest, @Query() query: unknown) {
    const q = parse(listQuery, query);
    let cursor: { at: string; id: string } | undefined;
    if (q.cursor) {
      try {
        cursor = z
          .object({ at: z.string().datetime(), id: z.string().uuid() })
          .strict()
          .parse(JSON.parse(Buffer.from(q.cursor, 'base64url').toString('utf8')));
      } catch {
        throw new BadRequestException('Invalid conversation cursor');
      }
    }
    if (q.from && q.to && q.from > q.to) throw new BadRequestException('Invalid date range');
    const sortTime =
      q.orderBy === 'subscriber'
        ? 'COALESCE(cv.last_inbound_at,cv.last_message_at)'
        : 'cv.last_message_at';
    const assigneeMode = !q.assignee ? null : q.assignee === 'unassigned' ? 'unassigned' : 'user';
    const assigneeId =
      q.assignee === 'me'
        ? req.user.userId
        : q.assignee && q.assignee !== 'unassigned'
          ? q.assignee
          : null;
    const pattern = q.q?.trim() ? `%${escapeLike(q.q.trim())}%` : null;

    return this.db.withTenant(req.user.tenantId, async (c) => {
      const r = await c.query(
        `SELECT cv.id,cv.important,cv.archived_at,EXISTS(SELECT 1 FROM contact_channels bc WHERE bc.contact_id=cv.contact_id AND bc.channel_id=cv.channel_id AND bc.blocked_at IS NOT NULL) AS blocked, cv.status, cv.handled_by, cv.assigned_to, au.full_name AS assignee_name, cv.last_message_at,
                to_char(${sortTime} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at,
                cv.unread_count, cv.last_inbound_at, ch.id AS channel_id, ch.type AS channel_type, ch.name AS channel_name,
                ct.id AS contact_id, ct.name AS contact_name, ct.phone AS contact_phone,
                (SELECT m.content FROM messages m WHERE m.conversation_id = cv.id AND m.is_internal = false ORDER BY m.seq DESC LIMIT 1) AS last_message
         FROM conversations cv
         JOIN channels ch ON ch.id = cv.channel_id
         JOIN contacts ct ON ct.id = cv.contact_id
         LEFT JOIN users au ON au.id = cv.assigned_to
         WHERE ($1::text IS NULL OR ($1 = 'active' AND cv.status <> 'closed') OR cv.status = $1)
           AND ($2::uuid IS NULL OR cv.channel_id = $2)
           AND ($3::timestamptz IS NULL OR ($10::uuid IS NULL AND ${sortTime} < $3) OR ($10::uuid IS NOT NULL AND (${sortTime},cv.id)<($3,$10)))
           AND ($5::text IS NULL OR ($5 = 'unassigned' AND cv.assigned_to IS NULL) OR ($5 = 'user' AND cv.assigned_to = $6::uuid))
           AND ($7::text IS NULL OR cv.handled_by = $7)
           AND (NOT $8::boolean OR cv.unread_count > 0)
           AND (($11='archived' AND cv.archived_at IS NOT NULL) OR ($11='blocked' AND EXISTS(SELECT 1 FROM contact_channels bc WHERE bc.contact_id=cv.contact_id AND bc.channel_id=cv.channel_id AND bc.blocked_at IS NOT NULL)) OR ($11 IN ('all','important') AND cv.archived_at IS NULL AND NOT EXISTS(SELECT 1 FROM contact_channels bc WHERE bc.contact_id=cv.contact_id AND bc.channel_id=cv.channel_id AND bc.blocked_at IS NOT NULL) AND ($11='all' OR cv.important)))
           AND ($9::text IS NULL OR ct.name ILIKE $9 OR ct.phone ILIKE $9 OR EXISTS (
                 SELECT 1 FROM messages m WHERE m.conversation_id = cv.id AND m.is_internal = false AND m.content->>'text' ILIKE $9))
           AND ($12::text IS NULL OR $12=ANY(ct.tags))
           AND ($13::uuid IS NULL OR EXISTS(SELECT 1 FROM sequence_enrollments se WHERE se.contact_id=ct.id AND se.sequence_id=$13))
           AND ($14::timestamptz IS NULL OR ${sortTime}>=$14)
           AND ($15::timestamptz IS NULL OR ${sortTime}<=$15)
           AND (NOT $16::boolean OR (cv.handled_by='human' AND (SELECT m.direction FROM messages m WHERE m.conversation_id=cv.id AND NOT m.is_internal ORDER BY m.seq DESC LIMIT 1)='in'))
         ORDER BY ${sortTime} DESC,cv.id DESC LIMIT $4`,
        [
          q.status ?? null,
          q.channelId ?? null,
          cursor?.at ?? q.before ?? null,
          q.limit,
          assigneeMode,
          assigneeId,
          q.handledBy ?? null,
          q.unread === 'true',
          pattern,
          cursor?.id ?? null,
          q.view,
          q.tag ?? null,
          q.sequenceId ?? null,
          q.from ?? null,
          q.to ?? null,
          q.needsReply === 'true',
        ],
      );
      return {
        items: r.rows,
        nextBefore: r.rows.length === q.limit ? r.rows[r.rows.length - 1].last_message_at : null,
        nextCursor:
          r.rows.length === q.limit
            ? Buffer.from(
                JSON.stringify({
                  at: r.rows[r.rows.length - 1].cursor_at,
                  id: r.rows[r.rows.length - 1].id,
                }),
              ).toString('base64url')
            : null,
      };
    });
  }

  @Roles('owner', 'admin')
  @Post('conversations/bulk')
  async bulk(@Req() req: AuthedRequest, @Body() body: unknown) {
    const input = parse(
      z.object({ ids: z.array(z.string().uuid()).min(1).max(100), patch: patchSchema }),
      body,
    );
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const id of [...new Set(input.ids)]) {
      try {
        await this.update(req, id, input.patch);
        results.push({ id, ok: true });
      } catch (e) {
        results.push({ id, ok: false, error: (e as Error).message });
      }
    }
    return { results };
  }

  @Get('conversations/filter-options')
  filterOptions(@Req() req: AuthedRequest) {
    return this.db.withTenant(req.user.tenantId, async (c) => ({
      labels: (
        await c.query(
          'SELECT DISTINCT unnest(tags) AS name FROM contacts WHERE archived_at IS NULL AND merged_into_id IS NULL ORDER BY name',
        )
      ).rows,
      sequences: (await c.query('SELECT id,name FROM sequences ORDER BY name')).rows,
    }));
  }

  @Get('conversations/counts')
  counts(@Req() req: AuthedRequest, @Query() query: unknown) {
    const { channelId } = parse(z.object({ channelId: z.string().uuid().optional() }), query);
    return this.db.withTenant(
      req.user.tenantId,
      async (c) =>
        (
          await c.query(
            `WITH scoped AS (SELECT cv.*,EXISTS(SELECT 1 FROM contact_channels cc WHERE cc.contact_id=cv.contact_id AND cc.channel_id=cv.channel_id AND cc.blocked_at IS NOT NULL) AS blocked FROM conversations cv WHERE ($2::uuid IS NULL OR cv.channel_id=$2))
       SELECT count(*) FILTER(WHERE status<>'closed' AND archived_at IS NULL AND NOT blocked)::int AS active,
       count(*) FILTER(WHERE status<>'closed' AND archived_at IS NULL AND NOT blocked AND assigned_to=$1)::int AS mine,
       count(*) FILTER(WHERE status<>'closed' AND archived_at IS NULL AND NOT blocked AND assigned_to IS NULL)::int AS unassigned,
       count(*) FILTER(WHERE status<>'closed' AND archived_at IS NULL AND NOT blocked AND unread_count>0)::int AS unread,
       count(*) FILTER(WHERE status<>'closed' AND archived_at IS NULL AND NOT blocked AND handled_by='bot')::int AS bot,
       count(*) FILTER(WHERE status='closed' AND archived_at IS NULL AND NOT blocked)::int AS closed,
       count(*) FILTER(WHERE important AND archived_at IS NULL AND NOT blocked)::int AS important,
       count(*) FILTER(WHERE archived_at IS NOT NULL)::int AS archived,count(*) FILTER(WHERE blocked)::int AS blocked FROM scoped`,
            [req.user.userId, channelId ?? null],
          )
        ).rows[0],
    );
  }

  @Get('conversations/:id')
  detail(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.withTenant(req.user.tenantId, async (c) => {
      const r = (
        await c.query(
          `SELECT cv.id,cv.important,cv.archived_at,EXISTS(SELECT 1 FROM contact_channels bc WHERE bc.contact_id=cv.contact_id AND bc.channel_id=cv.channel_id AND bc.blocked_at IS NOT NULL) AS blocked, cv.status, cv.handled_by, cv.assigned_to, au.full_name AS assignee_name, cv.unread_count,
                  cv.last_inbound_at, cv.created_at,cv.department_id,
                  (SELECT d.sla_minutes FROM departments d WHERE d.id=cv.department_id) AS sla_minutes,
                  ch.id AS channel_id, ch.type AS channel_type, ch.name AS channel_name,
                  ct.id AS contact_id, ct.name AS contact_name, ct.phone AS contact_phone, ct.email AS contact_email,
                  ct.tags AS contact_tags,ct.lifecycle AS contact_lifecycle,ct.attributes AS contact_attributes, ct.created_at AS contact_since,
                  (SELECT fs.wait_kind FROM flow_sessions fs WHERE fs.conversation_id = cv.id AND fs.status = 'waiting' LIMIT 1) AS flow_waiting
           FROM conversations cv
           JOIN channels ch ON ch.id = cv.channel_id
           JOIN contacts ct ON ct.id = cv.contact_id
           LEFT JOIN users au ON au.id = cv.assigned_to
           WHERE cv.id = $1`,
          [id],
        )
      ).rows[0];
      if (!r) throw new NotFoundException('Conversation not found');
      // نافذة الـ 24 ساعة في واتساب
      const windowExpiresAt =
        r.channel_type === 'whatsapp' && r.last_inbound_at
          ? new Date(new Date(r.last_inbound_at).getTime() + 24 * 3600 * 1000).toISOString()
          : null;
      return { ...r, whatsapp_window_expires_at: windowExpiresAt };
    });
  }

  // ---------------------------------------------------------------- messages

  @Get('conversations/:id/messages')
  messages(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: unknown,
  ) {
    const q = parse(messagesQuery, query);
    return this.db.withTenant(req.user.tenantId, async (c) => {
      const exists = await c.query('SELECT 1 FROM conversations WHERE id = $1', [id]);
      if (!exists.rowCount) throw new NotFoundException('Conversation not found');
      const cols = `m.id, m.seq, m.direction, m.sender_type, m.sender_user_id, u.full_name AS sender_name, m.type,
                    m.content, m.status, m.error, m.is_internal, m.created_at`;
      if (q.afterSeq !== undefined) {
        const r = await c.query(
          `SELECT ${cols} FROM messages m LEFT JOIN users u ON u.id = m.sender_user_id
           WHERE m.conversation_id = $1 AND m.seq > $2 ORDER BY m.seq LIMIT $3`,
          [id, q.afterSeq, q.limit + 1],
        );
        return { items: r.rows.slice(0, q.limit), hasMore: r.rows.length > q.limit };
      }
      const r = await c.query(
        `SELECT ${cols} FROM messages m LEFT JOIN users u ON u.id = m.sender_user_id
         WHERE m.conversation_id = $1 AND ($2::bigint IS NULL OR m.seq < $2) ORDER BY m.seq DESC LIMIT $3`,
        [id, q.beforeSeq ?? null, q.limit + 1],
      );
      const rows = r.rows.slice(0, q.limit).reverse();
      return { items: rows, hasMore: r.rows.length > q.limit };
    });
  }

  @Get('crm/contacts/:id/conversation-options')
  @Roles('owner', 'admin')
  async conversationOptions(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return (await this.crmConversationOptions(req.user.tenantId, id)).map((option) => {
      const copy = { ...option };
      delete copy.recipient;
      return copy;
    });
  }

  private crmConversationOptions(tenantId: string, id: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const rows = (await c.query(
        `SELECT ch.id AS channel_id,ch.name AS channel_name,t.name,t.language,t.body,
           COALESCE(cc.external_id,normalize_contact_phone(ct.phone)) AS recipient
         FROM contacts ct JOIN contact_consents s ON s.contact_id=ct.id
         JOIN channels ch ON ch.id=s.channel_id
         LEFT JOIN contact_channels cc ON cc.contact_id=ct.id AND cc.channel_id=ch.id
         JOIN whatsapp_templates t ON t.channel_id=ch.id
         WHERE ct.id=$1 AND ct.archived_at IS NULL AND ct.merged_into_id IS NULL
           AND ch.type='whatsapp' AND ch.deleted_at IS NULL AND ch.status='active' AND cc.blocked_at IS NULL
           AND (cc.external_id IS NOT NULL OR (
             ct.phone ~ '^[+][1-9][0-9]{7,14}$' AND NOT EXISTS(
               SELECT 1 FROM contacts duplicate
               WHERE duplicate.id<>ct.id AND duplicate.merged_into_id IS NULL
                 AND normalize_contact_phone(duplicate.phone)=normalize_contact_phone(ct.phone)
             )
           ))
           AND (SELECT count(*) FROM contact_channels links WHERE links.contact_id=ct.id AND links.channel_id=ch.id)<=1
           AND NOT EXISTS(SELECT 1 FROM contact_channels other WHERE other.channel_id=ch.id
              AND other.external_id=COALESCE(cc.external_id,normalize_contact_phone(ct.phone))
              AND other.contact_id<>ct.id)
           AND s.status='opted_in' AND t.status='APPROVED' AND t.supported
           AND t.body NOT LIKE '%{{%'
           AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(t.components) part WHERE part->>'type' NOT IN ('BODY','FOOTER'))
         ORDER BY ch.name,t.name,t.language`, [id],
      )).rows;
      return rows;
    });
  }

  @Post('crm/contacts/:id/start-conversation')
  @Roles('owner', 'admin')
  async startConversation(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const input = parse(z.object({
      channelId: z.string().uuid(),
      name: z.string().regex(/^[a-z0-9_]{1,512}$/),
      language: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
    }), body);
    const { tenantId, userId } = req.user;
    const result = await this.db.withTenant(tenantId, async (c) => {
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const existing = (await c.query(
        `SELECT id,channel_id FROM conversations WHERE contact_id=$1
         ORDER BY (channel_id=$2) DESC,last_message_at DESC LIMIT 1`,
        [id, input.channelId],
      )).rows[0];
      if (existing) return { ...existing, started: false };
      const eligible = (await this.crmConversationOptions(tenantId, id)).find((row) =>
        row.channel_id === input.channelId && row.name === input.name && row.language === input.language);
      if (!eligible)
        throw new BadRequestException('An active WhatsApp account, customer opt-in, and an approved template are required.');
      await c.query(
        'INSERT INTO contact_channels(tenant_id,contact_id,channel_id,external_id) VALUES($1,$2,$3,$4) ON CONFLICT(channel_id,external_id) DO NOTHING',
        [tenantId, id, input.channelId, eligible.recipient],
      );
      const identity = await c.query(
        'SELECT 1 FROM contact_channels WHERE contact_id=$1 AND channel_id=$2 AND external_id=$3 AND blocked_at IS NULL',
        [id, input.channelId, eligible.recipient],
      );
      if (!identity.rowCount) throw new ConflictException('This channel identity is already linked to another contact.');
      const conversation = (await c.query(
        `INSERT INTO conversations(tenant_id,contact_id,channel_id,handled_by,assigned_to,crm_initiated)
         VALUES($1,$2,$3,'human',$4,true)
         ON CONFLICT(channel_id,contact_id) WHERE status<>'closed' DO NOTHING RETURNING id,channel_id`,
        [tenantId, id, input.channelId, userId],
      )).rows[0];
      if (!conversation) throw new ConflictException('A conversation was just opened. Refresh the customer profile.');
      await this.messaging.sendOutbound({
        tenantId,
        conversationId: conversation.id,
        senderType: 'agent',
        senderUserId: userId,
        content: { template: { name: input.name, language: input.language, bodyParams: [] } },
      });
      return { ...conversation, started: true };
    });
    if (result.started) this.changed(tenantId, result.id, 'crm_started');
    return result;
  }

  @Get('conversations/:id/quote-products')
  async quoteProducts(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Query('q') query: unknown) {
    const q = parse(z.string().trim().max(120).default(''), query);
    return this.db.withTenant(req.user.tenantId, async () => {
      await this.assertConversationOwner(req, id, true);
      return this.commerce.quoteProducts(req.user.tenantId, q);
    });
  }

  @Post('conversations/:id/quote-preview')
  async quotePreview(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const selection = parse(selectionSchema, body);
    return this.db.withTenant(req.user.tenantId, async () => {
      await this.assertConversationOwner(req, id, true);
      return this.commerce.quote(req.user.tenantId, selection);
    });
  }

  @Post('conversations/:id/quote-send')
  sendQuote(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { selection, language, requestId, terms } = parse(z.object({
      selection: selectionSchema, language: z.enum(['ar', 'en']), requestId: z.uuid(),
      terms: z.object({ totalCents: z.string().regex(/^\d{1,20}$/).nullable(), currency: z.string().regex(/^[A-Z]{3}$/) }),
    }).strict(), body);
    const { tenantId, userId } = req.user;
    return this.db.conversation(tenantId, id, () => this.db.withTenant(tenantId, async c => {
      await this.assertConversationOwner(req, id, true);
      const existing = (await c.query(
        'SELECT conversation_id,selection=$2::jsonb AND terms=$3::jsonb AS matches FROM catalog_quotes WHERE id=$1',
        [requestId, JSON.stringify(selection), JSON.stringify(terms)],
      )).rows[0];
      if (existing) {
        if (existing.conversation_id !== id || !existing.matches) throw new ConflictException('Quote request already used');
        return { id: requestId };
      }
      const product = (await c.query(
        `SELECT p.image_url FROM catalog_products p JOIN conversations cv ON cv.tenant_id=p.tenant_id
         JOIN channels ch ON ch.id=cv.channel_id WHERE p.id=$1 AND cv.id=$2 AND ch.deleted_at IS NULL AND ch.type='whatsapp'`,
        [selection.productId, id],
      )).rows[0];
      if (!product) throw new BadRequestException('Select an internal product and a WhatsApp conversation');
      const quote = await this.commerce.quote(tenantId, selection);
      if (quote.totalCents !== terms.totalCents || quote.currency !== terms.currency)
        throw new ConflictException('Quote price changed. Preview it again before sending.');
      const { rows: [offer] } = await c.query(
        'INSERT INTO catalog_quotes(id,tenant_id,conversation_id,selection,terms) VALUES($1,$2,$3,$4,$5) RETURNING id',
        [requestId, tenantId, id, JSON.stringify(selection), JSON.stringify(terms)],
      );
      const ar = language === 'ar';
      const amount = quote.totalCents === null ? (ar ? 'بعد المراجعة' : 'Pending review') :
        new Intl.NumberFormat(language, { style: 'currency', currency: quote.currency }).format(Number(quote.totalCents) / 100);
      const text = [
        (ar ? 'عرض سعر' : 'Catalog quote') + ' · ' + quote.name,
        quote.package?.name,
        (ar ? 'الكمية' : 'Quantity') + ' · ' + quote.quantity,
        quote.options.length ? quote.options.map(option => option.name).join(', ').slice(0, 500) : undefined,
        (ar ? 'الإجمالي' : 'Total') + ' · ' + amount,
      ].filter(Boolean).join('\n');
      const image = /^https:\/\//i.test(product.image_url ?? '') ? product.image_url : undefined;
      const message = await this.messaging.sendOutbound({
        tenantId, conversationId: id, senderType: 'agent', senderUserId: userId,
        content: { text, ...(image ? { header: { type: 'image', url: image } } : {}),
          buttons: [
            { id: 'quote:accept:' + offer.id, title: ar ? 'تأكيد' : 'Confirm' },
            { id: 'quote:decline:' + offer.id, title: ar ? 'رفض' : 'Decline' },
          ],
        },
      });
      await c.query('UPDATE catalog_quotes SET outbound_id=$2 WHERE id=$1', [offer.id, message.id]);
      return { id: offer.id };
    }));
  }

  private async inboxTemplateDelivery(c: PoolClient, id: string) {
    const conversation = (await c.query(
      `SELECT ch.id AS channel_id, EXISTS (
         SELECT 1 FROM contact_consents s WHERE s.contact_id=cv.contact_id
           AND s.channel_id=ch.id AND s.status='opted_in'
       ) AS opted_in, COALESCE(dp.marketing_enabled,false) AS marketing_enabled
       FROM conversations cv JOIN channels ch ON ch.id=cv.channel_id
       LEFT JOIN channel_delivery_policy dp ON dp.channel_id=ch.id
       JOIN contacts ct ON ct.id=cv.contact_id
       JOIN contact_channels cc ON cc.contact_id=cv.contact_id AND cc.channel_id=ch.id
       WHERE cv.id=$1 AND ch.type='whatsapp' AND ch.deleted_at IS NULL AND ch.status='active'
         AND ct.archived_at IS NULL AND ct.merged_into_id IS NULL AND cc.blocked_at IS NULL`,
      [id],
    )).rows[0];
    const scoped = !!conversation && previewInboxTemplateAllowed(conversation.channel_id);
    return { scoped, allowed: scoped && !!conversation.opted_in, marketing: scoped && !!conversation.marketing_enabled };
  }

  @Get('conversations/:id/templates')
  async replyTemplates(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.assertConversationOwner(req, id);
    return this.db.withTenant(req.user.tenantId, async (c) => {
      const result = await c.query(
        `SELECT t.id,t.name,t.language,t.body,t.category,t.status,t.supported,t.components,
          CASE WHEN t.category<>'AUTHENTICATION' AND ch.settings->'templateParameters'->(t.id::text)->>'body'=t.body THEN ch.settings->'templateParameters'->(t.id::text)->'parameters' ELSE NULL END AS parameter_settings,
          (SELECT part->>'text' FROM jsonb_array_elements(t.components) part WHERE part->>'type'='FOOTER') AS footer
          FROM conversations cv JOIN channels ch ON ch.id=cv.channel_id
          JOIN whatsapp_templates t ON t.channel_id=ch.id
          WHERE cv.id=$1 AND ch.type='whatsapp' AND ch.deleted_at IS NULL AND ch.status='active'
            AND t.status='APPROVED' AND t.supported AND t.tenant_id=cv.tenant_id
          ORDER BY t.name,t.language`,
        [id],
      );
      const globalDelivery = env.EXTERNAL_DELIVERY_ENABLED === 'true';
      const preview = globalDelivery ? null : await this.inboxTemplateDelivery(c, id);
      const templates = result.rows;
      const customFields = templates.length ? (await c.query<{ key: string; label: string }>(
        "SELECT key,label FROM crm_fields WHERE tenant_id=$1 AND key ~ '^[a-z][a-z0-9_]{0,99}$' ORDER BY label,key",
        [req.user.tenantId],
      )).rows : [];
      return {
        templates,
        customFields,
        fields: templates.length
          ? await conversationTemplateFields(c, id, true, customFields.map(field => field.key), true)
          : {},
        deliveryEnabled: globalDelivery || !!preview?.allowed,
        marketingPolicyRequired: !!preview?.allowed && !preview.marketing,
        optInRequired: !!preview?.scoped && !preview.allowed,
      };
    });
  }

  @Post('conversations/:id/messages')
  async send(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.db.conversation(req.user.tenantId, id, async () => {
      await this.assertConversationOwner(req, id);
      const content = parse(contentSchema, body);
      if (content.template && env.EXTERNAL_DELIVERY_ENABLED !== 'true') {
        const template = content.template;
        const allowed = await this.db.withTenant(req.user.tenantId, async c => {
          const delivery = await this.inboxTemplateDelivery(c, id);
          if (!delivery.allowed) return false;
          const result = await c.query(
            `SELECT 1 FROM whatsapp_templates t JOIN conversations cv ON cv.channel_id=t.channel_id
             WHERE cv.id=$1 AND t.name=$2 AND t.language=$3 AND (t.category IN ('UTILITY','AUTHENTICATION') OR ($4 AND t.category='MARKETING')) AND t.status='APPROVED'
               AND t.supported`,
            [id, template.name, template.language, delivery.marketing],
          );
          return !!result.rowCount;
        });
        if (!allowed) throw new ForbiddenException('Preview sending requires an eligible approved template, recorded opt-in and enabled marketing policy for marketing templates');
      }
      const result = await this.messaging.sendOutbound({
        tenantId: req.user.tenantId,
        conversationId: id,
        content,
        senderType: 'agent',
        senderUserId: req.user.userId,
      });
      await this.db.withTenant(req.user.tenantId, async (c) => {
        const before = (
          await c.query('SELECT handled_by, status FROM conversations WHERE id = $1', [id])
        ).rows[0];
        await c.query(
          `UPDATE conversations SET handled_by = 'human', assigned_to = COALESCE(assigned_to, $2), status = 'open', unread_count = 0 WHERE id = $1`,
          [id, req.user.userId],
        );
        if (before?.handled_by === 'bot') {
          await this.expireSessions(c, id);
          await this.logEvent(c, id, { event: 'taken_over', by: req.user.userId });
        }
      });
      this.changed(req.user.tenantId, id, 'agent_reply');
      return result;
    });
  }

  @Get('conversations/:id/notes')
  listNotes(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.withTenant(req.user.tenantId, async (c) => {
      const result = await c.query(
        `SELECT id, content, created_at FROM messages
         WHERE tenant_id = $1 AND conversation_id = $2
           AND is_internal AND type = 'note' AND sender_type <> 'system'
         ORDER BY seq DESC`,
        [req.user.tenantId, id],
      );
      return result.rows;
    });
  }

  @Post('conversations/:id/notes')
  async note(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const { text } = parse(noteSchema, body);
    const msg = await this.db.withTenant(req.user.tenantId, async (c) => {
      const r = await c.query(
        `INSERT INTO messages (tenant_id, conversation_id, channel_id, direction, sender_type, sender_user_id, type, content, status, is_internal)
         SELECT tenant_id, id, channel_id, 'out', 'agent', $2, 'note', $3::jsonb, 'sent', true FROM conversations WHERE id = $1
         RETURNING id, seq, created_at`,
        [id, req.user.userId, JSON.stringify({ text })],
      );
      if (!r.rows[0]) throw new NotFoundException('Conversation not found');
      return r.rows[0];
    });
    this.events.emit('message.created', {
      tenantId: req.user.tenantId,
      conversationId: id,
      message: {
        id: msg.id,
        seq: Number(msg.seq),
        direction: 'out',
        senderType: 'agent',
        senderUserId: req.user.userId,
        type: 'note',
        content: { text },
        status: 'sent',
        isInternal: true,
        createdAt: msg.created_at,
      },
    });
    return { id: msg.id, seq: Number(msg.seq) };
  }

  @Patch('conversations/:id/notes/:source/:noteId')
  async editNote(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('source') source: string,
    @Param('noteId', ParseUUIDPipe) noteId: string,
    @Body() body: unknown,
  ) {
    if (source !== 'message' && source !== 'contact') throw new NotFoundException('Note not found');
    const { text } = parse(noteSchema, body);
    const result = await this.db.withTenant(req.user.tenantId, (c) =>
      c.query(
        source === 'contact'
          ? `UPDATE crm_notes SET body = $4
             WHERE tenant_id = $1 AND id = $3 AND contact_id =
               (SELECT contact_id FROM conversations WHERE tenant_id = $1 AND id = $2)`
          : `UPDATE messages SET content = content || jsonb_build_object('text', $4::text)
         WHERE tenant_id = $1 AND conversation_id = $2 AND id = $3
           AND is_internal AND type = 'note' AND sender_type <> 'system'`,
        [req.user.tenantId, id, noteId, text],
      ),
    );
    if (!result.rowCount) throw new NotFoundException('Note not found');
    this.events.emit('inbox.note.changed', {
      tenantId: req.user.tenantId,
      conversationId: id,
      source,
      noteId,
      text,
    });
    return { ok: true };
  }

  @Delete('conversations/:id/notes/:source/:noteId')
  async deleteNote(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('source') source: string,
    @Param('noteId', ParseUUIDPipe) noteId: string,
  ) {
    if (source !== 'message' && source !== 'contact') throw new NotFoundException('Note not found');
    const result = await this.db.withTenant(req.user.tenantId, (c) =>
      c.query(
        source === 'contact'
          ? `DELETE FROM crm_notes WHERE tenant_id = $1 AND id = $3 AND contact_id =
               (SELECT contact_id FROM conversations WHERE tenant_id = $1 AND id = $2)`
          : `DELETE FROM messages WHERE tenant_id = $1 AND conversation_id = $2 AND id = $3
           AND is_internal AND type = 'note' AND sender_type <> 'system'`,
        [req.user.tenantId, id, noteId],
      ),
    );
    if (!result.rowCount) throw new NotFoundException('Note not found');
    this.events.emit('inbox.note.changed', {
      tenantId: req.user.tenantId,
      conversationId: id,
      source,
      noteId,
    });
    return { ok: true };
  }

  @Post('conversations/:id/read')
  async read(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.withTenant(req.user.tenantId, (c) =>
      c.query('UPDATE conversations SET unread_count = 0 WHERE id = $1', [id]),
    );
    this.changed(req.user.tenantId, id, 'read');
    return { ok: true };
  }

  /** Shared conversation unread marker; clears when the thread is opened again. */
  @Post('conversations/:id/unread')
  async unread(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const result = await this.db.withTenant(req.user.tenantId, (c) =>
      c.query(
        'UPDATE conversations SET unread_count = GREATEST(unread_count, 1) WHERE id = $1 RETURNING unread_count',
        [id],
      ),
    );
    if (!result.rowCount) throw new NotFoundException('Conversation not found');
    this.changed(req.user.tenantId, id, 'unread');
    return { ok: true, unread_count: result.rows[0].unread_count };
  }

  // ---------------------------------------------------------------- state changes

  private async assertConversationOwner(req: AuthedRequest, id: string, managerOverride = false) {
    return this.db.withTenant(req.user.tenantId, async (c) => {
      const row = (await c.query('SELECT assigned_to FROM conversations WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!row) throw new NotFoundException('Conversation not found');
      if (row.assigned_to && row.assigned_to !== req.user.userId &&
          !(managerOverride && ['owner', 'admin'].includes(req.user.role))) {
        throw new ConflictException({ code: 'CONVERSATION_OWNED', message: 'This conversation is owned by another teammate. Request an explicit reassignment before replying.' });
      }
    });
  }

  @Patch('conversations/:id')
  async update(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.db.conversation(req.user.tenantId, id, async () => {
      const p = parse(patchSchema, body);
      await this.assertConversationOwner(req, id, true);
      if (req.user.role === 'agent' && p.assignedTo && p.assignedTo !== req.user.userId)
        throw new ForbiddenException('Only managers can assign another teammate');
      const out = await this.db.withTenant(req.user.tenantId, async (c) => {
        const cur = (
          await c.query('SELECT status, handled_by, assigned_to FROM conversations WHERE id = $1', [
            id,
          ])
        ).rows[0];
        if (!cur) throw new NotFoundException('Conversation not found');
        if (p.important !== undefined)
          await c.query('UPDATE conversations SET important=$2 WHERE id=$1', [id, p.important]);
        if (p.archived !== undefined)
          await c.query(
            'UPDATE conversations SET archived_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE id=$1',
            [id, p.archived],
          );
        if (p.blocked !== undefined) {
          await c.query(
            'UPDATE contact_channels SET blocked_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE (contact_id,channel_id)=(SELECT contact_id,channel_id FROM conversations WHERE id=$1)',
            [id, p.blocked],
          );
          if (p.blocked) await this.expireSessions(c, id);
          await this.logEvent(c, id, {
            event: p.blocked ? 'blocked' : 'unblocked',
            by: req.user.userId,
          });
        }

        if (
          p.departmentId &&
          !(
            await c.query(
              'SELECT 1 FROM departments WHERE id=$1 AND archived_at IS NULL FOR SHARE',
              [p.departmentId],
            )
          ).rowCount
        )
          throw new BadRequestException('Department not found');
        if (p.departmentId !== undefined)
          await c.query('UPDATE conversations SET department_id=$2 WHERE id=$1', [
            id,
            p.departmentId,
          ]);
        if (p.assignedTo) {
          const m = await c.query('SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.user_id=$1 AND u.disabled_at IS NULL FOR SHARE OF m,u', [p.assignedTo]);
          if (!m.rowCount)
            throw new BadRequestException('Assignee must be an active member of this workspace');
        }
        const r = await c.query(
          `UPDATE conversations SET status = COALESCE($2, status), handled_by = COALESCE($3, handled_by),
           assigned_to = CASE WHEN $4::boolean THEN $5::uuid ELSE assigned_to END
         WHERE id = $1 RETURNING id, status, handled_by, assigned_to`,
          [
            id,
            p.status ?? null,
            p.handledBy ?? null,
            p.assignedTo !== undefined,
            p.assignedTo ?? null,
          ],
        );
        const by = req.user.userId;
        if (p.status && p.status !== cur.status)
          await this.logEvent(c, id, { event: 'status', status: p.status, by });
        if (p.assignedTo !== undefined && p.assignedTo !== cur.assigned_to) {
          await this.logEvent(
            c,
            id,
            p.assignedTo
              ? { event: 'assigned', userId: p.assignedTo, by }
              : { event: 'unassigned', by },
          );
        }
        if (p.handledBy && p.handledBy !== cur.handled_by) {
          await this.expireSessions(c, id);
          await this.logEvent(c, id, {
            event: p.handledBy === 'human' ? 'taken_over' : 'returned_to_bot',
            by,
          });
        }
        return r.rows[0];
      });
      this.changed(req.user.tenantId, id, 'updated');
      return out;
    });
  }

  @Post('conversations/:id/takeover')
  async takeover(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.conversation(req.user.tenantId, id, async () => {
      await this.assertConversationOwner(req, id, true);
      const out = await this.db.withTenant(req.user.tenantId, async (c) => {
        const r = await c.query(
          "UPDATE conversations SET handled_by = 'human', assigned_to = $2, status = 'open' WHERE id = $1 RETURNING id, status, handled_by, assigned_to",
          [id, req.user.userId],
        );
        if (!r.rows[0]) throw new NotFoundException('Conversation not found');
        await this.expireSessions(c, id);
        await this.logEvent(c, id, { event: 'taken_over', by: req.user.userId });
        return r.rows[0];
      });
      this.changed(req.user.tenantId, id, 'takeover');
      return out;
    });
  }

  @Post('conversations/:id/release')
  async release(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.conversation(req.user.tenantId, id, async () => {
      await this.assertConversationOwner(req, id, true);
      const out = await this.db.withTenant(req.user.tenantId, async (c) => {
        const r = await c.query(
          "UPDATE conversations SET handled_by = 'bot', assigned_to = NULL, status = 'open' WHERE id = $1 RETURNING id, status, handled_by, assigned_to",
          [id],
        );
        if (!r.rows[0]) throw new NotFoundException('Conversation not found');
        await this.expireSessions(c, id);
        await this.logEvent(c, id, { event: 'returned_to_bot', by: req.user.userId });
        return r.rows[0];
      });
      this.changed(req.user.tenantId, id, 'release');
      return out;
    });
  }

  @Post('conversations/:id/auto-assign')
  @Roles('owner', 'admin')
  async autoAssign(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const agent = await this.assignment.autoAssignIfEnabled(req.user.tenantId, id, true);
    if (!agent)
      throw new BadRequestException('No available agent (everyone is away or at capacity)');
    return { assignedTo: agent };
  }

  // ---------------------------------------------------------------- inbound media (WhatsApp keeps media on Meta servers)

  @Get('conversations/:id/messages/:messageId/media')
  async media(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Res() res: Response,
  ) {
    const row = await this.db.withTenant(req.user.tenantId, async (c) => {
      const r = await c.query(
        `SELECT m.content, ch.type, ch.credentials_enc FROM messages m JOIN channels ch ON ch.id = m.channel_id
         WHERE m.id = $1 AND m.conversation_id = $2`,
        [messageId, id],
      );
      return r.rows[0];
    });
    const media = row?.content?.media;
    if (!media?.providerMediaId || !['whatsapp', 'telegram'].includes(row.type))
      throw new NotFoundException('No downloadable media');

    const creds = this.channels.credentials({ credentials_enc: row.credentials_enc } as ChannelRow);
    if (row.type === 'telegram') {
      const file = await telegramFile(creds.botToken, media.providerMediaId);
      const mime = MEDIA_TYPES.test(file.mimeType) ? file.mimeType : 'application/octet-stream';
      res.set({
        'Content-Type': mime,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, max-age=300',
        ...(mime === 'application/octet-stream' ? { 'Content-Disposition': 'attachment' } : {}),
      });
      res.send(file.buffer);
      return;
    }
    const auth = { Authorization: `Bearer ${creds.accessToken}` };
    const meta: any = await fetch(`${GRAPH}/${encodeURIComponent(media.providerMediaId)}`, {
      headers: auth,
      signal: AbortSignal.timeout(15000),
    })
      .then((r) => r.json())
      .catch(() => null);
    if (!meta?.url || !/^https:\/\//.test(meta.url))
      throw new NotFoundException('Media is no longer available');
    const file = await fetch(meta.url, { headers: auth, signal: AbortSignal.timeout(30000) });
    if (!file.ok) throw new NotFoundException('Media is no longer available');
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length > 16 * 1024 * 1024) throw new BadRequestException('Media is too large');

    const mime = MEDIA_TYPES.test(String(meta.mime_type ?? ''))
      ? String(meta.mime_type)
      : 'application/octet-stream';
    res.set({
      'Content-Type': mime,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=300',
      ...(mime === 'application/octet-stream' ? { 'Content-Disposition': 'attachment' } : {}),
    });
    res.send(buf);
  }

  // ---------------------------------------------------------------- availability & settings

  @Patch('team/me/availability')
  async availability(@Req() req: AuthedRequest, @Body() body: unknown) {
    const { available } = parse(availabilitySchema, body);
    return this.db.withTenant(req.user.tenantId, async (c) => {
      // Keep lock ordering consistent with assignment selection across replicas.
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      await c.query('UPDATE memberships SET available = $2 WHERE user_id = $1', [
        req.user.userId,
        available,
      ]);
      const reassigned = available ? await this.assignment.retryWaiting(req.user.tenantId) : 0;
      return { available, reassigned };
    });
  }

  @Get('inbox/settings')
  settings(@Req() req: AuthedRequest) {
    return this.assignment.getSettings(req.user.tenantId);
  }

  @Roles('owner', 'admin')
  @Put('inbox/settings')
  saveSettings(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.assignment.saveSettings(req.user.tenantId, parse(settingsSchema, body));
  }
}
