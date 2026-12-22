import { LIMIT } from '../plans/limits';
import { PlansService } from '../plans/plans.service';
import { assertApprovedTemplate } from './whatsapp-templates.service';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DatabaseService } from '../database/database.service';
import { MetaAdapter } from './adapters/meta.adapter';
import { WhatsAppAdapter } from './adapters/whatsapp.adapter';
import { ChannelAdapter, GraphSendError } from './adapters/adapter';
import { ChannelRow, ChannelsService } from './channels.service';
import { MessageContent, messageTypeOf, validateOutbound } from './message-content';

export interface InboundMessage {
  contactExternalId: string;
  contactName?: string;
  externalMessageId?: string;
  content: MessageContent;
}

export interface OutboundMessage {
  tenantId: string;
  conversationId: string;
  content: MessageContent;
  senderType: 'bot' | 'agent' | 'system';
  senderUserId?: string;
  idempotencyKey?: string;
}

export interface MessageReceivedEvent {
  tenantId: string;
  channelId: string;
  channelType: string;
  conversationId: string;
  contactId: string;
  messageId: string;
  handledBy: 'bot' | 'human';
  content: MessageContent;
}

export const PROVIDER_CLOSED_WINDOW = `EXISTS (
  SELECT 1 FROM messages refusal
  WHERE refusal.conversation_id = cv.id AND refusal.direction = 'out' AND refusal.status = 'failed'
    AND refusal.error LIKE '131047:%'
    AND refusal.dispatch_started_at >= COALESCE(cv.last_inbound_at, '-infinity'::timestamptz)
)`;

const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

const TERMINAL_META_CODES = new Set([131047, 132000, 132001]);

export function providerRejectedBeforeDelivery(error: unknown): boolean {
  if (error instanceof GraphSendError) {
    if (error.code && TERMINAL_META_CODES.has(error.code)) return false;
    return error.status === 429 || (error.explicitRejection && error.status >= 400 && error.status < 500
      && error.status !== 408 && error.status !== 409);
  }
  if (!(error instanceof TypeError) || !error.cause || typeof error.cause !== 'object' || !('code' in error.cause)) return false;
  return ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED',
    'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE'].includes(String(error.cause.code));
}

@Injectable()
export class MessagingService {
  private readonly log = new Logger(MessagingService.name);
  private readonly adapters: Record<string, ChannelAdapter>;

  constructor(
    private readonly db: DatabaseService,
    private readonly channels: ChannelsService,
    private readonly events: EventEmitter2,
    whatsapp: WhatsAppAdapter,
    meta: MetaAdapter,
    private readonly plans: PlansService = new PlansService(db),
  ) {
    this.adapters = { whatsapp, facebook: meta, instagram: meta };
  }

  /** رسالة واردة من أي قناة: ينشئ جهة الاتصال والمحادثة ويحفظ الرسالة ثم يطلق حدث message.received */
  async receive(channel: ChannelRow, msg: InboundMessage) {
    const type = messageTypeOf(msg.content);

    const result = await this.db.withTenant(channel.tenant_id, async (c) => {
      const active = await c.query(
        "SELECT id FROM channels WHERE id = $1 AND deleted_at IS NULL AND status = 'active' FOR SHARE",
        [channel.id],
      );
      if (!active.rowCount) {
        this.log.warn(`No active channel for ${channel.type}:${channel.id}`);
        throw new NotFoundException('Channel not found');
      }

      await c.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [LIMIT.contacts, channel.tenant_id]);
      // 1) جهة الاتصال
      let contactId: string | undefined = (
        await c.query('SELECT contact_id FROM contact_channels WHERE channel_id = $1 AND external_id = $2', [
          channel.id,
          msg.contactExternalId,
        ])
      ).rows[0]?.contact_id;

      if (!contactId) {
        const created = await c.query(
          'INSERT INTO contacts (tenant_id, name, phone) VALUES ($1, $2, $3) RETURNING id',
          [channel.tenant_id, msg.contactName ?? null, channel.type === 'whatsapp' ? msg.contactExternalId : null],
        );
        const link = await c.query(
          `INSERT INTO contact_channels (tenant_id, contact_id, channel_id, external_id)
           VALUES ($1, $2, $3, $4) ON CONFLICT (channel_id, external_id) DO NOTHING RETURNING contact_id`,
          [channel.tenant_id, created.rows[0].id, channel.id, msg.contactExternalId],
        );
        if (link.rows[0]) {
          contactId = link.rows[0].contact_id;
        } else {
          await c.query('DELETE FROM contacts WHERE id = $1', [created.rows[0].id]);
          contactId = (
            await c.query('SELECT contact_id FROM contact_channels WHERE channel_id = $1 AND external_id = $2', [
              channel.id,
              msg.contactExternalId,
            ])
          ).rows[0].contact_id;
        }
      }

      // 2) المحادثة المفتوحة (أو فتح واحدة جديدة)
      let conv = (
        await c.query(
          `INSERT INTO conversations (tenant_id, channel_id, contact_id) VALUES ($1, $2, $3)
           ON CONFLICT (channel_id, contact_id) WHERE status <> 'closed' DO NOTHING
           RETURNING id, handled_by`,
          [channel.tenant_id, channel.id, contactId],
        )
      ).rows[0];
      if (!conv) {
        conv = (
          await c.query(
            "SELECT id, handled_by FROM conversations WHERE channel_id = $1 AND contact_id = $2 AND status <> 'closed'",
            [channel.id, contactId],
          )
        ).rows[0];
      }

      // 3) الرسالة (مع منع التكرار)
      const inserted = await c.query(
        `INSERT INTO messages (tenant_id, conversation_id, channel_id, direction, sender_type, type, content, external_id, status, flow_pending)
         VALUES ($1, $2, $3, 'in', 'contact', $4, $5, $6, 'received', true)
         ON CONFLICT (channel_id, external_id) WHERE external_id IS NOT NULL DO NOTHING
         RETURNING id, seq`,
        [channel.tenant_id, conv.id, channel.id, type, JSON.stringify(msg.content), msg.externalMessageId ?? null],
      );
      if (!inserted.rows[0]) return { duplicate: true as const };

      await c.query(
        `UPDATE conversations SET last_message_at = now(), last_inbound_at = now(), unread_count = unread_count + 1
         WHERE id = $1`,
        [conv.id],
      );
      return {
        duplicate: false as const,
        contactId: contactId as string,
        conversationId: conv.id as string,
        handledBy: conv.handled_by as 'bot' | 'human',
        messageId: inserted.rows[0].id as string,
        seq: Number(inserted.rows[0].seq),
      };
    });

    if (result.duplicate) return { duplicate: true as const };

    this.events.emit('message.created', {
      tenantId: channel.tenant_id,
      conversationId: result.conversationId,
      message: {
        id: result.messageId,
        seq: result.seq,
        direction: 'in',
        senderType: 'contact',
        senderUserId: null,
        type,
        content: msg.content,
        status: 'received',
        isInternal: false,
        createdAt: new Date().toISOString(),
      },
    });
    return result;
  }

  async sendOutbound(p: OutboundMessage) {
    const queued = await this.db.withTenant(p.tenantId, (client) => this.enqueueOutbound(client, p));
    if (queued.created) this.publishOutbound(p, queued);
    return queued;
  }

  async enqueueOutbound(c: PoolClient, p: OutboundMessage, storeTerminalFailure = false) {
    validateOutbound(p.content);
    if (p.idempotencyKey) {
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [p.tenantId, p.idempotencyKey]);
      const { rows: [existing] } = await c.query<{
        id: string; seq: string; created_at: Date; status: string; same: boolean;
      }>(`
        SELECT id, seq, created_at, status,
          conversation_id = $2 AND content = $3::jsonb AND sender_type = $4
          AND sender_user_id IS NOT DISTINCT FROM $5::uuid AS same
        FROM messages WHERE idempotency_key = $1 AND direction = 'out'
      `, [p.idempotencyKey, p.conversationId, JSON.stringify(p.content), p.senderType, p.senderUserId ?? null]);
      if (existing) {
        if (!existing.same) throw new ConflictException('Idempotency key already used for a different message');
        return { id: existing.id, seq: Number(existing.seq), createdAt: existing.created_at, status: existing.status, error: null, internal: false, created: false };
      }
    }


      const row = (
        await c.query(
          `SELECT cv.id, cv.last_inbound_at, ch.id AS channel_id, ch.type, ch.status, ch.credentials_enc,
                  ${PROVIDER_CLOSED_WINDOW} AS provider_closed, cc.external_id AS recipient, ch.deleted_at
           FROM conversations cv
           JOIN channels ch ON ch.id = cv.channel_id
           LEFT JOIN contact_channels cc ON cc.contact_id = cv.contact_id AND cc.channel_id = cv.channel_id
           WHERE cv.id = $1 FOR SHARE OF ch`,
          [p.conversationId],
        )
      ).rows[0];
      if (!row) throw new NotFoundException('Conversation not found');
      const missingRoute = Boolean(row.deleted_at) || !row.recipient;
      const disabled = row.status !== 'active';
      if (!storeTerminalFailure) {
        if (missingRoute) throw new NotFoundException('Conversation not found');
        if (disabled) throw new BadRequestException('Channel is disabled');
      }

      if (p.content.template) {
        if (row.type !== 'whatsapp') throw new BadRequestException({ code: 'TEMPLATE_NOT_APPROVED', message: 'Templates require WhatsApp' });
        await assertApprovedTemplate(c, row.channel_id, p.content.template);
      }
      const expired = !p.content.template &&

        row.type === 'whatsapp' &&
        (row.provider_closed || !row.last_inbound_at || Date.now() - new Date(row.last_inbound_at).getTime() >= WHATSAPP_WINDOW_MS);
      if (expired && !storeTerminalFailure) {
        throw new BadRequestException({
          code: 'WINDOW_EXPIRED',
          message: 'WhatsApp 24-hour window expired; a template message is required',
        });
      }

      let error = missingRoute ? 'Conversation not found' : disabled ? 'Channel is disabled'
        : expired ? 'WINDOW_EXPIRED: WhatsApp 24-hour window expired' : null;
      let internal = false;
      try {
        await this.plans.assertMessagingLimit(c, p.tenantId, LIMIT.messages);
      } catch (failure) {
        if (!storeTerminalFailure || !(failure instanceof ForbiddenException)) throw failure;
        const response = failure.getResponse();
        if (typeof response !== 'object' || !('code' in response) || response.code !== 'PLAN_LIMIT') throw failure;
        internal = true;
        error = 'PLAN_LIMIT: Monthly outbound allowance reached. Upgrade to send more messages.';
      }
      const status = error ? 'failed' : row.type === 'web' ? 'sent' : 'queued';
      const msg = (
        await c.query(
          `INSERT INTO messages (tenant_id, conversation_id, channel_id, direction, sender_type, sender_user_id, type, content, status, idempotency_key, error, is_internal)
           VALUES ($1, $2, $3, 'out', $4, $5, $6, $7, $8, COALESCE($9::uuid, gen_random_uuid()), $10, $11) RETURNING id, seq, created_at`,
          [
            p.tenantId,
            p.conversationId,
            row.channel_id,
            p.senderType,
            p.senderUserId ?? null,
            messageTypeOf(p.content),
            JSON.stringify(p.content),
            status,
            p.idempotencyKey ?? null,
            error,
            internal,
          ],
        )
      ).rows[0];
      await c.query('UPDATE conversations SET last_message_at = now() WHERE id = $1', [p.conversationId]);
      return {
        id: String(msg.id), seq: Number(msg.seq), createdAt: msg.created_at as Date,
        status, error, internal, created: true,
      };
  }

  publishOutbound(p: OutboundMessage, queued: Awaited<ReturnType<MessagingService['enqueueOutbound']>>, resendOf?: string) {
    this.events.emit('message.created', {
      tenantId: p.tenantId, conversationId: p.conversationId,
      message: {
        id: queued.id, seq: queued.seq, direction: 'out', senderType: p.senderType,
        senderUserId: p.senderUserId ?? null, type: messageTypeOf(p.content), content: p.content,
        status: queued.status, error: queued.error, resendOf, isInternal: queued.internal, createdAt: queued.createdAt.toISOString(),
      },
    });
  }

  async resendUncertain(tenantId: string, conversationId: string, originalId: string, actorId: string, key: string) {
    const { message, queued } = await this.db.withTenant(tenantId, async (client) => {
      const { rows: [original] } = await client.query<{ content: MessageContent; delivery_uncertain: boolean; dispatch_exhausted: boolean }>(
        "SELECT content, delivery_uncertain, dispatch_exhausted FROM messages WHERE id = $1 AND conversation_id = $2 AND direction = 'out' FOR UPDATE",
        [originalId, conversationId],
      );
      if (!original) throw new NotFoundException('Message not found');
      const previous = await client.query<{ idempotency_key: string }>(
        'SELECT idempotency_key FROM messages WHERE resend_of = $1 LIMIT 1', [originalId],
      );
      if (previous.rowCount && previous.rows[0].idempotency_key !== key) throw new ConflictException('Message already resent');
      if (!previous.rowCount && !original.delivery_uncertain && !original.dispatch_exhausted) {
        throw new ConflictException('Message is not eligible for resend');
      }
      const message: OutboundMessage = { tenantId, conversationId, content: original.content, senderType: 'agent',
        senderUserId: actorId, idempotencyKey: key };
      const queued = await this.enqueueOutbound(client, message);
      const audit = await client.query(`
        UPDATE messages SET resend_of = $2 WHERE id = $1 AND (resend_of = $2 OR ($3 AND resend_of IS NULL))
      `, [queued.id, originalId, queued.created]);
      if (!audit.rowCount) throw new ConflictException('Idempotency key already used');
      return { message, queued };
    });
    if (queued.created) this.publishOutbound(message, queued, originalId);
    return queued;
  }

  async dispatchOutbound(tenantId: string, messageId: string) {
    const row = await this.db.withTenant(tenantId, async (client) => {
      const { rows: [job] } = await client.query<{
        conversation_id: string; channel_id: string; idempotency_key: string; content: MessageContent; dispatch_started_at: Date | null;
        dispatch_attempts: number; type: string; last_inbound_at: Date | null; provider_closed: boolean; recipient: string | null;
        credentials_enc: string | null; active: boolean;
      }>(`
        SELECT m.conversation_id, m.channel_id, COALESCE(m.idempotency_key, m.id) AS idempotency_key, m.content, m.dispatch_started_at, m.dispatch_attempts, ch.type,
          cv.last_inbound_at, ${PROVIDER_CLOSED_WINDOW} AS provider_closed, cc.external_id AS recipient, ch.credentials_enc,
          ch.status = 'active' AND ch.deleted_at IS NULL AS active
        FROM messages m JOIN channels ch ON ch.id = m.channel_id JOIN conversations cv ON cv.id = m.conversation_id
        LEFT JOIN contact_channels cc ON cc.channel_id = m.channel_id AND cc.contact_id = cv.contact_id
        WHERE m.id = $1 AND m.direction = 'out' AND m.status = 'queued' AND m.dispatch_available_at <= now()
          AND (m.dispatch_started_at IS NULL OR COALESCE(m.dispatch_lease_until, m.dispatch_started_at + interval '2 minutes') <= now())
        FOR UPDATE OF m
      `, [messageId]);
      if (!job) return;
      if (!job.dispatch_started_at) {
        await client.query(`
          UPDATE messages SET dispatch_started_at = now(), dispatch_lease_until = now() + interval '2 minutes',
            dispatch_attempts = dispatch_attempts + 1 WHERE id = $1
        `, [messageId]);
        job.dispatch_attempts++;
      }
      return job;
    });
    if (!row) return;

    const settle = async (status: 'sent' | 'failed', externalId: string | null, error?: string, uncertain = false, exhausted = false) => {
      const result = await this.db.withTenant(tenantId, (client) => client.query(`
        UPDATE messages SET status = $2, external_id = COALESCE($3, external_id), error = $4, delivery_uncertain = $5, dispatch_exhausted = $6,
          dispatch_lease_until = NULL
        WHERE id = $1 AND status = 'queued' AND dispatch_attempts = $7
          AND (NOT $8::boolean OR COALESCE(dispatch_lease_until, dispatch_started_at + interval '2 minutes') <= now())
      `, [messageId, status, externalId, error ?? null, uncertain, exhausted, row.dispatch_attempts, Boolean(row.dispatch_started_at)]));
      if (!result.rowCount) {
        let storedAttempt: number | null = null;
        let storedStatus: string | null = null;
        try {
          const lookup = await this.db.withTenant(tenantId, (client) => client.query<{ dispatch_attempts: number; status: string }>(
            'SELECT dispatch_attempts, status FROM messages WHERE id = $1', [messageId],
          ));
          storedAttempt = lookup.rows[0]?.dispatch_attempts ?? null;
          storedStatus = lookup.rows[0]?.status ?? null;
        } catch {
          // The settlement already finished; log the missing diagnostic without changing its outcome.
        }
        this.log.error({ messageId, tenantId, desiredStatus: status, heldAttempt: row.dispatch_attempts, storedAttempt, storedStatus },
          'Outbound settlement changed no rows');
        return;
      }
      this.events.emit('message.status', {
        tenantId, conversationId: row.conversation_id, messageId, status, error, deliveryUncertain: uncertain, dispatchExhausted: exhausted,
      });
    };
    if (row.dispatch_started_at) {
      await settle('failed', null, 'Delivery uncertain after worker interruption; automatic resend suppressed', true);
      return;
    }
    if (!row.active || !row.recipient || !this.adapters[row.type] ||
        (row.type === 'whatsapp' && !row.content.template && (row.provider_closed || !row.last_inbound_at || Date.now() - row.last_inbound_at.getTime() >= WHATSAPP_WINDOW_MS))) {
      await settle('failed', null, 'Channel unavailable or messaging window expired');
      return;
    }

    if (row.content.template) {
      const template = row.content.template;
      try {
        await this.db.withTenant(tenantId, (client) => assertApprovedTemplate(client, row.channel_id, template));
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        await settle('failed', null, 'TEMPLATE_NOT_APPROVED or TEMPLATE_PARAMETERS');
        return;
      }
    }

    let renewing: Promise<void> | undefined;
    let renewalFailures = 0;
    let leaseLossLogged = false;
    const heartbeat = setInterval(() => {
      renewing ??= this.db.withTenant(tenantId, async (client) => {
        return client.query(`
          UPDATE messages SET dispatch_lease_until = now() + interval '2 minutes'
          WHERE id = $1 AND status = 'queued' AND dispatch_attempts = $2
            AND dispatch_lease_until > now()
        `, [messageId, row.dispatch_attempts]);
      }).then((result) => {
        if (result.rowCount) {
          renewalFailures = 0;
        } else if (!leaseLossLogged) {
          leaseLossLogged = true;
          this.log.error({ messageId }, 'Outbound dispatch lease lost');
        }
      }).catch((error: unknown) => {
        renewalFailures++;
        const details = { messageId, failures: renewalFailures, reason: error instanceof Error ? error.message : undefined };
        if (renewalFailures === 1) this.log.warn(details, 'Dispatch lease renewal failed');
        if (renewalFailures >= 3) this.log.error(details, 'Dispatch lease renewal failed');
      }).finally(() => { renewing = undefined; });
    }, 10_000);
    heartbeat.unref();
    try {
      let externalId: string | null;
      try {
        const creds = this.channels.credentials({ credentials_enc: row.credentials_enc });
        ({ externalId } = await this.adapters[row.type].send(creds, row.recipient, row.content, row.idempotency_key));
      } catch (error) {
        if (error instanceof GraphSendError && error.code && TERMINAL_META_CODES.has(error.code)) {
          await settle('failed', null, error.code + ': ' + error.message);
          if (error.code === 131047) {
            this.events.emit('conversation.updated', { tenantId, conversationId: row.conversation_id, reason: 'whatsapp_window_closed' });
          }
          return;
        }
        const rejected = providerRejectedBeforeDelivery(error);
        if (rejected && row.dispatch_attempts <= 4) {
          await this.db.withTenant(tenantId, (client) => client.query(`
            UPDATE messages SET dispatch_started_at = NULL, dispatch_lease_until = NULL, dispatch_available_at = now() + ($2 * interval '1 second')
            WHERE id = $1 AND status = 'queued' AND dispatch_attempts = $3
          `, [messageId, 5 * 2 ** (row.dispatch_attempts - 1), row.dispatch_attempts]));
        } else {
          await settle('failed', null, rejected
            ? 'Provider rejected the message after retries' : 'Delivery uncertain; automatic resend suppressed', !rejected, rejected);
        }
        return;
      }
      await settle(externalId ? 'sent' : 'failed', externalId, externalId ? undefined : 'Provider acknowledgement missing', !externalId);
    } finally {
      clearInterval(heartbeat);
      await renewing;
    }
  }

  /** تحديث حالة التسليم/القراءة القادمة من المزوّد */
  async updateStatus(
    channel: ChannelRow,
    externalMessageId: string,
    status: 'sent' | 'delivered' | 'read' | 'failed',
    error?: string,
    deliveryKey?: string,
  ) {
    const key = deliveryKey && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(deliveryKey) ? deliveryKey : null;
    const upd = await this.db.withTenant(channel.tenant_id, (c) =>
      c.query(
        `UPDATE messages SET status = $1::text, error = $2, delivery_uncertain = false, dispatch_exhausted = false, external_id = COALESCE(external_id, $4)
         WHERE channel_id = $3 AND (external_id = $4 OR (external_id IS NULL AND COALESCE(idempotency_key, id) = $5)) AND direction = 'out'
           AND (
             ($1::text = 'failed' AND status IN ('queued','sent'))
             OR (delivery_uncertain AND external_id IS NULL AND $5::uuid IS NOT NULL)
             OR array_position(ARRAY['queued','sent','delivered','read'], status) <
                array_position(ARRAY['queued','sent','delivered','read'], $1::text)
           )
         RETURNING id, conversation_id`,
        [status, error ?? null, channel.id, externalMessageId, key],
      ),
    );
    for (const row of upd.rows) {
      this.events.emit('message.status', { tenantId: channel.tenant_id, conversationId: row.conversation_id, messageId: row.id, status, error, deliveryUncertain: false, dispatchExhausted: false });
    }
  }
}
