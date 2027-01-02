import { validateCampaignContent } from './campaign-content';
import { DeliveryBudget } from '../messaging/delivery-budget';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { EventsService } from '../events/events.service';
import { MessagingService } from '../messaging/messaging.service';
import { MessageContent } from '../messaging/message-content';
import { PlansService } from '../plans/plans.service';
import { contactWhere, Filters } from './schemas';
@Injectable()
export class CampaignsService {
  constructor(
    private db: DatabaseService,
    private events: EventsService,
    private messaging: MessagingService,
    private plans: PlansService,
    private budget: DeliveryBudget,
  ) {}
  async audience(tenant: string, channelId: string, filters: Filters,frequencyHours=24) {
    const w = contactWhere(filters);
    return this.db.withTenant(tenant, async (c) => {
      const channel = (await c.query('SELECT ch.type,p.marketing_enabled FROM channels ch LEFT JOIN channel_delivery_policy p ON p.channel_id=ch.id WHERE ch.id=$1 AND ch.deleted_at IS NULL', [channelId])).rows[0];
      if (!channel) throw new NotFoundException('Channel not found');
      const counts = (await c.query(
        `WITH classified AS (
          SELECT CASE
            WHEN archived_at IS NOT NULL THEN 'archived'
            WHEN EXISTS(SELECT 1 FROM contact_channels cc WHERE cc.contact_id=contacts.id AND cc.channel_id=$${w.params.length+1} AND cc.blocked_at IS NOT NULL) THEN 'blocked'
            WHEN NOT EXISTS(SELECT 1 FROM contact_channels cc WHERE cc.contact_id=contacts.id AND cc.channel_id=$${w.params.length+1}) THEN 'not_linked'
            WHEN EXISTS(SELECT 1 FROM contact_consents s WHERE s.contact_id=contacts.id AND s.channel_id=$${w.params.length+1} AND s.status='opted_in') THEN CASE WHEN NOT EXISTS(SELECT 1 FROM conversations cv WHERE cv.contact_id=contacts.id AND cv.channel_id=$${w.params.length+1} AND cv.status<>'closed') THEN 'no_conversation' WHEN EXISTS(SELECT 1 FROM campaign_recipients cr JOIN campaigns cp ON cp.id=cr.campaign_id WHERE cr.canonical_contact_id=contacts.id AND cp.channel_id=$${w.params.length+1} AND cr.status='queued' AND cr.updated_at>now()-make_interval(hours=>$${w.params.length+2})) THEN 'frequency_cap' ELSE 'eligible' END
            WHEN EXISTS(SELECT 1 FROM contact_consents s WHERE s.contact_id=contacts.id AND s.channel_id=$${w.params.length+1} AND s.status='opted_out') THEN 'opted_out'
            ELSE 'no_consent' END AS reason FROM contacts WHERE ${w.sql}
        ) SELECT count(*)::int AS matched,count(*) FILTER(WHERE reason IN ('eligible','no_conversation','frequency_cap'))::int AS eligible,
          count(*) FILTER(WHERE reason='eligible')::int AS ready_now,
          count(*) FILTER(WHERE reason='no_conversation')::int AS no_conversation,
          count(*) FILTER(WHERE reason='frequency_cap')::int AS frequency_cap,
          count(*) FILTER(WHERE reason='archived')::int AS archived,
          count(*) FILTER(WHERE reason='blocked')::int AS blocked,
          count(*) FILTER(WHERE reason='not_linked')::int AS not_linked,
          count(*) FILTER(WHERE reason='opted_out')::int AS opted_out,
          count(*) FILTER(WHERE reason='no_consent')::int AS no_consent FROM classified`,
        [...w.params, channelId,frequencyHours],
      )).rows[0];
      return {matched:counts.matched,eligible:counts.eligible,excluded:counts.matched-counts.eligible,
        readyNow:counts.ready_now,temporaryReasons:['no_conversation','frequency_cap'].map(code=>({code,count:counts[code]})),
        reasons:['not_linked','opted_out','no_consent','archived','blocked'].map(code=>({code,count:counts[code]})),
        channelPolicyEnabled:channel.marketing_enabled === true,
      };
    });
  }
  async schedule(tenant: string, id: string, at: string, expectedRevision: number) {
    return this.db.withTenant(tenant, async (c) => {
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const existing = (await c.query('SELECT * FROM campaigns WHERE id=$1 FOR UPDATE', [id]))
        .rows[0];
      if (!existing || !['draft', 'scheduled'].includes(existing.status))
        throw new BadRequestException('Only drafts or scheduled campaigns can be scheduled');
      if(existing.revision!==expectedRevision)throw new ConflictException('Campaign changed; refresh and review its audience again');
      if (
        !(
          await c.query(
            'SELECT 1 FROM channel_delivery_policy WHERE channel_id=$1 AND marketing_enabled',
            [existing.channel_id],
          )
        ).rowCount
      )
        throw new BadRequestException('Enable the channel campaign policy before scheduling');
      await validateCampaignContent(c, existing.channel_id, existing.content);
      const when = new Date(at).getTime();
      if (when < Date.now() - 60000 || when > Date.now() + 366 * 86400000)
        throw new BadRequestException('Choose a schedule within the next year');
      if (existing.status === 'draft')
        await this.plans.assertWithinLimit(
          c,
          'campaigns_per_month',
          (
            await c.query(
              "SELECT count(*)::int AS n FROM campaigns WHERE status<>'draft' AND scheduled_at>=date_trunc('month',now())",
            )
          ).rows[0].n,
        );
      const p = await this.plans.getTenantPlan(c);
      if (!p.features.broadcasts)
        throw new BadRequestException('This plan does not include campaigns');
      const row = (
        await c.query(
          "UPDATE campaigns SET status='scheduled',scheduled_at=$2,revision=revision+1,updated_at=now() WHERE id=$1 AND status IN ('draft','scheduled') RETURNING *",
          [id, at],
        )
      ).rows[0];
      if (!row) throw new BadRequestException('Only draft campaigns can be scheduled');
      const audience = await this.audience(tenant, row.channel_id, row.filters,row.frequency_hours);
      if (!audience.eligible)
        throw new BadRequestException('No opted-in contacts linked to this channel');
      await this.events.publish(
        tenant,
        'campaign.run',
        id,
        { campaignId: id, revision: row.revision },
        `campaign:${id}:${row.revision}`,
        at,
      );
      return { scheduled: true, audience };
    });
  }
  @OnEvent('campaign.run', { suppressErrors: false }) async start(e: {
    tenantId: string;
    campaignId: string;
    revision?: number;
  }) {
    await this.db.withTenant(e.tenantId, async (c) => {
      const row = (
        await c.query(
          "UPDATE campaigns SET status='running' WHERE id=$1 AND status='scheduled' AND ($2::int IS NULL AND revision<=1 OR revision=$2) AND scheduled_at<=now() RETURNING *",
          [e.campaignId, e.revision ?? null],
        )
      ).rows[0];
      if (!row) return;
      const w = contactWhere(row.filters);
      await c.query(
        `INSERT INTO campaign_recipients(tenant_id,campaign_id,contact_id) SELECT $${w.params.length+1},$${w.params.length+2},id FROM contacts WHERE ${w.sql} AND EXISTS(SELECT 1 FROM contact_consents s JOIN contact_channels cc ON cc.contact_id=s.contact_id AND cc.channel_id=s.channel_id WHERE s.contact_id=contacts.id AND s.channel_id=$${w.params.length+3} AND s.status='opted_in') ON CONFLICT(campaign_id,contact_id) DO NOTHING`,
        [...w.params, e.tenantId, row.id, row.channel_id],
      );
      await c.query(
        `INSERT INTO domain_events(tenant_id,type,aggregate_id,dedupe_key,payload) SELECT tenant_id,'campaign.recipient',contact_id::text,'recipient:'||id::text,jsonb_build_object('recipientId',id) FROM campaign_recipients WHERE campaign_id=$1 ON CONFLICT(tenant_id,dedupe_key) DO NOTHING`,
        [row.id],
      );
      if (
        !(await c.query('SELECT 1 FROM campaign_recipients WHERE campaign_id=$1', [row.id]))
          .rowCount
      )
        await c.query("UPDATE campaigns SET status='completed' WHERE id=$1", [row.id]);
    });
  }
  @OnEvent('campaign.recipient', { suppressErrors: false }) async recipient(e: {
    tenantId: string;
    recipientId: string;
  }) {
    await this.db.withTenant(e.tenantId, async (c) => {
      // Same lock order as schedule, cancel and sendOutbound. No new recipient can enqueue after cancel commits.
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const r = (
        await c.query(
          'SELECT r.*,p.channel_id,p.content,p.frequency_hours,p.status AS campaign_status FROM campaign_recipients r JOIN campaigns p ON p.id=r.campaign_id WHERE r.id=$1 FOR UPDATE OF r',
          [e.recipientId],
        )
      ).rows[0];
      if (!r || r.status !== 'pending') return;
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,1))', [
        r.canonical_contact_id,
      ]);
      const contact = (
        await c.query('SELECT archived_at,merged_into_id FROM contacts WHERE id=$1', [
          r.canonical_contact_id,
        ])
      ).rows[0];
      const channelPolicy = (
        await c.query(
          'SELECT p.*,ch.type FROM channel_delivery_policy p JOIN channels ch ON ch.id=p.channel_id WHERE p.channel_id=$1 AND ch.deleted_at IS NULL',
          [r.channel_id],
        )
      ).rows[0];
      let reason =
        !contact || contact.archived_at || contact.merged_into_id
          ? 'Contact archived or merged'
          : '';
      if (
        (
          await c.query(
            "SELECT 1 FROM campaign_recipients WHERE campaign_id=$1 AND canonical_contact_id=$2 AND id<>$3 AND status='queued' LIMIT 1",
            [r.campaign_id, r.canonical_contact_id, r.id],
          )
        ).rowCount
      )
        reason = 'Duplicate canonical recipient';
      if(!(await c.query('SELECT 1 FROM contact_channels WHERE contact_id=$1 AND channel_id=$2 AND blocked_at IS NULL',[r.canonical_contact_id,r.channel_id])).rowCount)reason='Contact identity blocked or unavailable';
      if (!channelPolicy?.marketing_enabled) reason = 'Channel marketing policy disabled';
      const plan = await this.plans.getTenantPlan(c);
      if (!plan.features.broadcasts) reason = 'Campaign entitlement no longer available';
      if (r.campaign_status !== 'running') reason = 'Campaign is not running';
      if (
        !(
          await c.query(
            "SELECT 1 FROM contact_consents WHERE contact_id=$1 AND channel_id=$2 AND status='opted_in'",
            [r.canonical_contact_id, r.channel_id],
          )
        ).rowCount
      )
        reason = 'Consent withdrawn';
      if (
        (
          await c.query(
            "SELECT 1 FROM campaign_recipients other JOIN campaigns p ON p.id=other.campaign_id WHERE other.canonical_contact_id=$1 AND p.channel_id=$2 AND other.id<>$3 AND other.status='queued' AND other.updated_at>now()-make_interval(hours=>$4)",
            [r.canonical_contact_id, r.channel_id, r.id, r.frequency_hours],
          )
        ).rowCount
      )
        reason = 'Frequency cap';
      let messageId: string | null = null;
      let status = 'skipped';
      if (!reason && channelPolicy.type === 'web') {
        const permit = await this.budget.take(e.tenantId, r.channel_id, true);
        if (permit.blocked) reason = permit.reason ?? 'Shared account blocked';
        else if (!permit.allowed) {
          await this.events.publish(
            e.tenantId,
            'campaign.recipient',
            r.canonical_contact_id,
            { recipientId: r.id },
            randomUUID(),
            permit.at,
          );
          return;
        }
      }
      if (!reason) {
        const conv = (
          await c.query(
            "SELECT id FROM conversations WHERE contact_id=$1 AND channel_id=$2 AND status<>'closed' ORDER BY created_at DESC LIMIT 1",
            [r.canonical_contact_id, r.channel_id],
          )
        ).rows[0];
        if (!conv) reason = 'No active channel conversation';
        else
          try {
            const sent = await this.messaging.sendOutbound({
              tenantId: e.tenantId,
              conversationId: conv.id,
              content: r.content as MessageContent,
              senderType: 'system',
            });
            messageId = sent.id;
            status = 'queued';
          } catch (error) {
            status = 'failed';
            reason = (error as Error).message;
          }
      }
      await c.query(
        'UPDATE campaign_recipients SET status=$2,message_id=$3,error=$4,updated_at=now() WHERE id=$1',
        [r.id, status, messageId, reason || null],
      );
      await c.query(
        "UPDATE campaigns SET status='completed' WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM campaign_recipients WHERE campaign_id=$1 AND status='pending') AND status='running'",
        [r.campaign_id],
      );
    });
  }
  async retry(tenant: string, campaign: string, recipient: string) {
    return this.db.withTenant(tenant, async (c) => {
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const row = (
        await c.query(
          "UPDATE campaign_recipients SET status='pending',error=NULL WHERE id=$1 AND campaign_id=$2 AND status='failed' AND message_id IS NULL AND EXISTS(SELECT 1 FROM campaigns p WHERE p.id=$2 AND p.status IN ('running','completed')) RETURNING contact_id",
          [recipient, campaign],
        )
      ).rows[0];
      if (!row) throw new BadRequestException('Recipient is not retryable');
      await c.query("UPDATE campaigns SET status='running' WHERE id=$1 AND status='completed'", [
        campaign,
      ]);
      await this.events.publish(
        tenant,
        'campaign.recipient',
        row.contact_id,
        { recipientId: recipient },
        randomUUID(),
      );
      return { queued: true };
    });
  }
}
