import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from '../config/env';
import { DatabaseService } from '../database/database.service';
import { ChannelRow, ChannelsService } from './channels.service';
import { canManageWhatsAppTemplates, syncWhatsAppTemplates } from './whatsapp-template-sync';

type ClaimedChannel = ChannelRow & { template_sync_cursor: string | null };

@Injectable()
export class WhatsAppTemplateSyncWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  private readonly log = new Logger(WhatsAppTemplateSyncWorker.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly channels: ChannelsService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    const scope = process.env.BOAT_PREVIEW_ONLY === 'true'
      ? env.WHATSAPP_PREVIEW_TEMPLATE_CHANNEL_ID
      : undefined;
    if (!scope && (process.env.BOAT_PREVIEW_ONLY === 'true' || env.EXTERNAL_DELIVERY_ENABLED !== 'true')) return;
    this.running = true;
    try {
      const due = await this.db.query<{ id: string; tenant_id: string }>(
        'SELECT * FROM whatsapp_template_sync_due($1, $2)', [scope ?? null, 5],
      );
      for (const { id, tenant_id } of due.rows) {
        if (canManageWhatsAppTemplates(id)) await this.refresh(tenant_id, id);
      }
    } catch {
      this.log.warn('WhatsApp template synchronization worker could not check pending channels');
    } finally {
      this.running = false;
    }
  }

  private async refresh(tenantId: string, id: string) {
    const lease = randomUUID();
    const channel = await this.db.withTenant(tenantId, async (client) => (
      await client.query<ClaimedChannel>(
        `UPDATE channels SET template_sync_due_at=now()+interval '5 minutes', template_sync_lease=$2
         WHERE id=$1 AND tenant_id=$3 AND template_sync_due_at<=now()
           AND type='whatsapp' AND status='active' AND credentials_enc IS NOT NULL
         RETURNING id, tenant_id, type, name, status, settings, credentials_enc, template_sync_cursor`,
        [id, lease, tenantId],
      )
    ).rows[0]);
    if (!channel) return;

    let cursor: string | null = null;
    let delayMinutes = 360;
    let completed = false;
    let failed = false;
    let wabaId: string | undefined;
    try {
      const credentials = this.channels.credentials(channel);
      wabaId = credentials.wabaId;
      if (credentials.wabaId && credentials.accessToken) {
        const result = await syncWhatsAppTemplates(
          this.db, tenantId, id, credentials, channel.template_sync_cursor ?? undefined, 1,
          { channel, lease },
        );
        cursor = result.nextCursor;
        if (cursor) delayMinutes = 1;
        else completed = true;
      }
    } catch {
      delayMinutes = 30;
      failed = true;
      this.log.warn('A WhatsApp template synchronization page failed and will retry');
    }

    await this.db.withTenant(tenantId, (client) => client.query(
      `UPDATE channels SET template_sync_lease=NULL, template_sync_cursor=$3,
          waba_id=CASE WHEN waba_id IS NULL AND credentials_enc IS NOT DISTINCT FROM $9
                           AND deleted_at IS NULL AND $8 ~ '^[0-9]{1,32}$'
                       THEN $8 ELSE waba_id END,
          template_sync_due_at=now()+$4::int*interval '1 minute',
          template_sync_completed_at=CASE WHEN $6 THEN now() ELSE template_sync_completed_at END,
          template_sync_failed_at=CASE WHEN $7 THEN now() WHEN $6 THEN NULL ELSE template_sync_failed_at END
        WHERE id=$1 AND tenant_id=$5 AND template_sync_lease=$2`,
      [id, lease, cursor, delayMinutes, tenantId, completed, failed, wabaId ?? null, channel.credentials_enc],
    ));
  }
}
