import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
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

const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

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

  async enqueueOutbound(c: PoolClient, p: OutboundMessage) {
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
        return { id: existing.id, seq: Number(existing.seq), createdAt: existing.created_at, status: existing.status, created: false };
      }
    }


      const row = (
        await c.query(
          `SELECT cv.id, cv.last_inbound_at, ch.id AS channel_id, ch.type, ch.status, ch.credentials_enc,
                  cc.external_id AS recipient
           FROM conversations cv
           JOIN channels ch ON ch.id = cv.channel_id
           JOIN contact_channels cc ON cc.contact_id = cv.contact_id AND cc.channel_id = cv.channel_id
           WHERE cv.id = $1 AND ch.deleted_at IS NULL FOR SHARE OF ch`,
          [p.conversationId],
        )
      ).rows[0];
      if (!row) throw new NotFoundException('Conversation not found');
      if (row.status !== 'active') throw new BadRequestException('Channel is disabled');

      if (
        row.type === 'whatsapp' &&
        (!row.last_inbound_at || Date.now() - new Date(row.last_inbound_at).getTime() > WHATSAPP_WINDOW_MS)
      ) {
        throw new BadRequestException({
          code: 'WINDOW_EXPIRED',
          message: 'WhatsApp 24-hour window expired; a template message is required',
        });
      }

      const msg = (
        await c.query(
          `INSERT INTO messages (tenant_id, conversation_id, channel_id, direction, sender_type, sender_user_id, type, content, status, idempotency_key)
           VALUES ($1, $2, $3, 'out', $4, $5, $6, $7, $8, COALESCE($9::uuid, gen_random_uuid())) RETURNING id, seq, created_at`,
          [
            p.tenantId,
            p.conversationId,
            row.channel_id,
            p.senderType,
            p.senderUserId ?? null,
            messageTypeOf(p.content),
            JSON.stringify(p.content),
            row.type === 'web' ? 'sent' : 'queued',
            p.idempotencyKey ?? null,
          ],
        )
      ).rows[0];
      await c.query('UPDATE conversations SET last_message_at = now() WHERE id = $1', [p.conversationId]);
      return {
        id: String(msg.id), seq: Number(msg.seq), createdAt: msg.created_at as Date,
        status: row.type === 'web' ? 'sent' : 'queued', created: true,
      };
  }

  publishOutbound(p: OutboundMessage, queued: Awaited<ReturnType<MessagingService['enqueueOutbound']>>) {
    this.events.emit('message.created', {
      tenantId: p.tenantId, conversationId: p.conversationId,
      message: {
        id: queued.id, seq: queued.seq, direction: 'out', senderType: p.senderType,
        senderUserId: p.senderUserId ?? null, type: messageTypeOf(p.content), content: p.content,
        status: queued.status, isInternal: false, createdAt: queued.createdAt.toISOString(),
      },
    });
  }

  async dispatchOutbound(tenantId: string, messageId: string) {
    const row = await this.db.withTenant(tenantId, async (client) => {
      const { rows: [job] } = await client.query<{
        conversation_id: string; idempotency_key: string; content: MessageContent; dispatch_started_at: Date | null;
        dispatch_attempts: number; type: string; last_inbound_at: Date | null; recipient: string | null;
        credentials_enc: string | null; active: boolean;
      }>(`
        SELECT m.conversation_id, m.idempotency_key, m.content, m.dispatch_started_at, m.dispatch_attempts, ch.type,
          cv.last_inbound_at, cc.external_id AS recipient, ch.credentials_enc,
          ch.status = 'active' AND ch.deleted_at IS NULL AS active
        FROM messages m JOIN channels ch ON ch.id = m.channel_id JOIN conversations cv ON cv.id = m.conversation_id
        LEFT JOIN contact_channels cc ON cc.channel_id = m.channel_id AND cc.contact_id = cv.contact_id
        WHERE m.id = $1 AND m.direction = 'out' AND m.status = 'queued' AND m.dispatch_available_at <= now()
          AND (m.dispatch_started_at IS NULL OR m.dispatch_started_at <= now() - interval '2 minutes')
        FOR UPDATE OF m
      `, [messageId]);
      if (!job) return;
      if (!job.dispatch_started_at) {
        await client.query('UPDATE messages SET dispatch_started_at = now(), dispatch_attempts = dispatch_attempts + 1 WHERE id = $1', [messageId]);
      }
      return job;
    });
    if (!row) return;

    const settle = async (status: 'sent' | 'failed', externalId: string | null, error?: string) => {
      const result = await this.db.withTenant(tenantId, (client) => client.query(`
        UPDATE messages SET status = $2, external_id = COALESCE($3, external_id), error = $4
        WHERE id = $1 AND status = 'queued'
      `, [messageId, status, externalId, error ?? null]));
      if (result.rowCount) this.events.emit('message.status', {
        tenantId, conversationId: row.conversation_id, messageId, status, error,
      });
    };
    if (row.dispatch_started_at) {
      await settle('failed', null, 'Delivery uncertain after worker interruption; automatic resend suppressed');
      return;
    }
    if (!row.active || !row.recipient || !this.adapters[row.type] ||
        (row.type === 'whatsapp' && (!row.last_inbound_at || Date.now() - row.last_inbound_at.getTime() > WHATSAPP_WINDOW_MS))) {
      await settle('failed', null, 'Channel unavailable or messaging window expired');
      return;
    }

    let externalId: string | null;
    try {
      const creds = this.channels.credentials({ credentials_enc: row.credentials_enc });
      ({ externalId } = await this.adapters[row.type].send(creds, row.recipient, row.content, row.idempotency_key));
    } catch (error) {
      if (error instanceof GraphSendError && error.status === 429 && row.dispatch_attempts < 4) {
        await this.db.withTenant(tenantId, (client) => client.query(`
          UPDATE messages SET dispatch_started_at = NULL, dispatch_available_at = now() + ($2 * interval '1 second')
          WHERE id = $1 AND status = 'queued'
        `, [messageId, 5 * 2 ** row.dispatch_attempts]));
      } else {
        await settle('failed', null, error instanceof GraphSendError && error.status < 500
          ? 'Provider rejected the message' : 'Delivery uncertain; automatic resend suppressed');
      }
      return;
    }
    await settle(externalId ? 'sent' : 'failed', externalId, externalId ? undefined : 'Provider acknowledgement missing');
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
        `UPDATE messages SET status = $1::text, error = $2, external_id = COALESCE(external_id, $4)
         WHERE channel_id = $3 AND (external_id = $4 OR (external_id IS NULL AND idempotency_key = $5)) AND direction = 'out'
           AND (
             ($1::text = 'failed' AND status IN ('queued','sent'))
             OR (status = 'failed' AND external_id IS NULL AND $5::uuid IS NOT NULL AND $1::text <> 'failed')
             OR array_position(ARRAY['queued','sent','delivered','read'], status) <
                array_position(ARRAY['queued','sent','delivered','read'], $1::text)
           )
         RETURNING id, conversation_id`,
        [status, error ?? null, channel.id, externalMessageId, key],
      ),
    );
    for (const row of upd.rows) {
      this.events.emit('message.status', { tenantId: channel.tenant_id, conversationId: row.conversation_id, messageId: row.id, status, error });
    }
  }
}
