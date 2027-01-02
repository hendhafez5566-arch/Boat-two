import { templateBinding } from '../messaging/template-bindings';
import { validateCampaignContent } from '../business/campaign-content';
import type { MessageContent } from '../messaging/message-content';
import { DataSourcesService } from '../commerce/data-sources.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { initialFlowGraph } from './initial-graph';
import { CommerceService } from '../commerce/commerce.service';
import { GoogleService } from '../integrations/google.service';
import { valuesCsv } from '../integrations/contracts';
import { AiService } from '../ai/ai.service';
import { DatabaseService } from '../database/database.service';
import { PlansService } from '../plans/plans.service';
import { FlowEngine, FlowGraph, FlowState, newState, OutContent, validateGraph } from './engine';
import { isAllowedSheetHost } from './engine/sheet';
import {
  createFlowSchema,
  testFlowSchema,
  updateFlowSchema,
  flowTransferSchema,
} from './flow-schemas';
import { localizedFlowTemplates } from './templates';
import { expandSubflows } from './expand';
import { safeHttpRequest } from './http-safe';

const LIST_COLS =
  'id, name, description, status, priority, triggers, channel_ids, published_version_id, created_at, updated_at, folder_name';

type InputFlowField = { key: string; label: string; kind: string; saveToSystem?: string };
type InputFlowSession = {
  id: string;
  status: string;
  state: { vars?: Record<string, unknown> } | null;
  created_at: Date | string;
  updated_at: Date | string;
  contact_id: string;
  contact_name: string | null;
  graph: FlowGraph;
};

function inputFlowFields(graph: FlowGraph): InputFlowField[] {
  const fields = new Map<string, InputFlowField>();
  for (const node of graph.nodes ?? []) {
    if (node.type !== 'user_input') continue;
    for (const question of (node.data.questions ?? []) as Array<Record<string, unknown>>) {
      const key = String(question.saveAs ?? '').trim();
      if (!key || fields.has(key)) continue;
      fields.set(key, {
        key,
        label: String(question.text ?? '').trim() || key,
        kind: String(question.kind ?? 'text'),
        ...(typeof question.saveToSystem === 'string'
          ? { saveToSystem: question.saveToSystem }
          : {}),
      });
    }
  }
  return [...fields.values()];
}

function hasUserInputNode(graph: FlowGraph): boolean {
  return (graph.nodes ?? []).some((node) => node.type === 'user_input');
}

export function buildInputFlowReport(
  flow: { id: string; name: string; status: string; draft_graph: FlowGraph },
  sessions: InputFlowSession[],
) {
  const fieldMap = new Map(inputFlowFields(flow.draft_graph).map((field) => [field.key, field]));
  for (const session of sessions) {
    for (const field of inputFlowFields(session.graph)) {
      if (!fieldMap.has(field.key)) fieldMap.set(field.key, field);
    }
  }
  const fields = [...fieldMap.values()];
  return {
    flow: { id: flow.id, name: flow.name, status: flow.status },
    fields,
    records: sessions.map((session) => {
      const vars = session.state?.vars ?? {};
      return {
        id: session.id,
        status: session.status,
        createdAt: session.created_at,
        updatedAt: session.updated_at,
        contactId: session.contact_id,
        contactName: session.contact_name,
        answers: Object.fromEntries(
          inputFlowFields(session.graph)
            .filter((field) => Object.prototype.hasOwnProperty.call(vars, field.key))
            .map((field) => [field.key, vars[field.key]]),
        ),
      };
    }),
  };
}

@Injectable()
export class FlowsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly plans: PlansService,
    private readonly ai: AiService,
    private readonly google?: GoogleService,
    private readonly commerce?: CommerceService,
    private readonly dataSources?: DataSourcesService,
  ) {}

  list(tenantId: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const r = await c.query(
        `SELECT f.folder_name,f.is_component,f.id, f.name, f.description, f.status, f.priority, f.triggers, f.channel_ids, f.updated_at,
                v.version AS published_version, ARRAY(SELECT DISTINCT node->>'type' FROM jsonb_array_elements(f.draft_graph->'nodes') AS node) AS node_types
         FROM flows f LEFT JOIN flow_versions v ON v.id = f.published_version_id
         ORDER BY f.updated_at DESC`,
      );
      return r.rows;
    });
  }

  inputReport(tenantId: string, id: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const flow = (
        await c.query<{ id: string; name: string; status: string; draft_graph: FlowGraph }>(
          'SELECT id,name,status,draft_graph FROM flows WHERE id=$1',
          [id],
        )
      ).rows[0];
      if (!flow) throw new NotFoundException('Flow not found');
      if (!hasUserInputNode(flow.draft_graph))
        throw new NotFoundException('User Input Flow not found');
      const sessions = (
        await c.query<InputFlowSession>(
          `SELECT fs.id,fs.status,fs.state,fs.created_at,fs.updated_at,fs.contact_id,
                  ct.name AS contact_name,fv.graph
             FROM flow_sessions fs
             JOIN flow_versions fv ON fv.id=fs.version_id AND fv.flow_id=fs.flow_id
             JOIN contacts ct ON ct.id=fs.contact_id
            WHERE fs.flow_id=$1
            ORDER BY fs.updated_at DESC,fs.id DESC
            LIMIT 5001`,
          [id],
        )
      ).rows;
      const truncated = sessions.length > 5000;
      return {
        ...buildInputFlowReport(flow, sessions.slice(0, 5000)),
        truncated,
      };
    });
  }

  inputReportIndex(tenantId:string,id:string,q:{q:string;status:string;page:number;limit:number}){
    return this.db.withTenant(tenantId,async c=>{
      const flow=(await c.query<{id:string;name:string;status:string;draft_graph:FlowGraph}>('SELECT id,name,status,draft_graph FROM flows WHERE id=$1',[id])).rows[0];
      if(!flow)throw new NotFoundException('Flow not found');
      const from=` FROM flow_sessions fs JOIN flow_versions fv ON fv.id=fs.version_id AND fv.flow_id=fs.flow_id JOIN contacts ct ON ct.id=fs.contact_id WHERE fs.flow_id=$1`;
      const where=` AND ($2='' OR fs.status=$2) AND ($3='' OR strpos(lower(COALESCE(ct.name,'')),lower($3))>0 OR strpos(fs.contact_id::text,lower($3))>0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(fv.graph->'nodes','[]')) n CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN n->>'type'='user_input' THEN COALESCE(n->'data'->'questions','[]') ELSE '[]'::jsonb END) question WHERE question->>'saveAs' IS NOT NULL AND strpos(lower(COALESCE(fs.state->'vars'->>(question->>'saveAs'),'')),lower($3))>0))`;
      const params=[id,q.status,q.q];
      const total=Number((await c.query('SELECT count(*)::int AS n'+from+where,params)).rows[0].n);
      const statuses=(await c.query('SELECT DISTINCT fs.status'+from+' ORDER BY fs.status',[id])).rows.map(r=>r.status as string);
      const rows=(await c.query<InputFlowSession>('SELECT fs.id,fs.status,fs.state,fs.created_at,fs.updated_at,fs.contact_id,ct.name AS contact_name,fv.graph'+from+where+' ORDER BY fs.updated_at DESC,fs.id DESC LIMIT $4 OFFSET $5',[...params,q.limit,(q.page-1)*q.limit])).rows;
      return {...buildInputFlowReport(flow,rows),total,statuses,page:q.page,limit:q.limit,truncated:false};
    });
  }
  errorIndex(tenantId:string,id:string,q:{q:string;page:number;limit:number}){
    return this.db.withTenant(tenantId,async c=>{
      const where=" WHERE flow_id=$1 AND error IS NOT NULL AND ($2='' OR strpos(lower(error),lower($2))>0 OR strpos(lower(status),lower($2))>0)";
      const total=Number((await c.query('SELECT count(*)::int AS n FROM flow_sessions'+where,[id,q.q])).rows[0].n);
      const items=(await c.query('SELECT id,status,error,created_at,updated_at FROM flow_sessions'+where+' ORDER BY updated_at DESC,id DESC LIMIT $3 OFFSET $4',[id,q.q,q.limit,(q.page-1)*q.limit])).rows;
      return {items,total};
    });
  }
  versionIndex(tenantId:string,id:string,q:{page:number;limit:number}){
    return this.db.withTenant(tenantId,async c=>{
      if(!(await c.query('SELECT 1 FROM flows WHERE id=$1',[id])).rowCount)throw new NotFoundException('Flow not found');
      const total=Number((await c.query('SELECT count(*)::int AS n FROM flow_versions WHERE flow_id=$1',[id])).rows[0].n);
      const items=(await c.query('SELECT id,version,created_at FROM flow_versions WHERE flow_id=$1 ORDER BY version DESC LIMIT $2 OFFSET $3',[id,q.limit,(q.page-1)*q.limit])).rows;
      return {items,total};
    });
  }

  errors(tenantId: string, id: string) {
    return this.db.withTenant(
      tenantId,
      async (c) =>
        (
          await c.query(
            'SELECT id,status,error,created_at,updated_at FROM flow_sessions WHERE flow_id=$1 AND error IS NOT NULL ORDER BY updated_at DESC LIMIT 50',
            [id],
          )
        ).rows,
    );
  }

  /** إحصائيات كل خطوة: الحالة تتحدّث من webhooks التسليم (delivered/read/failed) في جدول الرسائل */
  stats(tenantId: string, id: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const r = await c.query(
        `SELECT m.flow_node_id AS node_id,
                count(*) FILTER (WHERE m.status IN ('sent','delivered','read'))::int AS sent,
                count(*) FILTER (WHERE m.status IN ('delivered','read'))::int AS delivered,
                count(DISTINCT cv.contact_id)::int AS subscribers,
                count(*) FILTER (WHERE m.status = 'failed')::int AS errors
           FROM messages m JOIN conversations cv ON cv.id = m.conversation_id
          WHERE m.flow_id = $1 AND m.direction = 'out' AND m.flow_node_id IS NOT NULL
          GROUP BY m.flow_node_id`,
        [id],
      );
      return Object.fromEntries(
        r.rows.map(
          (x: {
            node_id: string;
            sent: number;
            delivered: number;
            subscribers: number;
            errors: number;
          }) => [
            x.node_id,
            { sent: x.sent, delivered: x.delivered, subscribers: x.subscribers, errors: x.errors },
          ],
        ),
      ) as Record<string, { sent: number; delivered: number; subscribers: number; errors: number }>;
    });
  }

  /** نقرات كل زر/صف قائمة: المفتاح `${nodeId}:${optionId}` */
  buttonStats(tenantId: string, id: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const r = await c.query(
        `SELECT node_id, option_id, count(*)::int AS clicks, count(DISTINCT contact_id)::int AS subscribers,
                count(*) FILTER (WHERE errored)::int AS errors
           FROM flow_button_clicks WHERE flow_id = $1 GROUP BY node_id, option_id`,
        [id],
      );
      return Object.fromEntries(
        r.rows.map(
          (x: {
            node_id: string;
            option_id: string;
            clicks: number;
            subscribers: number;
            errors: number;
          }) => [
            `${x.node_id}:${x.option_id}`,
            { clicks: x.clicks, subscribers: x.subscribers, errors: x.errors },
          ],
        ),
      ) as Record<string, { clicks: number; subscribers: number; errors: number }>;
    });
  }

  get(tenantId: string, id: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const r = await c.query(
        `SELECT f.is_component,f.id, f.name, f.description, f.status, f.priority, f.triggers, f.channel_ids, f.draft_graph,
                f.updated_at, v.version AS published_version
         FROM flows f LEFT JOIN flow_versions v ON v.id = f.published_version_id WHERE f.id = $1`,
        [id],
      );
      if (!r.rows[0]) throw new NotFoundException('Flow not found');
      return r.rows[0];
    });
  }

  create(tenantId: string, userId: string, input: z.infer<typeof createFlowSchema>) {
    return this.db.withTenant(tenantId, async (c) => {
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const n = (await c.query('SELECT count(*)::int AS n FROM flows')).rows[0].n;
      await this.plans.assertWithinLimit(c, 'flows', n);
      const template = input.templateId
        ? localizedFlowTemplates(input.language).find((t) => t.id === input.templateId)
        : undefined;
      if (input.templateId && !template) throw new BadRequestException('Unknown template');
      const channelIds = [...new Set(input.channelIds ?? [])];
      if (channelIds.length) {
        const channels = await c.query(
          'SELECT count(*)::int AS n FROM channels WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL',
          [channelIds],
        );
        if (channels.rows[0].n !== channelIds.length)
          throw new BadRequestException('Unknown channel');
      }
      const r = await c.query(
        `INSERT INTO flows (tenant_id, name, description, draft_graph, triggers, created_by,is_component,channel_ids)
         VALUES ($1, $2, $3, $4, $5, $6,$7,$8::uuid[]) RETURNING ${LIST_COLS}`,
        [
          tenantId,
          input.name,
          input.description ?? null,
          JSON.stringify(
            template?.graph ??
              initialFlowGraph(
                input.language,
                input.initialNodeType,
                input.initialNodeType === 'user_input' ? input.name : undefined,
              ),
          ),
          JSON.stringify([{ type: 'first_message' }]),
          userId,
          input.isComponent,
          channelIds,
        ],
      );
      return r.rows[0];
    });
  }

  update(tenantId: string, id: string, input: z.infer<typeof updateFlowSchema>) {
    return this.db.withTenant(tenantId, async (c) => {
      const current = (await c.query('SELECT updated_at FROM flows WHERE id=$1 FOR UPDATE', [id]))
        .rows[0];
      if (!current) throw new NotFoundException('Flow not found');
      if (
        input.expectedUpdatedAt &&
        new Date(input.expectedUpdatedAt).getTime() !== new Date(current.updated_at).getTime()
      )
        throw new ConflictException('Flow changed in another editor. Reload before saving.');
      if (input.channelIds?.length) {
        const uniqueIds = [...new Set(input.channelIds)];
        const existing = await c.query<{ id: string }>(
          'SELECT id FROM channels WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL',
          [uniqueIds],
        );
        const known = new Set(existing.rows.map((row) => row.id));
        const missing = uniqueIds.filter((channelId) => !known.has(channelId));
        if (missing.length)
          throw new BadRequestException({
            code: 'FLOW_CHANNEL_NOT_FOUND',
            message:
              'A previously selected channel no longer exists. Choose a connected channel in bot settings.',
            missingChannelIds: missing,
          });
      }
      const r = await c.query(
        `UPDATE flows SET
           name = COALESCE($2, name),
           description = CASE WHEN $3::boolean THEN $4 ELSE description END,
           priority = COALESCE($5, priority),
           triggers = COALESCE($6::jsonb, triggers),
           channel_ids = COALESCE($7::uuid[], channel_ids),
           draft_graph = COALESCE($8::jsonb, draft_graph),
           folder_name = CASE WHEN $9::boolean THEN $10::text ELSE folder_name END,
           updated_at = now()
         WHERE id = $1 RETURNING ${LIST_COLS}`,
        [
          id,
          input.name ?? null,
          input.description !== undefined,
          input.description ?? null,
          input.priority ?? null,
          input.triggers ? JSON.stringify(input.triggers) : null,
          input.channelIds ?? null,
          input.graph ? JSON.stringify(input.graph) : null,
          input.folderName !== undefined,
          input.folderName ?? null,
        ],
      );
      if (!r.rows[0]) throw new NotFoundException('Flow not found');
      return r.rows[0];
    });
  }

  validate(graph: FlowGraph) {
    return validateGraph(graph);
  }

  private async prepareAlternate(tenantId: string, id: string, graph: FlowGraph) {
    const alternateId = graph.policy?.businessHours?.offHoursFlowId;
    if (!alternateId) return;
    if (alternateId === id)
      throw new BadRequestException('Off-hours bot must be a different published flow');
    const alt = await this.db.withTenant(
      tenantId,
      async (c) =>
        (
          await c.query(
            "SELECT v.graph FROM flows f JOIN flow_versions v ON v.id=f.published_version_id WHERE f.id=$1 AND f.status='published'",
            [alternateId],
          )
        ).rows[0],
    );
    if (!alt || alt.graph.policy?.businessHours?.offHoursFlowId)
      throw new BadRequestException('Choose a published off-hours bot without recursive routing');
    graph.policy!.businessHours!.offHoursGraph = await expandSubflows(
      alt.graph,
      async () => {
        throw new BadRequestException('Published subflow must already be expanded');
      },
      [],
      'offhours__',
    );
  }

  async resetActions(tenantId: string, id: string, expectedUpdatedAt: string) {
    const current = await this.get(tenantId, id);
    const graph = structuredClone(current.draft_graph) as FlowGraph;
    for (const node of graph.nodes) {
      for (const button of node.data.buttons ?? []) delete button.actions;
      for (const section of node.data.list?.sections ?? [])
        for (const row of section.rows ?? []) delete row.actions;
    }
    return this.update(tenantId, id, {
      expectedUpdatedAt,
      graph: graph as z.infer<typeof updateFlowSchema>['graph'],
    });
  }

  async exportFlow(tenantId: string, id: string) {
    const flow = await this.get(tenantId, id);
    return flowTransferSchema.parse({
      format: 'boat-two-flow',
      version: 1,
      name: flow.name,
      description: flow.description,
      graph: flow.draft_graph,
      triggers: flow.triggers,
    });
  }

  async importFlow(tenantId: string, userId: string, input: z.infer<typeof flowTransferSchema>) {
    const graph = input.graph as FlowGraph;
    const { errors } = validateGraph(graph);
    if (errors.length) throw new BadRequestException({ code: 'FLOW_INVALID', errors });
    return this.db.withTenant(tenantId, async () => {
      const flow = await this.create(tenantId, userId, {
        language: 'ar',
        isComponent: false,
        name: input.name,
        description: input.description ?? undefined,
      });
      await this.update(tenantId, flow.id, { graph: input.graph, triggers: input.triggers });
      return this.get(tenantId, flow.id);
    });
  }

  publish(tenantId: string, userId: string, id: string, expected?: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const f = (
        await c.query(
          'SELECT updated_at,draft_graph, triggers, channel_ids, is_component FROM flows WHERE id = $1 FOR UPDATE',
          [id],
        )
      ).rows[0];
      if (!f) throw new NotFoundException('Flow not found');
      if (expected && new Date(expected).getTime() !== new Date(f.updated_at).getTime())
        throw new ConflictException('Draft changed before publishing');
      // A channel may have been disconnected after a draft was saved.
      // Never silently drop missing IDs: an empty selection means ALL channels.
      if (f.channel_ids?.length) {
        const available = await c.query<{ id: string }>(
          'SELECT id FROM channels WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL',
          [f.channel_ids],
        );
        const known = new Set(available.rows.map((row) => row.id));
        const missing = (f.channel_ids as string[]).filter((channelId) => !known.has(channelId));
        if (missing.length)
          throw new BadRequestException({
            code: 'FLOW_CHANNEL_NOT_FOUND',
            message:
              'One or more linked channels were removed. Reassign channels before publishing.',
            missingChannelIds: missing,
          });
      }

      const expanded = await this.expand(tenantId, f.draft_graph, id);
      await this.prepareAlternate(tenantId, id, expanded);
      const { errors, warnings } = validateGraph(expanded);
      if (!(f.triggers ?? []).length)
        errors.push({ message: 'Add at least one trigger before publishing' });
      if (errors.length) throw new BadRequestException({ code: 'FLOW_INVALID', errors, warnings });

      const templateNodes = [...expanded.nodes, ...(expanded.policy?.businessHours?.offHoursGraph?.nodes ?? [])]
        .filter((node) => node.type === 'template');
      if (templateNodes.length) {
        if (!f.channel_ids?.length)
          throw new BadRequestException('Select explicit WhatsApp channels before publishing template nodes');
        for (const node of templateNodes) {
          const { name, language, bodyParams, header, buttonParams, products, productCarousel, mediaCarousel } = node.data;
          const content = { template: { name, language: language || 'ar', bodyParams: bodyParams || [], header, buttonParams, products, productCarousel, mediaCarousel } } as MessageContent;
          for (const channelId of f.channel_ids) await validateCampaignContent(c, channelId, content);
        }
      }

      const version = (
        await c.query(
          'SELECT COALESCE(MAX(version), 0) + 1 AS v FROM flow_versions WHERE flow_id = $1',
          [id],
        )
      ).rows[0].v;
      const v = (
        await c.query(
          `INSERT INTO flow_versions (tenant_id, flow_id, version, graph, triggers, channel_ids, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, version`,
          [
            tenantId,
            id,
            version,
            JSON.stringify(expanded),
            JSON.stringify(f.triggers),
            f.channel_ids,
            userId,
          ],
        )
      ).rows[0];
      const updated = await c.query(
        "UPDATE flows SET status = 'published', published_version_id = $2, updated_at = now() WHERE id = $1 RETURNING updated_at",
        [id, v.id],
      );
      // Publishing a bot selects it as the active chat bot for the channels
      // linked to that bot. Only this tenant's channels are reachable here.
      // An empty channel_ids array intentionally means all tenant channels.
      // Reusable components are not standalone bots. Publishing one must never
      // replace active channel bots (runtime intentionally excludes components).
      const selectedChannels = f.is_component
        ? { rowCount: 0 }
        : await c.query<{ id: string }>(
            `UPDATE channels
           SET settings=jsonb_set(
             COALESCE(settings,'{}'::jsonb),
             '{activeBotFlowId}', to_jsonb($1::text), true
           )
         WHERE deleted_at IS NULL AND (cardinality($2::uuid[])=0 OR id=ANY($2::uuid[]))
         RETURNING id`,
            [id, f.channel_ids ?? []],
          );

      // Publishing never resets conversations or changes human ownership.

      return {
        published: true,
        version: v.version,
        warnings,
        activatedChannelCount: selectedChannels.rowCount ?? 0,
        updated_at: updated.rows[0].updated_at,
      };
    });
  }

  unpublish(tenantId: string, id: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const r = await c.query(
        "UPDATE flows SET status = 'draft', published_version_id = NULL, updated_at = now() WHERE id = $1 RETURNING updated_at",
        [id],
      );
      if (!r.rowCount) throw new NotFoundException('Flow not found');
      // Never leave a channel pointing to a bot that has just been unpublished.
      await c.query(
        `UPDATE channels SET settings=settings-'activeBotFlowId'
         WHERE deleted_at IS NULL AND settings->>'activeBotFlowId'=$1`,
        [id],
      );
      return { published: false, updated_at: r.rows[0].updated_at };
    });
  }

  remove(tenantId: string, id: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const r = await c.query('DELETE FROM flows WHERE id = $1', [id]);
      if (!r.rowCount) throw new NotFoundException('Flow not found');
      await c.query(
        `UPDATE channels SET settings=settings-'activeBotFlowId'
         WHERE deleted_at IS NULL AND settings->>'activeBotFlowId'=$1`,
        [id],
      );
      return { removed: true };
    });
  }

  duplicate(tenantId: string, userId: string, id: string) {
    return this.db.withTenant(tenantId, async (c) => {
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const n = (await c.query('SELECT count(*)::int AS n FROM flows')).rows[0].n;
      await this.plans.assertWithinLimit(c, 'flows', n);
      const r = await c.query(
        `INSERT INTO flows (tenant_id, name, description, priority, triggers, channel_ids, draft_graph, is_component, folder_name, created_by)
         SELECT tenant_id, name || ' (copy)', description, priority, triggers, channel_ids, draft_graph, is_component, folder_name, $2
         FROM flows WHERE id = $1 RETURNING ${LIST_COLS}`,
        [id, userId],
      );
      if (!r.rows[0]) throw new NotFoundException('Flow not found');
      return r.rows[0];
    });
  }

  private expand(tenantId: string, graph: FlowGraph, id: string) {
    return expandSubflows(
      graph,
      (ref) =>
        this.db.withTenant(tenantId, async (c) => {
          const row = (
            await c.query(
              "SELECT v.graph FROM flows f JOIN flow_versions v ON v.id=f.published_version_id WHERE f.id=$1 AND f.is_component AND f.status='published'",
              [ref],
            )
          ).rows[0];
          if (!row)
            throw new BadRequestException(
              'Referenced component must be published in this workspace',
            );
          return row.graph;
        }),
      [id],
    );
  }

  templates(language: 'ar' | 'en' = 'ar') {
    return localizedFlowTemplates(language).map(({ id, name, description, graph }) => ({
      id,
      name,
      description,
      nodeCount: graph.nodes.length,
    }));
  }

  versions(tenantId: string, id: string) {
    return this.db.withTenant(tenantId, async (c) => {
      if (!(await c.query('SELECT 1 FROM flows WHERE id=$1', [id])).rowCount)
        throw new NotFoundException('Flow not found');
      return (
        await c.query(
          'SELECT id, version, created_at FROM flow_versions WHERE flow_id=$1 ORDER BY version DESC LIMIT 100',
          [id],
        )
      ).rows;
    });
  }

  restore(tenantId: string, id: string, versionId: string, expected?: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const current = (await c.query('SELECT updated_at FROM flows WHERE id=$1 FOR UPDATE', [id]))
        .rows[0];
      if (!current) throw new NotFoundException('Flow not found');
      if (expected && new Date(expected).getTime() !== new Date(current.updated_at).getTime())
        throw new ConflictException('Draft changed before restoration');
      const v = (
        await c.query(
          'SELECT graph, triggers, channel_ids FROM flow_versions WHERE flow_id=$1 AND id=$2',
          [id, versionId],
        )
      ).rows[0];
      if (!v) throw new NotFoundException('Version not found');
      return (
        await c.query(
          `UPDATE flows SET draft_graph=$2, triggers=$3, channel_ids=$4, updated_at=now() WHERE id=$1 RETURNING updated_at`,
          [id, JSON.stringify(v.graph), JSON.stringify(v.triggers), v.channel_ids],
        )
      ).rows[0];
    });
  }

  /** محاكاة بدون إرسال فعلي: العميل يعيد state في كل دور لمحادثة تجريبية متعددة الخطوات */
  async test(tenantId: string, id: string, input: z.infer<typeof testFlowSchema>) {
    const flow = await this.get(tenantId, id);
    const graph = await this.expand(tenantId, flow.draft_graph as FlowGraph, id);
    await this.prepareAlternate(tenantId, id, graph);
    const state = (input.state as FlowState | undefined) ?? newState();
    const transcript: { role: 'bot' | 'system'; content: OutContent | string }[] = [];
    const attrs: Record<string, unknown> = { ...(input.contactAttributes ?? {}) };

    const engine = new FlowEngine(graph, {
      setContactField: async (key, value) => {
        attrs['system.' + key] = value;
        transcript.push({ role: 'system', content: `MOCK system field ${key}: ${value}` });
      },
      dynamicCatalog: (req) => this.dataSources!.content(tenantId, req),
      dynamicItem: (source, id, fields) => this.dataSources!.item(tenantId, source, id, fields),
      productContent: async (id, native) => {
        if (!this.commerce) throw new Error('Commerce unavailable');
        transcript.push({ role: 'system', content: 'MOCK product preview; no external delivery' });
        return this.commerce.productContent(tenantId, id, native);
      },
      catalogContent: async (ids, native, text, selectable, showCards) => {
        if (!this.commerce) throw new Error('Commerce unavailable');
        transcript.push({ role: 'system', content: 'MOCK catalog preview; no external delivery' });
        return this.commerce.catalogContent(tenantId, ids, native, text, selectable, showCards);
      },
      bookAppointment: async (serviceId, start) => {
        transcript.push({
          role: 'system',
          content: 'MOCK booking — not persisted; no Calendar request',
        });
        return { mock: true, persisted: false, serviceId, start };
      },
      readGoogleSheet: async (connectionId, spreadsheetId, range) => {
        if (!input.allowHttp) {
          transcript.push({
            role: 'system',
            content: 'MOCK private Google Sheet read: no request sent, empty fixture',
          });
          return '';
        }
        if (!this.google) throw new Error('Google reader unavailable');
        const result = (await this.google.execute(tenantId, connectionId, {
          operation: 'sheet_read',
          spreadsheetId,
          range,
        })) as { data?: { values?: unknown[][] } };
        return valuesCsv(result.data?.values ?? []);
      },
      executeButtonAction: async (action, occurrence) => {
        if (action.type === 'set_field') attrs[action.key] = action.value;
        transcript.push({
          role: 'system',
          content: `MOCK action ${occurrence}: ${JSON.stringify(action)} — no external delivery or database change`,
        });
      },
      ai: async (req) => {
        const r = await this.ai.playground(tenantId, req.text);
        transcript.push({
          role: 'system',
          content: `AI${r.sources.length ? ` (sources: ${r.sources.map((x) => x.title).join(', ')})` : ''}${r.reason ? ` [${r.reason}]` : ''}`,
        });
        return { text: r.text, handoff: r.handoff, failed: r.failed };
      },
      send: async (content) => {
        if (content.template) {
          const channels: string[] = flow.channel_ids ?? [];
          if (!channels.length) throw new BadRequestException('Select explicit WhatsApp channels to test this template');
          const definition = await this.db.withTenant(tenantId, async (c) => {
            const rows = [];
            for (const channel of channels) rows.push(await validateCampaignContent(c, channel, content));
            return rows[0];
          });
          const bindings = content.template.bodyParams.map(templateBinding);
          const names = bindings.includes('company.name') || bindings.includes('channel.name')
            ? await this.db.withTenant(tenantId, async (c) => (await c.query<{ company_name: string; channel_name: string | null }>(
              `SELECT co.name AS company_name,ch.name AS channel_name FROM tenants co
               LEFT JOIN channels ch ON ch.tenant_id=co.id AND ch.id=$2 AND ch.deleted_at IS NULL WHERE co.id=$1`,
              [tenantId, channels.length === 1 ? channels[0] : null],
            )).rows[0])
            : undefined;
          const fixture = {
            'contact.name': String(attrs['system.name'] ?? 'Test User'),
            'company.name': names?.company_name,
            'channel.name': names?.channel_name,
            'order.id': input.templateOrder?.id,
            'order.status': input.templateOrder?.status,
            'order.total': input.templateOrder?.total,
            'order.currency': input.templateOrder?.currency,
          };
          const bodyParams = content.template.bodyParams.map((value) => {
            const binding = templateBinding(value);
            if (!binding) return value;
            const key = binding.startsWith('contact.field:') ? binding.slice('contact.field:'.length) : undefined;
            const raw = key !== undefined
              ? (Object.prototype.hasOwnProperty.call(attrs, key) ? attrs[key] : undefined)
              : fixture[binding as keyof typeof fixture];
            const resolved = typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean'
              ? String(raw).trim() : undefined;
            if (!resolved || resolved.length > 1024) throw new BadRequestException('Missing or invalid synthetic value for ' + binding);
            return resolved;
          });
          content = {
            ...content, template: { ...content.template, bodyParams },
            text: definition?.body.replace(/\{\{(\d+)\}\}/g, (token, index) => bodyParams[Number(index) - 1] ?? token),
          };
        }
        transcript.push({ role: 'bot', content });
      },
      http: async (spec) => {
        // قراءة Google Sheet العام GET فقط ومن مضيف Google فقط، فنسمح بها في وضع التجربة ليرى المستخدم النتيجة الحقيقية
        let sheetRead = false;
        try {
          sheetRead = spec.method === 'GET' && isAllowedSheetHost(new URL(spec.url).hostname);
        } catch {
          /* رابط غير صالح: يتبع مسار التخطي */
        }
        if (!input.allowHttp && !sheetRead) {
          transcript.push({
            role: 'system',
            content: `HTTP ${spec.method} ${spec.url} (skipped in test mode)`,
          });
          return { status: 200, ok: true, body: {} };
        }
        return safeHttpRequest(spec);
      },
      setContactAttribute: async (k, v) => void (attrs[k] = v),
      updateTags: async ({ add, remove }) =>
        void transcript.push({
          role: 'system',
          content: `Tags +[${add.join(', ')}] -[${remove.join(', ')}]`,
        }),
      addNote: async (body) =>
        void transcript.push({ role: 'system', content: `Internal note: ${body}` }),
      handoff: async () =>
        void transcript.push({ role: 'system', content: 'Handed off to a human agent' }),
      closeConversation: async () =>
        void transcript.push({ role: 'system', content: 'Conversation closed' }),
      now: () => (input.simulateAt ? new Date(input.simulateAt) : new Date()),
      random: Math.random,
    });

    const ctx = {
      contact: {
        name: String(attrs['system.name'] ?? 'Test User'),
        phone: String(attrs['system.phone'] ?? '+201000000000'),
        email: attrs['system.email'] ? String(attrs['system.email']) : null,
        attributes: attrs,
      },
      channel: { type: 'test' },
      lastMessage: {
        text: input.text,
        media: input.media,
        replyId: input.replyId,
        ...((state.offHours
          ? (graph.policy?.businessHours?.offHoursGraph ?? graph)
          : graph
        ).nodes.find((n) => n.id === state.waiting?.nodeId)?.type === 'whatsapp_flow'
          ? {
              formReply: (() => {
                try {
                  return {
                    ...JSON.parse(input.text),
                    flow_token:
                      state.waiting?.formToken ?? `${state.waiting?.nodeId}:${state.totalSteps}`,
                  };
                } catch {
                  return undefined;
                }
              })(),
            }
          : {}),
      },
    };

    const result = !input.state
      ? await engine.start(ctx, state)
      : input.advanceDelay
        ? await engine.resumeDelay(ctx, state)
        : await engine.resume(ctx, state);

    return {
      status: result.status,
      waitKind: result.waitKind ?? null,
      error: result.error ?? null,
      state: result.state,
      transcript,
      contactAttributes: attrs,
    };
  }
}
