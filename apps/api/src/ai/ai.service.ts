import { BadRequestException, ConflictException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { env } from '../config/env';
import { DatabaseService } from '../database/database.service';
import { PlansService } from '../plans/plans.service';
import { KnowledgeService, RetrievedChunk } from './knowledge/knowledge.service';
import { buildSystemPrompt, HistoryRow, messageToText, toChatMessages } from './prompt';
import { AnthropicProvider } from './providers/anthropic';
import { LlmProvider, LlmRequest, LlmTool } from './providers/types';
import { dailyQuota } from './quota-limits';
import { periodStart } from './retrieval';

export interface AiSettings {
  enabled: boolean;
  auto_reply: boolean;
  business_name: string | null;
  instructions: string | null;
  tone: 'friendly' | 'professional' | 'concise';
  language: 'auto' | 'ar' | 'en';
  handoff_enabled: boolean;
  fallback_message: string;
  handoff_message: string;
  max_history: number;
  temperature: number;
}

export const DEFAULT_SETTINGS: AiSettings = {
  enabled: false,
  auto_reply: false,
  business_name: null,
  instructions: null,
  tone: 'friendly',
  language: 'auto',
  handoff_enabled: true,
  fallback_message: 'عذراً، لا أستطيع الرد الآن. سيتواصل معك أحد موظفينا قريباً.',
  handoff_message: 'سأحوّلك الآن إلى أحد موظفينا.',
  max_history: 10,
  temperature: 0.3,
};

export interface AnswerResult {
  text: string;
  handoff: boolean;
  failed: boolean;
  sources: { title: string }[];
  reason?: string;
}

const HANDOFF_TOOL: LlmTool = {
  name: 'handoff_to_human',
  description:
    'Transfer the conversation to a human agent. Use when the documents do not contain the answer, the customer asks for a human, or the customer is upset or wants to complain.',
  input_schema: { type: 'object', properties: { reason: { type: 'string', description: 'Short reason for the handoff' } }, required: ['reason'] },
};

@Injectable()
export class AiService implements OnModuleInit, OnModuleDestroy {
  private sweepTimer?: NodeJS.Timeout;

  onModuleInit() {
    const sweep = () => {
      void this.sweepReservations().catch(() => this.log.warn('AI reservation sweep failed'));
    };
    sweep();
    this.sweepTimer = setInterval(sweep, 60_000);
    this.sweepTimer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.sweepTimer);
  }

  sweepReservations() {
    return this.db.query('SELECT public.sweep_ai_reply_reservations()');
  }

  private readonly log = new Logger(AiService.name);
  private readonly llm: LlmProvider | null = env.ANTHROPIC_API_KEY ? new AnthropicProvider(env.ANTHROPIC_API_KEY, env.AI_MODEL) : null;

  constructor(
    private readonly db: DatabaseService,
    private readonly plans: PlansService,
    private readonly knowledge: KnowledgeService,
  ) {}

  get configured() {
    return !!this.llm;
  }

  // ------------------------------------------------------------ settings / usage

  async getSettings(tenantId: string): Promise<AiSettings> {
    return this.db.withTenant(tenantId, async (c) => {
      const r = await c.query('SELECT * FROM ai_settings');
      return r.rows[0] ? ({ ...DEFAULT_SETTINGS, ...r.rows[0], temperature: Number(r.rows[0].temperature) } as AiSettings) : DEFAULT_SETTINGS;
    });
  }

  async saveSettings(tenantId: string, s: Partial<AiSettings>) {
    const m = { ...(await this.getSettings(tenantId)), ...s };
    await this.db.withTenant(tenantId, (c) =>
      c.query(
        `INSERT INTO ai_settings (tenant_id, enabled, auto_reply, business_name, instructions, tone, language, handoff_enabled,
                                  fallback_message, handoff_message, max_history, temperature, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())
         ON CONFLICT (tenant_id) DO UPDATE SET enabled=$2, auto_reply=$3, business_name=$4, instructions=$5, tone=$6,
           language=$7, handoff_enabled=$8, fallback_message=$9, handoff_message=$10, max_history=$11, temperature=$12, updated_at=now()`,
        [tenantId, m.enabled, m.auto_reply, m.business_name, m.instructions, m.tone, m.language, m.handoff_enabled, m.fallback_message, m.handoff_message, m.max_history, m.temperature],
      ),
    );
    return this.getSettings(tenantId);
  }

  async saveQuota(tenantId: string, daily: number, conversation: number) {
    await this.db.withTenant(tenantId, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('ai-reply'), hashtext($1))", [tenantId]);
      const plan = await this.plans.getTenantPlan(client);
      const { dailyMax, conversationMax } = dailyQuota(plan.limits);
      if (daily > dailyMax || conversation > conversationMax || conversation > daily) {
        throw new BadRequestException('Daily limits exceed the plan allowance or the conversation limit exceeds the tenant limit');
      }
      await client.query(`
        INSERT INTO ai_settings(tenant_id, daily_reply_limit, conversation_daily_reply_limit)
        VALUES ($1, $2, $3)
        ON CONFLICT (tenant_id) DO UPDATE SET daily_reply_limit=$2, conversation_daily_reply_limit=$3, updated_at=now()
      `, [tenantId, daily, conversation]);
    });
  }

  async usage(tenantId: string) {
    return this.db.withTenant(tenantId, async (c) => {
      const plan = await this.plans.getTenantPlan(c);
      const { rows: [overrides] } = await c.query(
        'SELECT daily_reply_limit, conversation_daily_reply_limit FROM ai_settings',
      );
      const quota = dailyQuota(plan.limits, overrides);
      const { rows: [daily] } = await c.query<{ replies: number; pending: number }>(`
        SELECT count(*) FILTER (WHERE completed_at IS NOT NULL)::int AS replies,
               count(*) FILTER (WHERE completed_at IS NULL AND reserved_at > now() - interval '5 minutes')::int AS pending
        FROM ai_reply_reservations WHERE reserved_at >= date_trunc('day', now(), 'UTC')
      `);
      const r = await c.query('SELECT replies, input_tokens, output_tokens FROM ai_usage WHERE period = $1', [periodStart(new Date())]);
      const limit = plan.limits.ai_credits ?? 0;
      return {
        period: periodStart(new Date()),
        replies: r.rows[0]?.replies ?? 0,
        inputTokens: Number(r.rows[0]?.input_tokens ?? 0),
        outputTokens: Number(r.rows[0]?.output_tokens ?? 0),
        limit,
        remaining: limit === -1 ? null : Math.max(limit - (r.rows[0]?.replies ?? 0), 0),
        plan: plan.plan_code,
        daily: { ...quota, replies: daily.replies, pending: daily.pending },
      };
    });
  }

  private async reserveReply(tenantId: string, period: string, conversationId?: string): Promise<string | null> {
    return this.db.withTenant(tenantId, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('ai-reply'), hashtext($1))", [tenantId]);
      const plan = await this.plans.getTenantPlan(client);
      const limit = plan.limits.ai_credits ?? 0;
      const { rows: [overrides] } = await client.query(
        'SELECT daily_reply_limit, conversation_daily_reply_limit FROM ai_settings',
      );
      const quota = dailyQuota(plan.limits, overrides);
      const result = await client.query<{ id: string }>(`
        INSERT INTO ai_reply_reservations (tenant_id, period, conversation_id)
        SELECT $1::uuid, $2::date, $4::uuid
        WHERE ($3::int = -1 OR (
          COALESCE((SELECT replies FROM ai_usage WHERE period = $2), 0) +
          (SELECT count(*) FROM ai_reply_reservations WHERE period = $2
            AND completed_at IS NULL AND reserved_at > now() - interval '5 minutes')
        ) < $3::int)
        AND (SELECT count(*) FROM ai_reply_reservations
          WHERE reserved_at >= date_trunc('day', now(), 'UTC')
            AND (completed_at IS NOT NULL OR reserved_at > now() - interval '5 minutes')) < $5::int
        AND ($4::uuid IS NULL OR (SELECT count(*) FROM ai_reply_reservations
          WHERE conversation_id = $4 AND reserved_at >= date_trunc('day', now(), 'UTC')
            AND (completed_at IS NOT NULL OR reserved_at > now() - interval '5 minutes')) < $6::int)
        RETURNING id
      `, [tenantId, period, limit, conversationId ?? null, quota.daily, quota.conversation]);
      return result.rows[0]?.id ?? null;
    });
  }

  private async reserveTokens(tenantId: string, reservation: string, inputTokens: number, outputTokens: number) {
    return this.db.withTenant(tenantId, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('ai-reply'), hashtext($1))", [tenantId]);
      const { limits } = await this.plans.getTenantPlan(client);
      const perReply = limits.ai_tokens_per_reply ?? 12000;
      const credits = limits.ai_credits ?? 0;
      const monthly = limits.ai_tokens_monthly ?? (credits === -1 ? 12000000 : credits * 12000);
      const wanted = inputTokens + Math.max(32, Math.ceil(inputTokens / 10)) + outputTokens;
      if (wanted > perReply || wanted > monthly) return false;
      const result = await client.query(`
        UPDATE ai_reply_reservations AS reservation SET reserved_tokens = $2
        WHERE reservation.id = $1 AND reservation.completed_at IS NULL
          AND reservation.reserved_at > now() - interval '5 minutes'
          AND COALESCE((SELECT input_tokens + output_tokens FROM ai_usage
            WHERE period = reservation.period), 0) + $2::bigint
          + COALESCE((SELECT sum(pending.reserved_tokens) FROM ai_reply_reservations AS pending
            WHERE pending.period = reservation.period AND pending.id <> reservation.id
              AND pending.completed_at IS NULL AND pending.reserved_at > now() - interval '5 minutes'), 0) <= $3::bigint
      `, [reservation, wanted, monthly]);
      return result.rowCount === 1;
    });
  }

  private async releaseReply(tenantId: string, reservation: string) {
    await this.db.withTenant(tenantId, (client) => client.query(
      'DELETE FROM ai_reply_reservations WHERE id = $1 AND completed_at IS NULL',
      [reservation],
    ));
  }

  async releasePending(tenantId: string, actor: string, reason: string) {
    return this.db.withTenant(tenantId, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('ai-reply'), hashtext($1))", [tenantId]);
      const { rows } = await client.query<{ id: string }>(
        'DELETE FROM ai_reply_reservations WHERE tenant_id = $1 AND completed_at IS NULL RETURNING id',
        [tenantId],
      );
      const audit = await client.query<{ id: string }>(`
        INSERT INTO ai_reservation_audit (tenant_id, actor_user_id, reason, reservation_ids)
        VALUES ($1, $2, $3, $4::uuid[]) RETURNING id
      `, [tenantId, actor, reason, rows.map((row) => row.id)]);
      return { released: rows.length, auditId: audit.rows[0].id };
    });
  }

  async releaseAudit(tenantId: string) {
    return this.db.withTenant(tenantId, async (client) => {
      const { rows } = await client.query('SELECT id, actor_user_id, reason, reservation_ids, created_at FROM ai_reservation_audit ORDER BY created_at DESC, id DESC LIMIT 50');
      return rows;
    });
  }

  async platformUsage(period: string, after?: string) {
    const { rows } = await this.db.query<{ tenant_id: string; name: string; input_tokens: string; output_tokens: string; replies: number }>(
      'SELECT * FROM public.ai_usage_admin_page($1, $2)', [period, after ?? null],
    );
    return { tenants: rows.slice(0, 50), next: rows.length > 50 ? rows[49].tenant_id : null };
  }

  async platformUsageAudit(tenantId: string, period: string) {
    return this.db.withTenant(tenantId, async (client) => {
      const { rows } = await client.query(`
        SELECT id, actor_user_id, reason, before_usage, after_usage, created_at
        FROM ai_usage_correction_audit WHERE period = $1 ORDER BY created_at DESC, id DESC LIMIT 50
      `, [period]);
      return rows;
    });
  }

  async correctPlatformUsage(tenantId: string, actor: string, period: string, correction: {
    inputTokens: number; outputTokens: number; previousInputTokens: number; previousOutputTokens: number; reason: string;
  }) {
    return this.db.withTenant(tenantId, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('ai-reply'), hashtext($1))", [tenantId]);
      const tenant = await client.query('SELECT id FROM tenants WHERE id = $1', [tenantId]);
      if (!tenant.rowCount) throw new BadRequestException('Tenant does not exist');
      const { rows: [usage] } = await client.query<{ input_tokens: string; output_tokens: string }>(
        'SELECT input_tokens, output_tokens FROM ai_usage WHERE period = $1', [period],
      );
      const previous = { inputTokens: Number(usage?.input_tokens ?? 0), outputTokens: Number(usage?.output_tokens ?? 0) };
      if (previous.inputTokens !== correction.previousInputTokens || previous.outputTokens !== correction.previousOutputTokens) {
        throw new ConflictException('Usage changed. Reload the month before correcting it.');
      }
      const updated = { inputTokens: correction.inputTokens, outputTokens: correction.outputTokens };
      await client.query(`
        INSERT INTO ai_usage (tenant_id, period, input_tokens, output_tokens)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (tenant_id, period) DO UPDATE
        SET input_tokens = EXCLUDED.input_tokens, output_tokens = EXCLUDED.output_tokens
      `, [tenantId, period, updated.inputTokens, updated.outputTokens]);
      const { rows: [audit] } = await client.query<{ id: string }>(`
        INSERT INTO ai_usage_correction_audit (tenant_id, actor_user_id, period, reason, before_usage, after_usage)
        VALUES ($1, $2, $3, $4, $5, $6) RETURNING id
      `, [tenantId, actor, period, correction.reason, previous, updated]);
      return { ...updated, auditId: audit.id };
    });
  }

  private async completeReply(tenantId: string, reservation: string, input: number, output: number, billReply: boolean) {
    return this.db.withTenant(tenantId, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('ai-reply'), hashtext($1))", [tenantId]);
      const result = await client.query(`
        WITH completed AS (
          UPDATE ai_reply_reservations SET completed_at = now()
          WHERE id = $1 AND completed_at IS NULL AND reserved_at > now() - interval '5 minutes'
          RETURNING tenant_id, period
        )
        INSERT INTO ai_usage (tenant_id, period, replies, input_tokens, output_tokens)
        SELECT tenant_id, period, $4::int, $2::bigint, $3::bigint FROM completed
        ON CONFLICT (tenant_id, period) DO UPDATE SET
          replies = ai_usage.replies + EXCLUDED.replies,
          input_tokens = ai_usage.input_tokens + EXCLUDED.input_tokens,
          output_tokens = ai_usage.output_tokens + EXCLUDED.output_tokens
      `, [reservation, input, output, billReply ? 1 : 0]);
      if (!billReply && result.rowCount === 1) {
        await client.query('DELETE FROM ai_reply_reservations WHERE id = $1', [reservation]);
      }
      return result.rowCount === 1;
    });
  }

  // ------------------------------------------------------------ answering

  /** رد في محادثة حقيقية: يقرأ آخر رسائلها كسياق */
  async replyInConversation(p: { tenantId: string; conversationId: string; text: string; extraInstructions?: string }): Promise<AnswerResult> {
    const settings = await this.getSettings(p.tenantId);
    const ctx = await this.db.withTenant(p.tenantId, async (c) => {
      const rows = (
        await c.query(
          `SELECT direction, sender_type, content FROM messages
           WHERE conversation_id = $1 AND sender_type <> 'system' AND is_internal = false ORDER BY seq DESC LIMIT $2`,
          [p.conversationId, settings.max_history * 2],
        )
      ).rows.reverse();
      const name = (
        await c.query('SELECT ct.name FROM conversations cv JOIN contacts ct ON ct.id = cv.contact_id WHERE cv.id = $1', [p.conversationId])
      ).rows[0]?.name as string | null | undefined;
      return { rows, name };
    });
    const history: HistoryRow[] = ctx.rows.map((r) => ({
      role: r.direction === 'in' ? 'user' : 'assistant',
      text: messageToText(r.content),
    }));
    return this.answer({ tenantId: p.tenantId, settings, history, question: p.text, conversationId: p.conversationId, extraInstructions: p.extraInstructions, contactName: ctx.name });
  }

  /** رد تجريبي بدون محادثة (لوحة التجربة في الإعدادات) */
  async playground(tenantId: string, question: string) {
    const settings = await this.getSettings(tenantId);
    return this.answer({ tenantId, settings: { ...settings, enabled: true }, history: [{ role: 'user', text: question }], question });
  }

  private fail(settings: AiSettings, reason: string, handoff = false): AnswerResult {
    return { text: settings.fallback_message, handoff, failed: true, sources: [], reason };
  }

  async answer(p: {
    tenantId: string;
    settings: AiSettings;
    history: HistoryRow[];
    question: string;
    conversationId?: string;
    extraInstructions?: string;
    contactName?: string | null;
  }): Promise<AnswerResult> {
    const { tenantId, settings } = p;
    if (!settings.enabled) return this.fail(settings, 'ai_disabled');
    if (!this.llm) return this.fail(settings, 'ai_not_configured');

    const messages = toChatMessages(p.history, settings.max_history);
    if (!messages.length) return this.fail(settings, 'empty_history');
    const period = periodStart(new Date());
    const reservation = await this.reserveReply(tenantId, period, p.conversationId);
    if (!reservation) {
      return this.fail(settings, 'credits_exhausted', settings.handoff_enabled);
    }

    let docs: RetrievedChunk[] = [];
    try {
      docs = await this.knowledge.search(tenantId, p.question, 6);
    } catch (e) {
      this.log.warn(`Retrieval failed, answering without documents: ${(e as Error).message}`);
    }

    let res: Awaited<ReturnType<LlmProvider['chat']>>;
    try {
      const request: LlmRequest = {
        system: buildSystemPrompt({
          businessName: settings.business_name,
          instructions: settings.instructions,
          extraInstructions: p.extraInstructions,
          language: settings.language,
          tone: settings.tone,
          handoffEnabled: settings.handoff_enabled,
          docs: docs.map((d) => ({ title: d.title, content: d.content })),
          contactName: p.contactName,
        }),
        messages,
        maxTokens: 600,
        temperature: settings.temperature,
        tools: settings.handoff_enabled ? [HANDOFF_TOOL] : undefined,
      };
      const inputTokens = await this.llm.countInputTokens(request);
      if (!(await this.reserveTokens(tenantId, reservation, inputTokens, request.maxTokens))) {
        await this.releaseReply(tenantId, reservation);
        return this.fail(settings, 'token_budget_exhausted', settings.handoff_enabled);
      }
      res = await this.llm.chat(request);
    } catch (error) {
      this.log.error(`LLM call failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
      await this.releaseReply(tenantId, reservation).catch(() => this.log.warn('Could not release AI credit'));
      return this.fail(settings, 'provider_error');
    }

    const handoff = settings.handoff_enabled && res.toolCalls.some((tool) => tool.name === 'handoff_to_human');
    const text = res.text.trim() || (handoff ? settings.handoff_message : '');
    try {
      if (!(await this.completeReply(tenantId, reservation, res.inputTokens, res.outputTokens, Boolean(text)))) {
        return this.fail(settings, 'reservation_expired', settings.handoff_enabled);
      }
    } catch {
      this.log.warn('Could not finalize AI reservation');
      return this.fail(settings, 'usage_error', settings.handoff_enabled);
    }
    if (!text) return this.fail(settings, 'empty_reply', settings.handoff_enabled);
    const sources = [...new Set(docs.map((document) => document.title))].map((title) => ({ title }));
    return { text: text.slice(0, 3500), handoff, failed: false, sources };
  }
}
