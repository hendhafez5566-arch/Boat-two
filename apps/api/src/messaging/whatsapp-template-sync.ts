import { BadRequestException } from '@nestjs/common';
import { env } from '../config/env';
import { DatabaseService } from '../database/database.service';
import { toTemplateStatus } from './template-status';
import { GRAPH } from './adapters/adapter';
import { supportedTemplate, TemplateComponent } from './template-contract';

export function canManageWhatsAppTemplates(channelId: string) {
  return (
    env.EXTERNAL_DELIVERY_ENABLED === 'true' ||
    (process.env.BOAT_PREVIEW_ONLY === 'true' &&
      env.WHATSAPP_PREVIEW_TEMPLATE_CHANNEL_ID === channelId)
  );
}

export async function syncWhatsAppTemplates(
  db: DatabaseService,
  tenantId: string,
  id: string,
  creds: Record<string, string>,
  initialCursor?: string,
  maxPages = 20,
  claim?: { channel: { credentials_enc: string | null }; lease: string },
) {
  const { result } = await syncTemplates(db, tenantId, id, creds, initialCursor, maxPages, claim);
  return result;
}

export async function syncWhatsAppTemplate(
  db: DatabaseService,
  tenantId: string,
  id: string,
  creds: Record<string, string>,
  name: string,
  language: string,
) {
  const result = await syncTemplates(db, tenantId, id, creds, undefined, 1, undefined, { name, language });
  return result.matched;
}

async function syncTemplates(
  db: DatabaseService,
  tenantId: string,
  id: string,
  creds: Record<string, string>,
  initialCursor: string | undefined,
  maxPages: number,
  claim?: { channel: { credentials_enc: string | null }; lease: string },
  match?: { name: string; language: string },
) {
  const endpoint = `${GRAPH}/${encodeURIComponent(creds.wabaId)}/message_templates`;
  const fields = 'id,name,language,category,status,components,rejected_reason,quality_score';
  let nextCursor = initialCursor;
  const visited = new Set<string>();
  let hasNext = true;
  let count = 0;
  let matched = false;
  let skippedDrafts = 0;
  let unchanged = 0;
  for (let page = 0; page < maxPages && hasNext; page++) {
    const query = new URLSearchParams({ limit: '100', fields });
    if (match) query.set('name', match.name);
    if (nextCursor) {
      query.set('after', nextCursor);
      visited.add(nextCursor);
    }
    const response = await fetch(`${endpoint}?${query}`, {
      headers: { Authorization: `Bearer ${creds.accessToken}` },
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    });
    const data = (await response.json()) as {
      data?: {
        id: string;
        name: string;
        language: string;
        category: string;
        status: string;
        components: TemplateComponent[];
        rejected_reason?: unknown;
        quality_score?: { score?: unknown };
      }[];
      error?: { message: string };
      paging?: { next?: string; cursors?: { after?: string } };
    };
    if (!response.ok)
      throw new BadRequestException(data.error?.message || 'Template sync failed');
    if (!Array.isArray(data.data))
      throw new BadRequestException('Meta returned an invalid template page');
    nextCursor = data.paging?.next ? data.paging.cursors?.after : undefined;
    if (data.paging?.next && (!nextCursor || typeof nextCursor !== 'string' || nextCursor.length > 4096))
      throw new BadRequestException('Meta returned an invalid template cursor');
    if (nextCursor && visited.has(nextCursor)) {
      throw new BadRequestException('Meta returned a repeated template cursor');
    }
    const templates = match
      ? data.data.filter((template) => template.name === match.name && template.language === match.language).slice(0, 1)
      : data.data;
    matched ||= templates.length > 0;
    await db.withTenant(tenantId, async (c) => {
      if (claim) {
        const current = await c.query(
          `SELECT id FROM channels WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL AND status='active'
            AND credentials_enc=$3 AND template_sync_lease=$4 FOR NO KEY UPDATE`,
          [id, tenantId, claim.channel.credentials_enc, claim.lease],
        );
        if (!current.rowCount) throw new Error('WhatsApp channel changed during synchronization');
      }
      for (const template of templates) {
        const body = template.components.find((component) => component.type === 'BODY') as
          (TemplateComponent & { example?: { body_text?: unknown } }) | undefined;
        const values = body?.example?.body_text;
        const examples =
          Array.isArray(values) && Array.isArray(values[0])
            ? values[0].filter((value): value is string => typeof value === 'string').slice(0, 20)
            : [];
        const mapped = toTemplateStatus(template.status);
        const status = mapped.status === 'DRAFT' || mapped.status === 'SUBMITTING' ||
          mapped.status === 'SUBMISSION_UNKNOWN' || mapped.status === 'ARCHIVED'
          ? 'UNKNOWN' : mapped.status;
        const reason = typeof template.rejected_reason === 'string' ? template.rejected_reason : null;
        const decided = status === 'APPROVED' || status === 'REJECTED' ||
          status === 'PAUSED' || status === 'DISABLED';
        const score = template.quality_score?.score;
        const quality = score === 'GREEN' || score === 'YELLOW' || score === 'RED' || score === 'UNKNOWN'
          ? score
          : null;
          const result = await c.query(
            `INSERT INTO whatsapp_templates(tenant_id,channel_id,name,language,category,body,status,provider_id,supported,components,examples,error,quality_score,
                  provider_status,rejection_reason,last_synced_at,decided_at)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now(),
                    CASE WHEN $16 THEN now() END)
             ON CONFLICT(channel_id,name,language) DO UPDATE
                SET status=$7,provider_id=$8,body=$6,supported=$9,components=$10,category=$5,examples=$11,error=$12,quality_score=$13,
                    provider_status=$14,rejection_reason=$15,last_synced_at=now(),
                    decided_at=CASE WHEN $16 AND whatsapp_templates.status IS DISTINCT FROM $7
                                    THEN now() ELSE whatsapp_templates.decided_at END,
                    revision=whatsapp_templates.revision+1,updated_at=now()
              WHERE whatsapp_templates.status NOT IN ('DRAFT','ARCHIVED')
                AND (whatsapp_templates.status, whatsapp_templates.provider_id, whatsapp_templates.body,
                     whatsapp_templates.supported, whatsapp_templates.components::jsonb, whatsapp_templates.category,
                     whatsapp_templates.examples::jsonb, whatsapp_templates.error, whatsapp_templates.quality_score,
                     whatsapp_templates.provider_status, whatsapp_templates.rejection_reason,
                     whatsapp_templates.last_synced_at IS NOT NULL, whatsapp_templates.decided_at)
                    IS DISTINCT FROM ($7,$8,$6,$9,$10::jsonb,$5,$11::jsonb,$12,$13,$14,$15,true,
                      CASE WHEN $16 AND whatsapp_templates.status IS DISTINCT FROM $7
                           THEN now() ELSE whatsapp_templates.decided_at END)`,
            [
              tenantId,
              id,
              template.name,
              template.language,
              template.category,
              body?.text || '',
              status,
              template.id,
              supportedTemplate(template.category, template.components),
              JSON.stringify(template.components),
              JSON.stringify(examples),
              status === 'REJECTED' ? reason : null,
              quality,
              template.status,
              reason,
              decided,
            ],
          );
          if (result.rowCount) {
            count++;
            continue;
          }
          const existing = await c.query<{ status: string }>(
            'SELECT status FROM whatsapp_templates WHERE channel_id=$1 AND name=$2 AND language=$3',
            [id, template.name, template.language],
          );
          const existingStatus = existing.rows[0]?.status;
          if (existingStatus === 'DRAFT' || existingStatus === 'ARCHIVED') skippedDrafts++;
          else unchanged++;
      }
    });
    hasNext = !!nextCursor;
  }
  return { matched, result: { synced: count, skippedDrafts, unchanged, moreAvailable: hasNext, nextCursor: nextCursor ?? null } };
}
