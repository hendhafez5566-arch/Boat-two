import { env } from '../config/env';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AiService } from '../ai/ai.service';
import { AssignmentService } from '../inbox/assignment.service';
import { DatabaseService } from '../database/database.service';
import { MessageContent } from '../messaging/message-content';
import { MessageReceivedEvent, MessagingService } from '../messaging/messaging.service';
import {
  EngineDeps,
  EngineResult,
  FlowCandidate,
  FlowContext,
  FlowEngine,
  FlowGraph,
  FlowState,
  matchFlow,
  newState,
} from './engine';
import { safeHttpRequest } from './http-safe';

const REPLY_WAIT_HOURS = 24;

interface Loaded {
  tenantId: string;
  conversationId: string;
  contactId: string;
  channelId: string;
  inboundMessageId?: string;
  ctx: Pick<FlowContext, 'contact' | 'channel'>;
}

interface Conv {
  handled_by: string;
  status: string;
  channel_id: string;
  contact_id: string;
  channel_type: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  attributes: Record<string, unknown>;
}

interface SessionRow {
  id: string;
  flow_id: string;
  version_id: string;
  expires_at: Date | null;
  wait_kind: string | null;
  state: FlowState;
}

interface FlowCandidateRow {
  flow_id: string;
  version_id: string;
  priority: number;
  triggers: FlowCandidate['triggers'];
  channel_ids: string[];
  graph: FlowGraph;
}

type LoadedState =
  | { kind: 'session'; conv: Conv; session: SessionRow; graph: FlowGraph }
  | { kind: 'flow'; conv: Conv; cands: FlowCandidateRow[]; isFirst: boolean; ran: Set<string> };

@Injectable()
export class FlowRuntimeService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(FlowRuntimeService.name);
  private readonly chains = new Map<string, Promise<void>>();
  private timer?: NodeJS.Timeout;
  private stopping = false;
  private running?: Promise<void>;

  constructor(
    private readonly db: DatabaseService,
    private readonly messaging: MessagingService,
    private readonly events: EventEmitter2,
    private readonly ai: AiService,
    private readonly assignment: AssignmentService,
    private readonly redis: RedisService,
  ) {}

  onModuleInit() {
    if (env.RESTORE_REHEARSAL === '1') return;
    this.timer = setInterval(() => {
      this.running ??= this.tick().finally(() => { this.running = undefined; });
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

  /** يضمن معالجة رسائل نفس المحادثة بالترتيب (نسخة واحدة من السيرفر؛ عند التوسّع نستبدله بقفل Redis) */
  private serial(key: string, fn: () => Promise<void>): Promise<void> {
    if (this.redis.configured) return this.redis.serial(key, fn);
    const prev = this.chains.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.chains.set(key, tail);
    void tail.then(() => {
      if (this.chains.get(key) === tail) this.chains.delete(key);
    });
    return next;
  }

  // ------------------------------------------------------------------ inbound

  private async drainMessageJobs() {
    const jobs = await this.db.query<{ tenant_id: string; id: string }>('SELECT * FROM public.messaging_flow_jobs(20)');
    for (const job of jobs.rows) {
      if (this.stopping) return;
      try {
        const { rows: [message] } = await this.db.withTenant(job.tenant_id, (client) => client.query<MessageReceivedEvent>(`
          SELECT m.tenant_id AS "tenantId", m.id AS "messageId", m.conversation_id AS "conversationId",
            m.channel_id AS "channelId", cv.contact_id AS "contactId", ch.type AS "channelType",
            cv.handled_by AS "handledBy", m.content
          FROM messages AS m JOIN conversations AS cv ON cv.id = m.conversation_id
          JOIN channels AS ch ON ch.id = m.channel_id WHERE m.id = $1 AND m.flow_pending
        `, [job.id]));
        if (!message) continue;
        await this.serial(message.conversationId, async () => {
          const pending = await this.db.withTenant(job.tenant_id, (client) =>
            client.query('SELECT id FROM messages WHERE id = $1 AND flow_pending AND flow_available_at <= now()', [job.id]));
          if (!pending.rowCount) return;
          try {
            await this.handleMessage(message);
          } catch (error) {
            const diagnostic = error instanceof Error ? error.message.slice(0, 500) : 'Flow processing failed';
            await this.db.withTenant(job.tenant_id, (client) => client.query(`
              UPDATE messages SET flow_attempts = flow_attempts + 1,
                flow_pending = flow_attempts + 1 < 6,
                flow_available_at = now() + (power(2, LEAST(flow_attempts + 1, 8)) * interval '1 second'),
                error = $2
              WHERE id = $1 AND flow_pending
            `, [job.id, diagnostic]));
            return;
          }
          await this.db.withTenant(job.tenant_id, (client) =>
            client.query('UPDATE messages SET flow_pending = false, error = NULL WHERE id = $1', [job.id]));
        });
      } catch (error: unknown) {
        this.log.error(`Flow job ${job.id}: ${error instanceof Error ? error.message : 'processing failed'}`);
      }
    }
  }

  private async loadConversation(c: import('pg').PoolClient, conversationId: string): Promise<Conv | undefined> {
    const r = await c.query<Conv>(
      `SELECT cv.handled_by, cv.status, cv.channel_id, cv.contact_id, ch.type AS channel_type,
              ct.name, ct.phone, ct.email, ct.attributes
       FROM conversations cv
       JOIN channels ch ON ch.id = cv.channel_id
       JOIN contacts ct ON ct.id = cv.contact_id
       WHERE cv.id = $1`,
      [conversationId],
    );
    return r.rows[0];
  }

  private async handleMessage(e: MessageReceivedEvent) {
    const text = e.content.reply?.title ?? e.content.text ?? e.content.media?.caption ?? '';
    const replyId = e.content.reply?.id;

    const loaded = await this.db.withTenant<LoadedState | null>(e.tenantId, async (c) => {
      const conv = await this.loadConversation(c, e.conversationId);
      if (!conv || conv.handled_by !== 'bot' || conv.status === 'closed') return null;

      let session: SessionRow | undefined = (
        await c.query<SessionRow>("SELECT * FROM flow_sessions WHERE conversation_id = $1 AND status = 'waiting'", [e.conversationId])
      ).rows[0];
      if (session?.expires_at && new Date(session.expires_at) < new Date()) {
        await c.query("UPDATE flow_sessions SET status = 'expired', updated_at = now() WHERE id = $1", [session.id]);
        session = undefined;
      }
      if (session?.wait_kind === 'delay') return null; // الـ flow في مرحلة انتظار زمني

      if (session) {
        const g = (await c.query<{ graph: FlowGraph }>('SELECT graph FROM flow_versions WHERE id = $1', [session.version_id])).rows[0];
        return { kind: 'session', conv, session, graph: g.graph };
      }

      const cands = (
        await c.query<FlowCandidateRow>(
          `SELECT f.id AS flow_id, fv.id AS version_id, f.priority, fv.triggers, fv.channel_ids, fv.graph
           FROM flows f JOIN flow_versions fv ON fv.id = f.published_version_id
           WHERE f.status = 'published' ORDER BY f.priority DESC, f.created_at`,
        )
      ).rows;
      const inbound = (
        await c.query("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND direction = 'in' AND seq <= (SELECT seq FROM messages WHERE id = $2)", [e.conversationId, e.messageId])
      ).rows[0].n;
      const ran = (await c.query('SELECT DISTINCT flow_id FROM flow_sessions WHERE conversation_id = $1', [e.conversationId])).rows;
      return { kind: 'flow', conv, cands, isFirst: inbound <= 1, ran: new Set<string>(ran.map((r) => r.flow_id)) };
    });
    if (!loaded) return;

    const ctx: FlowContext = {
      contact: {
        id: loaded.conv.contact_id,
        name: loaded.conv.name,
        phone: loaded.conv.phone,
        email: loaded.conv.email,
        attributes: { ...(loaded.conv.attributes ?? {}) },
      },
      channel: { id: loaded.conv.channel_id, type: loaded.conv.channel_type },
      lastMessage: { text, replyId },
    };
    const base: Loaded = {
      tenantId: e.tenantId,
      inboundMessageId: e.messageId,
      conversationId: e.conversationId,
      contactId: loaded.conv.contact_id,
      channelId: loaded.conv.channel_id,
      ctx,
    };

    if (loaded.kind === 'session') {
      const pending: MessageContent[] = [];
      const engine = new FlowEngine(loaded.graph, this.makeDeps(base, pending));
      const result = await engine.resume(ctx, loaded.session.state);
      await this.saveSession(base, { existingId: loaded.session.id, flowId: loaded.session.flow_id, versionId: loaded.session.version_id, result }, pending);
      return;
    }

    const { cands } = loaded;
    const match = matchFlow(
      cands.map((x) => ({ flowId: x.flow_id, versionId: x.version_id, priority: x.priority, triggers: x.triggers, channelIds: x.channel_ids })),
      {
        text,
        replyId,
        channelId: loaded.conv.channel_id,
        isFirstMessage: loaded.isFirst,
        alreadyRunFlowIds: loaded.ran,
      },
    );
    if (!match) {
      await this.autoReply(base, text);
      return;
    }

    const candidate = cands.find((x) => x.version_id === match.versionId);
    if (!candidate) throw new Error('Matched flow version is missing');
    const pending: MessageContent[] = [];
    const engine = new FlowEngine(candidate.graph, this.makeDeps(base, pending));
    const result = await engine.start(ctx, newState());
    await this.saveSession(base, { flowId: match.flowId, versionId: match.versionId, result }, pending);
  }

  /** لا يوجد سيناريو مناسب: لو "الرد التلقائي بالذكاء الاصطناعي" مفعّل يجيب الـ AI مباشرة من قاعدة المعرفة */
  private async autoReply(b: Loaded, text: string) {
    if (!text.trim()) return;
    const settings = await this.ai.getSettings(b.tenantId);
    if (!settings.enabled || !settings.auto_reply) return;
    const deps = this.makeDeps(b);
    const r = await this.ai.replyInConversation({ tenantId: b.tenantId, conversationId: b.conversationId, text });
    if (r.reason && r.failed) this.log.warn(`AI auto-reply fallback (${r.reason}) for conversation ${b.conversationId}`);
    if (r.text) {
      const message = { tenantId: b.tenantId, conversationId: b.conversationId, content: { text: r.text }, senderType: 'bot' as const };
      const queued = await this.db.withTenant(b.tenantId, async (client) => {
        const item = await this.messaging.enqueueOutbound(client, message, true);
        await client.query('UPDATE messages SET flow_pending = false, error = NULL WHERE id = $1', [b.inboundMessageId]);
        return item;
      });
      this.messaging.publishOutbound(message, queued);
    }
    if (r.handoff) await deps.handoff({});
  }

  // ------------------------------------------------------------------ delays

  private async tick() {
    try {
      await this.drainMessageJobs();
      if (this.stopping) return;
      const r = await this.db.query<{ id: string; tenant_id: string; conversation_id: string }>(
        'SELECT * FROM flow_claim_due_sessions($1)',
        [20],
      );
      await Promise.all(
        r.rows.map((row) =>
          this.serial(row.conversation_id, () => this.resumeDelay(row.tenant_id, row.id)).catch((err) =>
            this.log.error(`Delay resume failed: ${(err as Error).message}`),
          ),
        ),
      );
    } catch (err) {
      this.log.error(`Scheduler tick failed: ${(err as Error).message}`);
    }
  }

  private async resumeDelay(tenantId: string, sessionId: string) {
    const loaded = await this.db.withTenant(tenantId, async (c) => {
      const session = (
        await c.query("SELECT * FROM flow_sessions WHERE id = $1 AND status = 'waiting' AND wait_kind = 'delay'", [sessionId])
      ).rows[0];
      if (!session) return null;
      const conv = await this.loadConversation(c, session.conversation_id);
      if (!conv || conv.handled_by !== 'bot' || conv.status === 'closed') {
        await c.query("UPDATE flow_sessions SET status = 'handed_off', updated_at = now() WHERE id = $1", [sessionId]);
        return null;
      }
      const g = (await c.query('SELECT graph FROM flow_versions WHERE id = $1', [session.version_id])).rows[0];
      return { session, conv, graph: g.graph as FlowGraph };
    });
    if (!loaded) return;

    const ctx: FlowContext = {
      contact: {
        id: loaded.conv.contact_id,
        name: loaded.conv.name,
        phone: loaded.conv.phone,
        email: loaded.conv.email,
        attributes: { ...(loaded.conv.attributes ?? {}) },
      },
      channel: { id: loaded.conv.channel_id, type: loaded.conv.channel_type },
      lastMessage: { text: '' },
    };
    const base: Loaded = {
      tenantId,
      conversationId: loaded.session.conversation_id,
      contactId: loaded.conv.contact_id,
      channelId: loaded.conv.channel_id,
      ctx,
    };
    const pending: MessageContent[] = [];
    const engine = new FlowEngine(loaded.graph, this.makeDeps(base, pending));
    const result = await engine.resumeDelay(ctx, loaded.session.state as FlowState);
    await this.saveSession(base, { existingId: sessionId, flowId: loaded.session.flow_id, versionId: loaded.session.version_id, result }, pending);
  }

  // ------------------------------------------------------------------ plumbing

  private makeDeps(b: Loaded, pending?: MessageContent[]): EngineDeps {
    return {
      ai: async (req) => {
        const r = await this.ai.replyInConversation({
          tenantId: b.tenantId,
          conversationId: b.conversationId,
          text: req.text,
          extraInstructions: req.instructions,
        });
        return { text: r.text, handoff: r.handoff, failed: r.failed };
      },
      send: async (content) => {
        if (pending) {
          pending.push(content as MessageContent);
          return;
        }
        await this.messaging.sendOutbound({
          tenantId: b.tenantId, conversationId: b.conversationId,
          content: content as MessageContent, senderType: 'bot',
        });
      },
      http: (spec) => safeHttpRequest(spec),
      setContactAttribute: async (key, value) => {
        const json = JSON.stringify(value ?? null);
        if (json.length > 2000) throw new Error('Attribute value too large');
        await this.db.withTenant(b.tenantId, (c) =>
          c.query(
            "UPDATE contacts SET attributes = attributes || jsonb_build_object($2::text, $3::jsonb) WHERE id = $1",
            [b.contactId, key, json],
          ),
        );
      },
      handoff: async ({ assignTo }) => {
        await this.db.withTenant(b.tenantId, async (c) => {
          if (assignTo) {
            const ok = await c.query('SELECT 1 FROM memberships WHERE user_id = $1', [assignTo]);
            if (!ok.rowCount) assignTo = undefined;
          }
          await c.query(
            "UPDATE conversations SET handled_by = 'human', status = 'open', assigned_to = COALESCE($2::uuid, assigned_to) WHERE id = $1",
            [b.conversationId, assignTo ?? null],
          );
          await c.query(
            `INSERT INTO messages (tenant_id, conversation_id, channel_id, direction, sender_type, type, content, status, is_internal)
             SELECT tenant_id, id, channel_id, 'out', 'system', 'event', $2::jsonb, 'sent', true FROM conversations WHERE id = $1`,
            [b.conversationId, JSON.stringify({ event: 'handoff', assignedTo: assignTo ?? null })],
          );
        });
        if (!assignTo) await this.assignment.autoAssignIfEnabled(b.tenantId, b.conversationId).catch(() => null);
        this.events.emit('conversation.handoff', { tenantId: b.tenantId, conversationId: b.conversationId });
      },
      closeConversation: async () => {
        await this.db.withTenant(b.tenantId, (c) =>
          c.query("UPDATE conversations SET status = 'closed' WHERE id = $1", [b.conversationId]),
        );
      },
      now: () => new Date(),
      random: Math.random,
    };
  }

  private async saveSession(
    b: Loaded,
    p: { existingId?: string; flowId: string; versionId: string; result: EngineResult },
    pending: MessageContent[],
  ) {
    const { result } = p;
    if (result.status === 'error') this.log.warn(`Flow ${p.flowId} errored: ${result.error}`);
    const waitKind = result.status === 'waiting' ? (result.waitKind ?? null) : null;
    const waitUntil = waitKind === 'delay' ? (result.waitUntil ?? null) : null;
    const expiresIn = waitKind && waitKind !== 'delay' ? REPLY_WAIT_HOURS : null;

    const committed = await this.db.withTenant(b.tenantId, async (c) => {
      if (p.existingId) {
        await c.query(
          `UPDATE flow_sessions SET status = $2, state = $3, wait_kind = $4, wait_until = $5,
             expires_at = CASE WHEN $6::int IS NULL THEN NULL ELSE now() + ($6::int || ' hours')::interval END,
             lease_until = NULL, error = $7, updated_at = now()
           WHERE id = $1`,
          [p.existingId, result.status, JSON.stringify(result.state), waitKind, waitUntil, expiresIn, result.error ?? null],
        );
      } else {
        await c.query(
          `INSERT INTO flow_sessions (tenant_id, flow_id, version_id, conversation_id, contact_id, status, state, wait_kind, wait_until, expires_at, error)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
                   CASE WHEN $10::int IS NULL THEN NULL ELSE now() + ($10::int || ' hours')::interval END, $11)`,
          [b.tenantId, p.flowId, p.versionId, b.conversationId, b.contactId, result.status, JSON.stringify(result.state), waitKind, waitUntil, expiresIn, result.error ?? null],
        );
      }
      if (b.inboundMessageId) {
        const result = await c.query('UPDATE messages SET flow_pending = false, error = NULL WHERE id = $1 AND flow_pending', [b.inboundMessageId]);
        if (!result.rowCount) throw new Error('Inbound message already processed');
      }
      const queued = [];
      for (const content of pending) {
        const message = { tenantId: b.tenantId, conversationId: b.conversationId, content, senderType: 'bot' as const };
        queued.push({ message, result: await this.messaging.enqueueOutbound(c, message, true) });
      }
      return queued;
    });
    for (const { message, result } of committed) this.messaging.publishOutbound(message, result);
  }
}
