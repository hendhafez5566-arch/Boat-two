import { validateTemplateParameters } from './template-contract';
import { DeliveryBudget } from './delivery-budget';
import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { env } from '../config/env';
import { ChannelsService } from './channels.service';
import { MetaAdapter } from './adapters/meta.adapter';
import { WhatsAppAdapter } from './adapters/whatsapp.adapter';
import { TelegramAdapter } from './adapters/telegram.adapter';
import { ProviderError, sendWithTyping } from './adapters/adapter';
import { previewBotDeliveryAllowed, previewAgentDeliveryAllowed, previewWhatsAppConversationsAllowed, previewInboxTemplateAllowed } from './preview-bot-delivery';
import { EventEmitter2 } from '@nestjs/event-emitter';
@Injectable()
export class OutboundService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  private log = new Logger(OutboundService.name);
  constructor(
    private db: DatabaseService,
    private budget: DeliveryBudget,
    private channels: ChannelsService,
    private whatsapp: WhatsAppAdapter,
    private meta: MetaAdapter,
    private telegram: TelegramAdapter,
    private readonly events?: EventEmitter2,
  ) {}
  onModuleInit() {
    if (process.env.NODE_ENV !== 'test') {
      this.timer = setInterval(() => void this.tick(), 1000);
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const due = await this.db.query<{ id: string; tenant_id: string }>(
        'SELECT * FROM outbound_due(20)',
      );
      for (const job of due.rows) {
        const row = await this.db.withTenant(job.tenant_id, async (c) => {
          const j = (
            await c.query(
              "SELECT * FROM outbound_jobs WHERE id=$1 AND status IN ('pending','sending') AND ((status='sending' AND lease_until<now()) OR (status='pending' AND available_at<=now())) FOR UPDATE SKIP LOCKED",
              [job.id],
            )
          ).rows[0];
          if (!j) return null;
          if (j.status === 'sending') {
            await c.query(
              "UPDATE outbound_jobs SET status='ambiguous',error='Worker lease expired after send began; reconcile with provider before retry',updated_at=now() WHERE id=$1",
              [j.id],
            );
            return null;
          }
          const message = (
            await c.query(
              `SELECT m.*,live_ch.type AS channel_type,live_ch.status AS channel_status,live_ch.credentials_enc,ch.deleted_at,cv.last_inbound_at,(SELECT im.external_id FROM messages im WHERE im.conversation_id=m.conversation_id AND im.direction='in' AND im.external_id IS NOT NULL ORDER BY im.created_at DESC LIMIT 1) AS last_inbound_message_id,cc.external_id AS recipient,cc.blocked_at,
               cv.crm_initiated AND cv.last_inbound_at IS NULL AND
                 (ct.archived_at IS NOT NULL OR ct.merged_into_id IS NOT NULL OR NOT EXISTS(
                   SELECT 1 FROM contact_consents s WHERE s.contact_id=cv.contact_id
                     AND s.channel_id=cv.channel_id AND s.status='opted_in'
                 )) AS crm_consent_denied
               FROM messages m JOIN channels ch ON ch.id=m.channel_id LEFT JOIN channels live_ch ON live_ch.id=ch.id AND live_ch.deleted_at IS NULL JOIN conversations cv ON cv.id=m.conversation_id JOIN contacts ct ON ct.id=cv.contact_id LEFT JOIN contact_channels cc ON cc.channel_id=m.channel_id AND cc.contact_id=cv.contact_id WHERE m.id=$1`,
              [j.message_id],
            )
          ).rows[0];
          if (message?.deleted_at || message?.blocked_at || message?.crm_consent_denied) {
            const reason = message.deleted_at ? 'CHANNEL_ARCHIVED' : message.blocked_at ? 'RECIPIENT_BLOCKED' : 'CRM_CONSENT_WITHDRAWN';
            await c.query(
              "UPDATE outbound_jobs SET status='failed',error=$2,updated_at=now() WHERE id=$1",
              [j.id, reason],
            );
            await c.query(
              "UPDATE messages SET status='failed',error=$2 WHERE id=$1",
              [j.message_id, reason],
            );
            return null;
          }
          const marketing = (
            await c.query(
              `SELECT r.canonical_contact_id,ct.archived_at,ct.merged_into_id,
            EXISTS(SELECT 1 FROM contact_consents s WHERE s.contact_id=r.canonical_contact_id AND s.channel_id=p.channel_id AND s.status='opted_in') AS consent
            FROM campaign_recipients r JOIN campaigns p ON p.id=r.campaign_id JOIN contacts ct ON ct.id=r.canonical_contact_id WHERE r.message_id=$1`,
              [j.message_id],
            )
          ).rows[0];
          if (
            marketing &&
            (!marketing.consent || marketing.archived_at || marketing.merged_into_id)
          ) {
            await c.query(
              "UPDATE outbound_jobs SET status='failed',error='Marketing consent withdrawn or contact archived',updated_at=now() WHERE id=$1",
              [j.id],
            );
            await c.query(
              "UPDATE messages SET status='failed',error='MARKETING_PERMISSION_REVOKED' WHERE id=$1",
              [j.message_id],
            );
            return null;
          }
          if (marketing && message) {
            const policy = (
              await c.query(
                'SELECT marketing_enabled FROM channel_delivery_policy WHERE channel_id=$1',
                [message.channel_id],
              )
            ).rows[0];
            const closedWindow =
              ['facebook', 'instagram'].includes(message.channel_type) &&
              (!message.last_inbound_at ||
                Date.now() - new Date(message.last_inbound_at).getTime() > 86400000);
            if (!policy?.marketing_enabled || closedWindow) {
              await c.query(
                "UPDATE outbound_jobs SET status='blocked',error='Marketing policy disabled or provider response window expired',updated_at=now() WHERE id=$1",
                [j.id],
              );
              return null;
            }
          }
          const previewTemplate = env.EXTERNAL_DELIVERY_ENABLED !== 'true' && !marketing
            && message?.channel_type === 'whatsapp' && message.sender_type === 'agent'
            && !message.flow_id && message.content.template
            && previewInboxTemplateAllowed(message.channel_id, process.env, Date.now(), message.created_at)
            && (await c.query(
              `SELECT t.category FROM conversations cv JOIN contacts ct ON ct.id=cv.contact_id
               JOIN contact_consents s ON s.contact_id=cv.contact_id AND s.channel_id=cv.channel_id
               JOIN whatsapp_templates t ON t.channel_id=cv.channel_id
               WHERE cv.id=$1 AND s.status='opted_in' AND ct.archived_at IS NULL AND ct.merged_into_id IS NULL
                 AND t.name=$2 AND t.language=$3 AND t.status='APPROVED'
                 AND (t.category IN ('UTILITY','AUTHENTICATION') OR (t.category='MARKETING' AND EXISTS (
                   SELECT 1 FROM channel_delivery_policy dp WHERE dp.channel_id=cv.channel_id AND dp.marketing_enabled
                 )))
                 AND t.supported`,
              [message.conversation_id, message.content.template.name, message.content.template.language],
            )).rows[0];
          const previewDeliveryAllowed =
            !!previewTemplate ||
            previewBotDeliveryAllowed(message, !!marketing) ||
            previewAgentDeliveryAllowed(message, !!marketing) ||
            previewWhatsAppConversationsAllowed(message, !!marketing);
          if (
            !message || !message.recipient ||
            message.channel_status !== 'active' ||
            (env.EXTERNAL_DELIVERY_ENABLED !== 'true' && !previewDeliveryAllowed)
          ) {
            const reason = !message || !message.recipient
              ? 'RECIPIENT_UNAVAILABLE'
              : message.channel_status !== 'active'
                ? 'CHANNEL_INACTIVE'
                : 'EXTERNAL_DELIVERY_DISABLED';
            await c.query(
              "UPDATE outbound_jobs SET status='blocked',error=$2,updated_at=now() WHERE id=$1",
              [j.id, reason],
            );
            // The request was accepted into the queue but not sent. Do not
            // leave it indefinitely displaying as "sending" in the Inbox.
            if (message) {
              await c.query(
                "UPDATE messages SET status='failed',error=$2 WHERE id=$1",
                [j.message_id, reason],
              );
              this.events?.emit('message.status', {
                tenantId: job.tenant_id,
                conversationId: message.conversation_id,
                messageId: j.message_id,
                status: 'failed',
                error: reason,
              });
            }
            return null;
          }
          if (
            message.channel_type === 'whatsapp' &&
            !message.content.template &&
            (!message.last_inbound_at ||
              Date.now() - new Date(message.last_inbound_at).getTime() > 86400000)
          ) {
            await c.query(
              "UPDATE outbound_jobs SET status='failed',error='WhatsApp window expired; approved template required',updated_at=now() WHERE id=$1",
              [j.id],
            );
            await c.query(
              "UPDATE messages SET status='failed',error='WINDOW_EXPIRED' WHERE id=$1",
              [j.message_id],
            );
            return null;
          }
          if (message.content.template) {
            try {
              const definition = (
                await c.query(
                  "SELECT body,category,components FROM whatsapp_templates WHERE channel_id=$1 AND name=$2 AND language=$3 AND status='APPROVED' AND supported",
                  [
                    message.channel_id,
                    message.content.template.name,
                    message.content.template.language,
                  ],
                )
              ).rows[0];
              if (message.channel_type !== 'whatsapp' || !definition)
                throw new Error('Template unavailable');
              validateTemplateParameters(definition, message.content.template);
              if (definition.category === 'AUTHENTICATION') {
                message.content = {
                  ...message.content,
                  template: {
                    ...message.content.template,
                    buttonParams: [{ index: 0, type: 'url', value: message.content.template.bodyParams[0] }],
                  },
                };
              }
            } catch {
              await c.query(
                "UPDATE outbound_jobs SET status='failed',error='Approved template definition changed or parameters are invalid',updated_at=now() WHERE id=$1",
                [j.id],
              );
              await c.query(
                "UPDATE messages SET status='failed',error='TEMPLATE_DEFINITION_INVALID' WHERE id=$1",
                [j.message_id],
              );
              return null;
            }
          }
          const permit = await this.budget.take(job.tenant_id, message.channel_id, !!marketing || (previewTemplate && previewTemplate.category === 'MARKETING') === true);
          if (!permit.allowed) {
            if (permit.blocked)
              await c.query(
                "UPDATE outbound_jobs SET status='blocked',error=$2,updated_at=now() WHERE id=$1",
                [j.id, permit.reason],
              );
            else
              await c.query('UPDATE outbound_jobs SET available_at=$2,error=$3 WHERE id=$1', [
                j.id,
                permit.at,
                permit.reason,
              ]);
            return null;
          }
          await c.query(
            "UPDATE outbound_jobs SET status='sending',attempts=attempts+1,lease_until=now()+interval '90 seconds',updated_at=now() WHERE id=$1",
            [j.id],
          );
          return { ...message, jobId: j.id, attempts: j.attempts + 1 };
        });
        if (!row) continue;
        try {
          const creds = this.channels.credentials(row);
          const sent = await sendWithTyping(
            row.channel_type === 'whatsapp'
              ? this.whatsapp
              : row.channel_type === 'telegram'
                ? this.telegram
                : this.meta,
            creds,
            row.recipient,
            row.content,
            undefined,
            { lastInboundMessageId: row.last_inbound_message_id },
          );
          if (!sent.externalId) throw new Error('Provider did not return a message identifier');
          await this.db.withTenant(job.tenant_id, async (c) => {
            await c.query(
              "UPDATE messages SET status='sent',external_id=$2,error=NULL WHERE id=$1",
              [row.id, sent.externalId],
            );
            await c.query(
              "UPDATE outbound_jobs SET status='sent',lease_until=NULL,error=NULL,updated_at=now() WHERE id=$1",
              [row.jobId],
            );
          });
          this.events?.emit('message.status', {
            tenantId: job.tenant_id,
            conversationId: row.conversation_id,
            messageId: row.id,
            status: 'sent',
          });
        } catch (e) {
          const known = e instanceof ProviderError;
          const status =
            known && e.status === 429 && row.attempts < 5
              ? 'pending'
              : known && e.status < 500
                ? 'failed'
                : 'ambiguous';
          await this.db.withTenant(job.tenant_id, async (c) => {
            if (row.channel_type === 'whatsapp' && known && (e.providerCode === 190 || e.status === 401)) {
              // This result applies only to the token actually used for this send.
              // An in-flight failure must never invalidate a newly rotated token.
              await c.query(
                `UPDATE channels SET settings=jsonb_set(settings,'{metaAuthorization}',$2::jsonb)
                 WHERE id=$1 AND deleted_at IS NULL AND credentials_enc IS NOT DISTINCT FROM $3`,
                [row.channel_id, JSON.stringify({ status: 'invalid_token', reason: 'invalid',
                  checkedAt: new Date().toISOString(), expiresAt: null }), row.credentials_enc],
              );
            }
            await c.query(
              "UPDATE outbound_jobs SET status=$2,error=$3,lease_until=NULL,available_at=now()+interval '30 seconds',updated_at=now() WHERE id=$1",
              [row.jobId, status, (e as Error).message.slice(0, 300)],
            );
            if (status === 'failed')
              await c.query("UPDATE messages SET status='failed',error=$2 WHERE id=$1", [
                row.id,
                (e as Error).message.slice(0, 300),
              ]);
          });
          if (status === 'failed')
            this.events?.emit('message.status', {
              tenantId: job.tenant_id,
              conversationId: row.conversation_id,
              messageId: row.id,
              status: 'failed',
              error: (e as Error).message.slice(0, 300),
            });
        }
      }
    } catch (e) {
      this.log.error((e as Error).message);
    } finally {
      this.running = false;
    }
  }
  async retry(tenantId: string, id: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const r = await c.query(
        "UPDATE outbound_jobs j SET status='pending',attempts=0,error=NULL,lease_until=NULL,available_at=now(),updated_at=now() WHERE j.id=$1 AND j.status IN ('failed','blocked') AND EXISTS (SELECT 1 FROM messages m WHERE m.id=j.message_id AND m.external_id IS NULL AND m.status IN ('queued','failed')) RETURNING j.message_id",
        [id],
      );
      if (!r.rowCount)
        throw new BadRequestException(
          'Only confirmed failed or blocked deliveries can be retried. Ambiguous deliveries require reconciliation.',
        );
      await c.query("UPDATE messages SET status='queued',error=NULL WHERE id=$1",[r.rows[0].message_id]);
      return { queued: true };
    });
  }
}
