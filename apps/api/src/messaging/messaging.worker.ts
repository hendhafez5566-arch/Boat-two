import { env } from '../config/env';
import { WhatsAppTemplatesService } from './whatsapp-templates.service';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { ChannelsService } from './channels.service';
import { MessagingService } from './messaging.service';
import { InboundEvent } from './webhook-parsers';

@Injectable()
export class MessagingWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MessagingWorker.name);
  private timer?: NodeJS.Timeout;
  private nextMaintenanceAt = 0;
  private stopping = false;
  private running?: Promise<void>;

  constructor(private readonly db: DatabaseService, private readonly channels: ChannelsService,
    private readonly messaging: MessagingService, private readonly templates: WhatsAppTemplatesService) {}

  async accept(provider: 'meta' | 'whatsapp', events: InboundEvent[]) {
    await this.db.transaction(async (client) => {
      for (const event of events) {
        const key = createHash('sha256').update(JSON.stringify([
          provider, event.channelType, event.externalChannelId, event.kind, event.externalMessageId,
          event.kind === 'status' ? event.status : null,
        ])).digest('hex');
        await client.query('SELECT public.messaging_accept_webhook($1, $2, $3)', [provider, event, event.kind === 'template_status' ? randomUUID() : key]);
      }
    });
  }

  onModuleInit() {
    if (env.RESTORE_REHEARSAL === '1') return;
    this.timer = setInterval(() => {
      this.running ??= this.drain().catch((error: unknown) => {
        this.logger.error(error instanceof Error ? error.message : 'Messaging worker failed');
      }).finally(() => { this.running = undefined; });
    }, 1000);
    this.timer.unref();
  }

  onModuleDestroy() {
    return this.stop();
  }

  async stop() {
    this.stopping = true;
    clearInterval(this.timer);
    await this.running;
  }

  async drain() {
    if (Date.now() >= this.nextMaintenanceAt) {
      try {
        await this.db.query('SELECT public.messaging_maintain_webhooks()');
        this.nextMaintenanceAt = Date.now() + 60 * 60 * 1000;
      } catch (error) {
        this.nextMaintenanceAt = Date.now() + 60_000;
        this.logger.warn(error instanceof Error ? error.message : 'Webhook retention failed');
      }
    }
    await this.db.query('SELECT public.messaging_reap_webhook_leases()');
    const { rows } = await this.db.query<{ id: string; event: InboundEvent & { acceptedTenantId?: string | null }; attempts: number }>(
      'SELECT * FROM public.messaging_claim_webhooks()',
    );
    for (const { id, event, attempts } of rows) {
      if (this.stopping) return;
      try {
        if (event.kind === 'template_status') {
          await this.templates.hook(event.externalChannelId, event.externalMessageId, event.name, event.language);
          await this.db.query('SELECT public.messaging_finish_webhook($1, $2, NULL, NULL)', [id, attempts]);
          continue;
        }
        const channel = await this.channels.lookup(event.channelType, event.externalChannelId);
        if (channel?.status === 'active' && (!event.acceptedTenantId || event.acceptedTenantId === channel.tenant_id)) {
          if (event.kind === 'message') {
            await this.messaging.receive(channel, {
              contactExternalId: event.contactExternalId, contactName: event.contactName,
              externalMessageId: event.externalMessageId, content: event.content,
            });
          } else {
            await this.messaging.updateStatus(channel, event.externalMessageId, event.status, event.error, event.deliveryKey);
          }
        } else {
          this.logger.warn(`No active channel for ${event.channelType}:${event.externalChannelId}`);
        }
        await this.db.query('SELECT public.messaging_finish_webhook($1, $2, NULL, NULL)', [id, attempts]);
      } catch (error: unknown) {
        this.logger.warn(`Webhook job ${id}: ${error instanceof Error ? error.message : 'processing failed'}`);
        await this.db.query('SELECT public.messaging_finish_webhook($1, $2, $3, $4)',
          [id, attempts, Math.min(300, 2 ** Math.min(attempts, 9)), error instanceof Error ? error.message.slice(0, 500) : 'Processing failed']);
      }
    }
    if (this.stopping) return;
    const outbound = await this.db.query<{ tenant_id: string; id: string }>('SELECT * FROM public.messaging_outbound_jobs(20)');
    for (const job of outbound.rows) {
      if (this.stopping) return;
      try {
        await this.messaging.dispatchOutbound(job.tenant_id, job.id);
      } catch (error) {
        this.logger.error(`Outbound job ${job.id}: ${error instanceof Error ? error.message : 'Dispatch failed'}`);
      }
    }
  }
}
