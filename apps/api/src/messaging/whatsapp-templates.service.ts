import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { DatabaseService } from '../database/database.service';
import { recordAudit } from '../workspace/audit.service';
import { GRAPH, graphPost } from './adapters/adapter';
import { ChannelsService } from './channels.service';
import { templateContent } from './message-content';

const status = z.enum(['draft', 'pending', 'approved', 'rejected', 'paused', 'disabled']);
export const templateFilter = z.object({ channelId: z.string().uuid().optional(), status: status.optional() });
export const draftSchema = z.object({
  channelId: z.string().uuid(), name: z.string().regex(/^[a-z0-9_]{1,512}$/),
  language: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
  category: z.enum(['UTILITY', 'MARKETING']), body: z.string().trim().min(1).max(1024),
  examples: z.record(z.string().trim().min(1).max(1024)).default({}),
});
type Draft = z.infer<typeof draftSchema>;
type Status = z.infer<typeof status>;
type Template = { id: string; tenant_id: string; channel_id: string; name: string; language: string;
  category: string; components: { type: string; text?: string }[]; variable_examples: Record<string, string>;
  status: Status; meta_template_id: string | null };
type Channel = { id: string; credentials_enc: string | null; waba: string | null };
const providerRow = z.object({
  id: z.string(), name: z.string(), language: z.string(), status: z.string(), category: z.string().optional(),
  rejected_reason: z.string().nullish(), components: z.array(z.object({ type: z.string() }).passthrough()).optional(),
});

export function bodyVariables(body: string) {
  return [...new Set(Array.from(body.matchAll(/{{([a-z_][a-z_0-9]*|[1-9][0-9]*)}}/g), (match) => match[1]))];
}

export async function assertApprovedTemplate(client: PoolClient, channelId: string, template: z.infer<typeof templateContent>) {
  const { rows: [row] } = await client.query<Pick<Template, 'components'>>(
    "SELECT components FROM whatsapp_templates WHERE channel_id = $1 AND name = $2 AND language = $3 AND status = 'approved'",
    [channelId, template.name, template.language],
  );
  if (!row || row.components.some((component) => component.type.toUpperCase() !== 'BODY')) {
    throw new BadRequestException({ code: 'TEMPLATE_NOT_APPROVED', message: 'An approved text template is required for this channel' });
  }
  const variables = bodyVariables(row.components[0]?.text ?? '');
  const parameters = template.parameters ?? template.components?.[0]?.parameters ?? [];
  const names = parameters.map((item) => item.parameter_name);
  if (parameters.length !== variables.length || (variables.some((key) => !/^\d+$/.test(key))
    ? new Set(names).size !== variables.length || variables.some((key) => !names.includes(key))
    : names.some(Boolean))) {
    throw new BadRequestException({ code: 'TEMPLATE_PARAMETERS', message: 'Supply all template parameters in the required format' });
  }
}

async function event(client: PoolClient, template: Template, actor: string | null, next: Status, reason: string | null, action: string) {
  await client.query(`
    INSERT INTO whatsapp_template_events (tenant_id, template_id, actor_user_id, actor_label, from_status, to_status, reason)
    VALUES ($1,$2,$3,COALESCE((SELECT concat_ws(' · ', full_name, email) FROM users WHERE id = $3),'System'),$4,$5,$6)
  `, [template.tenant_id, template.id, actor, template.status, next, reason]);
  await recordAudit(client, actor, 'whatsapp_template.' + action, 'whatsapp_template', template.id, { status: next });
}

@Injectable()
export class WhatsAppTemplatesService {
  constructor(private readonly db: DatabaseService, private readonly channels: ChannelsService) {}

  list(tenant: string, filter: z.infer<typeof templateFilter>) {
    return this.db.withTenant(tenant, async (client) => {
      const rows = await client.query(`
        SELECT t.*, c.name AS channel_name FROM whatsapp_templates t JOIN channels c ON c.id = t.channel_id
        WHERE c.deleted_at IS NULL AND ($1::uuid IS NULL OR channel_id = $1) AND ($2::text IS NULL OR t.status = $2)
        ORDER BY t.updated_at DESC
      `, [filter.channelId ?? null, filter.status ?? null]);
      return rows.rows;
    });
  }

  private async channel(client: PoolClient, id: string): Promise<Channel> {
    const { rows: [channel] } = await client.query<Channel>(
      "SELECT id, credentials_enc, settings->>'wabaId' AS waba FROM channels WHERE id = $1 AND type = 'whatsapp' AND deleted_at IS NULL", [id]);
    if (!channel) throw new NotFoundException('WhatsApp channel not found');
    if (!channel.waba) throw new BadRequestException('Configure a verified WhatsApp Business Account ID for this channel');
    return channel;
  }

  async create(tenant: string, actor: string, value: Draft) {
    const variables = bodyVariables(value.body);
    const named = variables.some((key) => !/^\d+$/.test(key));
    if (named ? variables.some((key) => /^\d+$/.test(key)) : variables.some((key, i) => Number(key) !== i + 1)) {
      throw new BadRequestException('Use named variables or consecutively numbered variables starting with 1');
    }
    if (value.body.replace(/{{([a-z_][a-z_0-9]*|[1-9][0-9]*)}}/g, '').includes('{{')
        || variables.some((key) => !value.examples[key])) {
      throw new BadRequestException('Provide an example for every valid placeholder');
    }
    const example = named
      ? { body_text_named_params: variables.map((key) => ({ param_name: key, example: value.examples[key] })) }
      : { body_text: [variables.map((key) => value.examples[key])] };
    const draft = await this.db.withTenant(tenant, async (client) => {
      await this.channel(client, value.channelId);
      const { rows: [row] } = await client.query<Template>(`
        INSERT INTO whatsapp_templates(tenant_id, channel_id, name, language, category, components, variable_examples, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING *
      `, [tenant, value.channelId, value.name, value.language, value.category,
        JSON.stringify([{ type: 'BODY', text: value.body, ...(variables.length ? { example } : {}) }]), value.examples, actor]);
      if (!row) throw new ConflictException('A template already exists with this name and language');
      await event(client, row, actor, 'draft', null, 'created');
      return row;
    });
    return this.submit(tenant, actor, draft.id);
  }

  private async lock(client: PoolClient, id: string) {
    const { rows: [template] } = await client.query<Template>('SELECT * FROM whatsapp_templates WHERE id = $1 FOR UPDATE', [id]);
    if (!template) throw new NotFoundException('Template not found');
    return template;
  }

  async submit(tenant: string, actor: string, id: string) {
    return this.db.withTenant(tenant, async (client) => {
      const row = await this.lock(client, id);
      if (row.status !== 'draft' && row.status !== 'rejected') throw new ConflictException('Only drafts and rejected templates can be submitted');
      const channel = await this.channel(client, row.channel_id);
      const token = this.channels.credentials(channel).accessToken;
      let metaId: string;
      try {
        const named = bodyVariables(row.components[0]?.text ?? '').some((key) => !/^\d+$/.test(key));
        const result = await graphPost(row.meta_template_id ? GRAPH + '/' + row.meta_template_id
          : GRAPH + '/' + channel.waba + '/message_templates', token, {
          ...(row.meta_template_id ? {} : { name: row.name, language: row.language }),
          category: row.category, components: row.components, ...(named ? { parameter_format: 'NAMED' } : {}),
        });
        metaId = z.string().parse(row.meta_template_id ?? result.id);
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'Template submission failed';
        const result = await client.query("UPDATE whatsapp_templates SET status = 'draft', rejected_reason = $2, updated_at = now() WHERE id = $1 RETURNING *", [id, reason]);
        await event(client, row, actor, 'draft', reason, 'submission_failed');
        return result.rows[0];
      }
      const updated = await client.query(`
        UPDATE whatsapp_templates SET status = 'pending', meta_template_id = $2, rejected_reason = NULL,
          submitted_at = now(), decided_at = NULL, updated_at = now() WHERE id = $1 RETURNING *
      `, [id, metaId]);
      await event(client, row, actor, 'pending', null, 'submitted');
      return updated.rows[0];
    });
  }

  async sync(tenant: string, actor: string | null, id: string) {
    return this.db.withTenant(tenant, async (client) => {
      const row = await this.lock(client, id);
      const channel = await this.channel(client, row.channel_id);
      const url = new URL(GRAPH + '/' + channel.waba + '/message_templates');
      url.search = new URLSearchParams({ name: row.name, fields: 'id,name,status,language,category,rejected_reason,components' }).toString();
      let match: z.infer<typeof providerRow> | undefined;
      do {
        const response = await fetch(url, { headers: { Authorization: 'Bearer ' + this.channels.credentials(channel).accessToken },
          signal: AbortSignal.timeout(10000), redirect: 'error' });
        if (!response.ok) throw new BadRequestException('Meta template lookup failed');
        const payload = z.object({ data: z.array(providerRow), paging: z.object({
          next: z.string().optional(), cursors: z.object({ after: z.string().optional() }).optional(),
        }).optional() }).parse(await response.json());
        match = payload.data.find((item) => item.name === row.name && item.language === row.language);
        const next = payload.paging?.cursors?.after;
        if (match || !payload.paging?.next || !next || next === url.searchParams.get('after')) break;
        url.searchParams.set('after', next);
      } while (!match);
      if (!match) throw new NotFoundException('Template not found at Meta');
      const known = status.safeParse(match.status.toLowerCase());
      const next = known.success ? known.data : 'disabled';
      const reason = match.rejected_reason ?? null;
      const result = await client.query(`
        UPDATE whatsapp_templates SET status=$2, meta_template_id=$3, rejected_reason=$4, last_synced_at=now(),
          decided_at=CASE WHEN status <> $2 AND $2 IN ('approved','rejected','paused','disabled') THEN now() ELSE decided_at END,
          components=COALESCE($5,components), category=COALESCE($6,category), updated_at=now() WHERE id=$1 RETURNING *
      `, [id, next, match.id, reason, match.components ? JSON.stringify(match.components) : null, match.category ?? null]);
      await event(client, row, actor, next, reason, 'synced');
      return result.rows[0];
    });
  }

  async hook(waba: string, templateId: string, name: string, language: string) {
    const channels = await this.db.query<{ id: string; tenant_id: string; status: string }>(
      'SELECT * FROM public.channel_lookup_waba($1)', [waba]);
    for (const channel of channels.rows) {
      if (channel.status !== 'active') continue;
      const templates = await this.db.withTenant(channel.tenant_id, (client) => client.query<{ id: string }>(
        'SELECT id FROM whatsapp_templates WHERE channel_id=$1 AND (meta_template_id=$2 OR (name=$3 AND language=$4))',
        [channel.id, templateId, name, language]));
      for (const template of templates.rows) await this.sync(channel.tenant_id, null, template.id);
    }
  }

  remove(tenant: string, actor: string, id: string) {
    return this.db.withTenant(tenant, async (client) => {
      const row = await this.lock(client, id);
      if (row.status !== 'draft' || row.meta_template_id) throw new ConflictException('Disable submitted templates in Meta and sync their status here');
      await event(client, row, actor, 'draft', null, 'deleted');
      await client.query('DELETE FROM whatsapp_templates WHERE id=$1', [id]);
      return { removed: true };
    });
  }
}
