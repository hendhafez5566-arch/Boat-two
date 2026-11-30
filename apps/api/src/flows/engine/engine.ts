import { advanceConversationCheckout, beginConversationCheckout, checkoutPromptContent, checkoutReply } from './conversation-checkout';
import { checkoutSchema } from '../../commerce/checkout';
import { boundedRegexTest, RegexBudget } from './bounded-regex';
import { randomUUID } from 'node:crypto';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { evaluateRule, Operands } from './conditions';
import { isOpenNow, nextOpening } from './hours';
import { isAllowedSheetHost, lookupRow, parseCsv, parseSheetUrl } from './sheet';
import {
  getPath,
  interpolate,
  interpolateValue,
  normalizeDigits,
  normalizeText,
  Resolver,
} from './text';
import {
  EngineDeps,
  EngineResult,
  FlowContext,
  FlowGraph,
  FlowNode,
  FlowState,
  HttpRequestSpec,
  MAX_HTTP_PER_RUN,
  MAX_STEPS_PER_RUN,
  MAX_TOTAL_STEPS,
  OutContent,
  optionsOf,
  ButtonAction,
} from './types';

type Outcome =
  | { kind: 'goto'; handle: string }
  | { kind: 'wait' }
  | { kind: 'end'; status: 'completed' | 'handed_off' };

const UNIT_SECONDS: Record<string, number> = { seconds: 1, minutes: 60, hours: 3600, days: 86400 };
const MAX_DELAY_SECONDS = 7 * 86400;

class RunError extends Error {}

export class FlowEngine {
  private readonly nodes: Map<string, FlowNode>;
  private httpCalls = 0;
  // Shared across question validation and branches in this engine invocation.
  private readonly regexBudget: RegexBudget = { remainingMs: 100 };
  private deliveryReady?: string;

  constructor(
    private readonly graph: FlowGraph,
    private readonly deps: EngineDeps,
  ) {
    this.nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  }

  /** بدء flow جديد من عقدة البداية */
  async start(ctx: FlowContext, state: FlowState): Promise<EngineResult> {
    for (const [key, value] of Object.entries(this.graph.policy?.initialVars ?? {}))
      if (state.vars[key] === undefined) state.vars[key] = value;
    if (ctx.lastMessage.order) state.vars.order = ctx.lastMessage.order;
    try {
      const paused = await this.outsideHours(ctx, state, true);
      if (paused) return paused;
      if (this.graph.policy?.startMessage)
        await this.send({
          text: interpolate(this.graph.policy.startMessage, this.resolver(ctx, state)),
        });
      return this.run(ctx, state, this.graph.startNodeId);
    } catch (e) {
      return this.finish('error', state, (e as Error).message);
    }
  }

  /** رد من العميل أثناء انتظار الـ flow لإجابة أو اختيار */
  async resume(ctx: FlowContext, state: FlowState): Promise<EngineResult> {
    if (state.offHours && this.graph.policy?.businessHours?.offHoursGraph)
      return new FlowEngine(this.graph.policy.businessHours.offHoursGraph, this.deps).resume(
        ctx,
        state,
      );
    if (ctx.lastMessage.order) state.vars.order = ctx.lastMessage.order;
    const w = state.waiting;
    if (!w || w.kind === 'delay')
      return this.finish('error', state, 'Flow is not waiting for a reply');
    const node = this.nodes.get(w.nodeId);
    if (!node) return this.finish('error', state, `Node ${w.nodeId} not found`);

    try {
      const paused = await this.outsideHours(ctx, state, false);
      if (paused) return paused;
      if (w.kind === 'choice') return await this.resumeChoice(node, ctx, state);
      if (w.kind === 'answer') return await this.resumeAnswer(node, ctx, state);
      return await this.resumeAi(node, ctx, state);
    } catch (e) {
      return this.finish('error', state, (e as Error).message);
    }
  }

  /** انتهاء مهلة عقدة delay */
  async resumeDelay(ctx: FlowContext, state: FlowState): Promise<EngineResult> {
    if (state.offHours && this.graph.policy?.businessHours?.offHoursGraph)
      return new FlowEngine(this.graph.policy.businessHours.offHoursGraph, this.deps).resumeDelay(
        ctx,
        state,
      );
    try {
      const w = state.waiting;
      if (!w || w.kind !== 'delay')
        return Promise.resolve(this.finish('error', state, 'Flow is not in a delay'));
      const node = this.nodes.get(w.nodeId);
      const paused = await this.outsideHours(ctx, state, !!w.startPending);
      if (paused) return paused;
      state.waiting = null;
      if (w.deliveryPending) this.deliveryReady = w.nodeId;
      return w.startPending
        ? this.start(ctx, state)
        : this.run(ctx, state, w.deliveryPending ? w.nodeId : (node?.edges.next ?? null));
    } catch (e) {
      return this.finish('error', state, (e as Error).message);
    }
  }

  private async outsideHours(
    ctx: FlowContext,
    state: FlowState,
    start: boolean,
  ): Promise<EngineResult | null> {
    const hours = this.graph.policy?.businessHours;
    if (!hours?.enabled || isOpenNow(this.deps.now(), hours.timezone, hours.schedule)) return null;
    if (hours.offHoursGraph) {
      state.offHours = true;
      return new FlowEngine(hours.offHoursGraph, this.deps).start(ctx, state);
    }
    if (start || state.waiting?.kind === 'delay') {
      const next = nextOpening(this.deps.now(), hours.timezone, hours.schedule);
      if (!next) return this.finish('error', state, 'No business opening within eight days');
      if (start)
        state.waiting = {
          nodeId: this.graph.startNodeId,
          kind: 'delay',
          retries: 0,
          startPending: true,
          until: next.toISOString(),
        };
      else if (state.waiting) state.waiting.until = next.toISOString();
    }
    if (hours.offHoursText && ctx.lastMessage.text)
      await this.send({ text: interpolate(hours.offHoursText, this.resolver(ctx, state)) });
    return this.finish('waiting', state);
  }

  // ---------------------------------------------------------------- loop

  private finish(status: EngineResult['status'], state: FlowState, error?: string): EngineResult {
    const r: EngineResult = { status, state };
    if (error) r.error = error;
    if (status === 'waiting' && state.waiting) {
      r.waitKind = state.waiting.kind;
      if (state.waiting.until) r.waitUntil = new Date(state.waiting.until);
    }
    return r;
  }

  private async run(
    ctx: FlowContext,
    state: FlowState,
    from: string | null,
  ): Promise<EngineResult> {
    let nodeId = from;
    let steps = 0;
    this.httpCalls = 0;
    try {
      while (nodeId) {
        if (++steps > MAX_STEPS_PER_RUN || ++state.totalSteps > MAX_TOTAL_STEPS) {
          throw new RunError('Flow exceeded the maximum number of steps (possible loop)');
        }
        const node = this.nodes.get(nodeId);
        if (!node) throw new RunError(`Node ${nodeId} not found`);
        const out = await this.exec(node, ctx, state);
        if (out.kind === 'wait') return this.finish('waiting', state);
        if (out.kind === 'end') return this.finish(out.status, state);
        nodeId = node.edges[out.handle] ?? null;
      }
      state.waiting = null;
      return this.finish('completed', state);
    } catch (e) {
      return this.finish('error', state, (e as Error).message);
    }
  }

  // ---------------------------------------------------------------- helpers

  private clearMappedOutputs(mappings: { variable?: string }[] | undefined, state: FlowState) {
    for (const mapping of mappings ?? [])
      if (mapping.variable && /^[A-Za-z_][\w]{0,40}$/.test(mapping.variable))
        delete state.vars[mapping.variable];
  }

  private resolver(ctx: FlowContext, state: FlowState): Resolver {
    return (path: string) => {
      if (path.startsWith('contact.')) {
        const rest = path.slice(8);
        if (rest.startsWith('attr.')) return getPath(ctx.contact.attributes, rest.slice(5));
        if (rest.startsWith('attributes.')) return getPath(ctx.contact.attributes, rest.slice(11));
        return (['name', 'phone', 'email'] as const).includes(rest as never)
          ? (ctx.contact as any)[rest]
          : undefined;
      }
      if (path === 'channel.type') return ctx.channel.type;
      if (path === 'last_message.text') return ctx.lastMessage.text;
      return getPath(state.vars, path);
    };
  }

  private operands(ctx: FlowContext, state: FlowState): Operands {
    return {
      regexBudget: this.regexBudget,
      vars: state.vars,
      contact: ctx.contact,
      channelType: ctx.channel.type,
      lastText: ctx.lastMessage.text,
      resolve: this.resolver(ctx, state),
    };
  }

  private curNode?: string;
  private send(content: OutContent) {
    return this.deps.send(content, { nodeId: this.curNode });
  }

  private buildContent(d: Record<string, any>, ctx: FlowContext, state: FlowState): OutContent {
    const r = this.resolver(ctx, state);
    const c: OutContent = {};
    if (d.delivery?.typingSeconds)
      c.typingSeconds = Math.min(5, Math.max(0, Number(d.delivery.typingSeconds) || 0));
    if (d.header?.type === 'text')
      c.header = { type: 'text', text: interpolate(String(d.header.text), r) };
    if (d.header?.type === 'image')
      c.header = { type: 'image', url: interpolate(String(d.header.url), r) };
    if (d.footer) c.footer = interpolate(String(d.footer), r);
    if (d.text) c.text = interpolate(String(d.text), r);
    if (d.media?.url) {
      c.media = {
        kind: d.media.kind,
        url: interpolate(String(d.media.url), r),
        ...(d.media.caption ? { caption: interpolate(String(d.media.caption), r) } : {}),
        ...(d.media.filename ? { filename: d.media.filename } : {}),
      };
    }
    // Action configuration is private: only provider-supported fields leave the engine.
    if (d.buttons?.length) c.buttons = d.buttons.map((b: any) => ({ id: b.id, title: b.title }));
    if (d.list?.sections?.length)
      c.list = {
        buttonText: d.list.buttonText,
        sections: d.list.sections.map((s: any) => ({
          ...(s.title ? { title: s.title } : {}),
          rows: s.rows.map((b: any) => ({
            id: b.id,
            title: b.title,
            ...(b.description ? { description: b.description } : {}),
          })),
        })),
      };
    return c;
  }

  private sheetGet(url: string) {
    if (++this.httpCalls > MAX_HTTP_PER_RUN)
      throw new RunError('Too many HTTP requests in one run');
    return this.deps.http({
      method: 'GET',
      url,
      headers: { Accept: 'text/csv' },
      timeoutMs: 10000,
    });
  }

  private replyText(ctx: FlowContext): string {
    return ctx.lastMessage.text ?? '';
  }

  // ---------------------------------------------------------------- resume

  private async resumeChoice(
    node: FlowNode,
    ctx: FlowContext,
    state: FlowState,
  ): Promise<EngineResult> {
    this.curNode = node.id;
    const d = node.data;
    const opts = optionsOf(d);
    const { replyId } = ctx.lastMessage;
    const text = this.replyText(ctx);
    const chosen =
      opts.find((o) => replyId !== undefined && o.id === replyId) ??
      opts.find((o) => normalizeText(o.title) === normalizeText(text));

    if (chosen) {
      if (d.saveReplyAs) {
        state.vars[d.saveReplyAs] = chosen.title;
        state.vars[`${d.saveReplyAs}_id`] = chosen.id;
      }
      const handedOff = await this.executeActions(
        chosen.actions,
        `${node.id}:option:${chosen.id}`,
        ctx,
        state,
      );
      state.waiting = null;
      if (handedOff) return this.finish('handed_off', state);
      return this.run(ctx, state, node.edges[`option:${chosen.id}`] ?? null);
    }

    if (node.edges.fallback) {
      if (d.saveReplyAs) state.vars[d.saveReplyAs] = text;
      state.waiting = null;
      return this.run(ctx, state, node.edges.fallback);
    }

    const retries = (state.waiting?.retries ?? 0) + 1;
    if (retries > (d.maxRetries ?? 2)) {
      state.waiting = null;
      return this.finish('completed', state);
    }
    state.waiting = { nodeId: node.id, kind: 'choice', retries };
    await this.send(
      this.buildContent({ ...d, text: this.graph.policy?.noMatchText || d.text }, ctx, state),
    );
    return this.finish('waiting', state);
  }

  private async executeActions(
    actions: ButtonAction[] | undefined,
    occurrence: string,
    ctx: FlowContext,
    state: FlowState,
  ) {
    if (!actions?.length) return false;
    if (!this.deps.executeButtonAction) throw new RunError('Button action executor unavailable');
    if (actions.length > 20) throw new RunError('Too many button actions');
    let handedOff = false;
    for (const [index, raw] of actions.entries()) {
      const resolve = this.resolver(ctx, state);
      const action =
        raw.type === 'set_field'
          ? { ...raw, value: interpolate(raw.value, resolve) }
          : raw.type === 'webhook'
            ? { ...raw, body: interpolate(raw.body, resolve) }
            : raw.type === 'integration'
              ? { ...raw, payload: interpolate(raw.payload, resolve, 'json') }
              : raw;
      await this.deps.executeButtonAction(action, `${occurrence}:${index}`);
      if (action.type === 'set_field') ctx.contact.attributes[action.key] = action.value;
      if (action.type === 'tag')
        ctx.contact.tags = [...new Set([...(ctx.contact.tags ?? []), ...action.add])].filter(
          (t) => !action.remove.includes(t),
        );
      if (action.type === 'assign') handedOff = true;
    }
    return handedOff;
  }

  /** يرسل سؤال user_input رقم step: أزرار (≤3 اختيارات) أو قائمة (حتى 10) أو نص */
  private async askUserInput(node: FlowNode, ctx: FlowContext, state: FlowState, step: number) {
    const q = node.data.questions[step];
    const o: { id: string; title: string }[] = [
      ...(q.kind === 'choice' ? (q.options ?? []) : []),
      ...(q.allowSkip ? [{ id: `__boat_skip:${q.id}`, title: q.skipText || '/skip' }] : []),
    ];
    const content = this.buildContent(
      {
        text: q.text,
        ...(o.length && o.length <= 3 ? { buttons: o } : {}),
        ...(o.length > 3
          ? {
              list: {
                buttonText: q.buttonText || 'اختر',
                sections: [{ rows: o.map((x) => ({ id: x.id, title: x.title })) }],
              },
            }
          : {}),
      },
      ctx,
      state,
    );
    await this.send(content);
    state.waiting = { nodeId: node.id, kind: 'answer', retries: state.waiting?.retries ?? 0, step };
  }

  private async resumeUserInput(
    node: FlowNode,
    ctx: FlowContext,
    state: FlowState,
  ): Promise<EngineResult> {
    this.curNode = node.id;
    const qs: any[] = node.data.questions ?? [];
    const step = state.waiting?.step ?? 0;
    const q = qs[step];
    if (!q) {
      state.waiting = null;
      return this.finish('completed', state);
    }
    const text = this.replyText(ctx);
    const skipped =
      q.allowSkip &&
      (ctx.lastMessage.replyId === `__boat_skip:${q.id}` ||
        normalizeText(text) === normalizeText(q.skipText || '/skip'));
    let value: string | number | undefined;
    if (q.kind === 'choice') {
      const { replyId } = ctx.lastMessage;
      const o: { id: string; title: string }[] = q.options ?? [];
      const hit =
        o.find((x) => replyId !== undefined && x.id === replyId) ??
        o.find((x) => normalizeText(x.title) === normalizeText(text));
      if (hit) {
        value = hit.title;
        state.vars[`${q.saveAs}_id`] = hit.id;
      }
    } else {
      const parsed = parseAnswer(text, q.kind, undefined, ctx.lastMessage.media);
      if (parsed.ok) value = parsed.value;
    }

    if (value === undefined && !skipped) {
      const retries = (state.waiting?.retries ?? 0) + 1;
      if (retries > (q.retries ?? 2)) {
        state.waiting = null;
        return this.finish('completed', state);
      }
      state.waiting = { nodeId: node.id, kind: 'answer', retries, step };
      if (q.errorText)
        await this.send({ text: interpolate(String(q.errorText), this.resolver(ctx, state)) });
      return this.askAgain(node, ctx, state, step);
    }

    if (!skipped) {
      state.vars[q.saveAs] = value;
      if (q.saveToSystem) {
        if (!this.deps.setContactField) throw new RunError('System field writer unavailable');
        await this.deps.setContactField(q.saveToSystem, String(value));
        (ctx.contact as any)[q.saveToSystem] = String(value);
      } else {
        await this.deps.setContactAttribute(q.saveAs, value);
        ctx.contact.attributes[q.saveAs] = value;
      }
    } else state.vars[`${q.saveAs}_skipped`] = true;
    if (step + 1 < qs.length) {
      state.waiting = { nodeId: node.id, kind: 'answer', retries: 0, step: step + 1 };
      await this.askUserInput(node, ctx, state, step + 1);
      return this.finish('waiting', state);
    }
    state.waiting = null;
    const handedOff = await this.executeActions(
      node.data.completionActions,
      `${node.id}:complete`,
      ctx,
      state,
    );
    const done = interpolate(String(node.data.doneText ?? ''), this.resolver(ctx, state)).trim();
    if (done) await this.send({ text: done });
    if (handedOff) return this.finish('handed_off', state);
    return this.run(ctx, state, node.edges.next ?? null);
  }

  private async askAgain(
    node: FlowNode,
    ctx: FlowContext,
    state: FlowState,
    step: number,
  ): Promise<EngineResult> {
    await this.askUserInput(node, ctx, state, step);
    return this.finish('waiting', state);
  }

  private async resumeAnswer(
    node: FlowNode,
    ctx: FlowContext,
    state: FlowState,
  ): Promise<EngineResult> {
    if (node.type === 'catalog') {
      if (state.waiting?.checkout && this.deps.quoteCheckout && this.deps.saveCheckout) {
        const checkout = state.waiting.checkout;
        const reply = checkoutReply(checkout, ctx.channel.type, ctx.lastMessage.replyId, this.replyText(ctx));
        if (reply === null) {
          await this.send(checkoutPromptContent(checkout, ctx.channel.type));
          return this.finish('waiting', state);
        }
        const result = await advanceConversationCheckout(checkout, reply, {
          quote: this.deps.quoteCheckout,
          save: this.deps.saveCheckout,
        }, node.data.checkoutFollowup === true);
        await this.send(result.done ? { text: result.text } : checkoutPromptContent(checkout, ctx.channel.type));
        if (!result.done) return this.finish('waiting', state);
        state.waiting = null;
        return this.run(ctx, state, node.edges.next ?? null);
      }
      if (node.data.sourceId) {
        const d = node.data,
          reply = ctx.lastMessage.replyId;
        const chosen = state.waiting?.catalogOptions?.find((o) => o.id === reply);
        const page = state.waiting?.catalogPage ?? 0;
        if (!chosen) return this.finish('waiting', state);
        if (reply?.startsWith('dynamic:category:') || reply === 'dynamic:categories') {
          state.vars['__catalog_cat_' + node.id] =
            reply === 'dynamic:categories' ? '' : reply.slice('dynamic:category:'.length);
          state.vars['__catalog_page_' + node.id] = 0;
          state.waiting = null;
          return this.run(ctx, state, node.id);
        }
        if (reply === 'dynamic:next' || reply === 'dynamic:prev') {
          state.vars['__catalog_page_' + node.id] = Math.max(
            0,
            page + (reply === 'dynamic:next' ? 1 : -1),
          );
          state.waiting = null;
          return this.run(ctx, state, node.id);
        }
        if (!this.deps.dynamicItem) throw new RunError('Dynamic catalog adapter unavailable');
        let current: Awaited<ReturnType<NonNullable<EngineDeps['dynamicItem']>>>;
        try {
          current = await this.deps.dynamicItem(
            d.sourceId,
            chosen.id.slice('dynamic:'.length),
            d.fields,
          );
        } catch {
          await this.send({
            text:
              d.emptyText ||
              'العنصر غير متاح حاليًا. اختر من القائمة الحالية. / Item unavailable. Please browse the current list.',
          });
          state.waiting = null;
          return this.run(ctx, state, node.id);
        }
        state.vars[d.saveAs || 'selectedProductId'] = current.selection.id;
        state.vars[(d.saveAs || 'selectedProductId') + '_name'] = current.selection.name;
        await this.deps.setContactAttribute('catalogSelection', current.selection);
        await this.deps.addNote('Catalog inquiry: ' + JSON.stringify(current.selection));
        if (current.attachment) await this.send(current.attachment);
        await this.send(current.content);
        state.waiting = null;
        return this.run(ctx, state, node.edges.next ?? null);
      }
      const chosen = state.waiting?.catalogOptions?.find((o) => o.id === ctx.lastMessage.replyId);
      if (!chosen) return this.finish('waiting', state);
      state.vars[node.data.saveAs || 'selectedProductId'] = chosen.id.slice('product:'.length);
      state.vars[(node.data.saveAs || 'selectedProductId') + '_name'] = chosen.title;
      if (node.data.checkout && this.deps.checkoutProduct && this.deps.quoteCheckout && this.deps.saveCheckout && state.waiting) {
        const product = await this.deps.checkoutProduct(chosen.id.slice('product:'.length));
        if (checkoutSchema.parse(product.checkout ?? {}).kind === 'appointment') {
          await this.send({ text: 'استخدم مسار حجز الموعد / Use the appointment booking flow.' });
        } else {
          state.waiting.checkout = beginConversationCheckout(product);
          state.waiting.catalogOptions = [];
          await this.send(checkoutPromptContent(state.waiting.checkout, ctx.channel.type));
          return this.finish('waiting', state);
        }
      }
      state.waiting = null;
      return this.run(ctx, state, node.edges.next ?? null);
    }
    if (node.type === 'whatsapp_flow') {
      const value = ctx.lastMessage.formReply;
      const token = state.waiting?.formToken ?? `${node.id}:${state.totalSteps}`;
      // Unrelated chat messages and stale submissions cannot finish this form.
      if (!value || value.flow_token !== token) return this.finish('waiting', state);
      state.vars[node.data.saveAs || 'form'] = value;
      state.waiting = null;
      return this.run(ctx, state, node.edges.ok ?? null);
    }
    if (node.type === 'user_input') return this.resumeUserInput(node, ctx, state);
    this.curNode = node.id;
    const d = node.data;
    if (
      d.allowSkip &&
      (ctx.lastMessage.replyId === `__boat_skip:${node.id}` ||
        normalizeText(this.replyText(ctx)) === normalizeText(d.skipText || '/skip'))
    ) {
      state.vars[`${d.saveAs}_skipped`] = true;
      state.waiting = null;
      return this.run(ctx, state, node.edges.ok ?? null);
    }
    const parsed = parseAnswer(
      this.replyText(ctx),
      d.answerType ?? 'text',
      d.pattern,
      ctx.lastMessage.media,
      this.regexBudget,
    );

    if (parsed.ok) {
      state.vars[d.saveAs] = parsed.value;
      if (d.saveToSystem) {
        if (!this.deps.setContactField) throw new RunError('System field writer unavailable');
        await this.deps.setContactField(d.saveToSystem, String(parsed.value));
        (ctx.contact as any)[d.saveToSystem] = String(parsed.value);
      }
      if (d.saveToContact && !d.saveToSystem) {
        await this.deps.setContactAttribute(d.saveAs, parsed.value);
        ctx.contact.attributes[d.saveAs] = parsed.value;
      }
      state.waiting = null;
      return this.run(ctx, state, node.edges.ok ?? null);
    }

    const retries = (state.waiting?.retries ?? 0) + 1;
    if (retries > (d.retries ?? 2)) {
      state.waiting = null;
      if (node.edges.fail) return this.run(ctx, state, node.edges.fail);
      return this.finish('completed', state);
    }
    state.waiting = { nodeId: node.id, kind: 'answer', retries };
    const r = this.resolver(ctx, state);
    await this.send({ text: interpolate(String(d.errorText || d.text), r) });
    return this.finish('waiting', state);
  }

  private async resumeAi(
    node: FlowNode,
    ctx: FlowContext,
    state: FlowState,
  ): Promise<EngineResult> {
    this.curNode = node.id;
    const d = node.data;
    const text = this.replyText(ctx);
    const t = normalizeText(text);
    const exit = (d.exitKeywords ?? []).some((k: string) => {
      const kw = normalizeText(String(k));
      return kw && t.includes(kw);
    });
    if (exit) {
      state.waiting = null;
      return this.run(ctx, state, node.edges.done ?? null);
    }
    const turns = (state.waiting?.retries ?? 0) + 1;
    const out = await this.aiTurn(node, ctx, state, text, turns);
    if (out.kind === 'wait') return this.finish('waiting', state);
    if (out.kind === 'end') return this.finish(out.status, state);
    return this.run(ctx, state, node.edges[out.handle] ?? null);
  }

  /** دور واحد من المحادثة مع الـ AI: يرسل الرد ثم يقرر: يكمل الانتظار أو يخرج من العقدة */
  private async aiTurn(
    node: FlowNode,
    ctx: FlowContext,
    state: FlowState,
    text: string,
    turns: number,
  ): Promise<Outcome> {
    const d = node.data;
    const r = this.resolver(ctx, state);
    const res = await this.deps.ai({
      instructions: d.instructions ? interpolate(String(d.instructions), r) : undefined,
      text,
    });
    if (res.text) await this.send({ text: res.text });
    if (d.saveAnswerAs && res.text && /^[A-Za-z_][\w]{0,40}$/.test(d.saveAnswerAs))
      state.vars[d.saveAnswerAs] = res.text;
    state.waiting = null;

    if (res.failed) return { kind: 'goto', handle: 'error' };
    if (res.handoff) {
      if (node.edges.handoff) return { kind: 'goto', handle: 'handoff' };
      await this.deps.handoff({});
      return { kind: 'end', status: 'handed_off' };
    }
    const max = Math.min(Math.max(Number(d.maxTurns) || 20, 1), 50);
    if (turns >= max) return { kind: 'goto', handle: 'done' };
    state.waiting = { nodeId: node.id, kind: 'ai', retries: turns };
    return { kind: 'wait' };
  }

  // ---------------------------------------------------------------- node execution

  private async exec(node: FlowNode, ctx: FlowContext, state: FlowState): Promise<Outcome> {
    this.curNode = node.id;
    const d = node.data;
    const r = this.resolver(ctx, state);

    switch (node.type) {
      case 'product':
        if (!this.deps.productContent) throw new RunError('Product adapter unavailable');
        await this.send(await this.deps.productContent(d.productId, !!d.native));
        return { kind: 'goto', handle: 'next' };
      case 'catalog': {
        if (d.sourceId) {
          if (!this.deps.dynamicCatalog) throw new RunError('Dynamic catalog adapter unavailable');
          const page = Number(state.vars['__catalog_page_' + node.id] || 0);
          const content = await this.deps.dynamicCatalog({
            sourceId: d.sourceId,
            category: interpolate(d.category || '', r),
            categoryKey: String(state.vars['__catalog_cat_' + node.id] || ''),
            query: interpolate(d.query || '', r),
            page,
            fields: d.fields,
            text: interpolate(d.text, r),
          });
          const choices = content.list?.sections.flatMap((s) => s.rows) ?? [];
          if (!choices.length) {
            await this.send({
              text: d.emptyText || 'لا توجد نتائج متاحة. / No available results.',
            });
            return { kind: 'goto', handle: 'next' };
          }
          await this.send(content);
          state.waiting = {
            nodeId: node.id,
            kind: 'answer',
            retries: 0,
            catalogPage: page,
            catalogOptions: choices.map((o) => ({ id: o.id, title: o.title })),
          };
          return { kind: 'wait' };
        }
        if (!this.deps.catalogContent) throw new RunError('Catalog adapter unavailable');
        if (d.selectable && d.native)
          throw new RunError(
            'Selectable catalogs use list rows; native catalogs return provider orders',
          );
        const showCards = d.displayMode === 'cards';
        if (showCards && d.native) throw new RunError('Photo cards require local products, not native Meta catalog');
        const selectable = !!d.selectable || showCards;
        const content = await this.deps.catalogContent(
          d.productIds,
          !!d.native,
          interpolate(d.text, r),
          selectable,
          showCards,
        );
        if (showCards && content.list) {
          content.list.cardAction = d.checkout ? 'book' : 'select';
          // WhatsApp interactive lists cannot have an image in each row.
          // Queue each image as a separate durable message before the final selection list.
          // The standard list carries the same stable product IDs, so selection and checkout still work.
          if (ctx.channel.type === 'whatsapp') {
            const rows = content.list.sections.flatMap((section) => section.rows);
            for (const row of rows) {
              if (!row.imageUrl) continue;
              await this.send({
                text: [row.fullTitle || row.title, row.price].filter(Boolean).join('\n'),
                media: { kind: 'image', url: row.imageUrl },
              });
            }
            // A single selected product does not need the extra WhatsApp "Products" list.
            // Keep the same reply ID so the existing checkout/selection engine is unchanged.
            if (rows.length === 1) {
              const button = d.checkout ? 'احجز الآن' : 'اختيار المنتج';
              content.buttons = [{ id: rows[0].id, title: button }];
              delete content.list;
            } else {
              content.list.buttonText = 'المنتجات';
            }
          }
        }
        const choices = content.list?.sections.flatMap((s) => s.rows) ??
          content.buttons?.map((button) => ({ id: button.id, title: button.title })) ?? [];
        if (selectable && !choices.length)
          throw new RunError('Selectable catalog has no products');
        await this.send(content);
        if (selectable) {
          state.waiting = {
            nodeId: node.id,
            kind: 'answer',
            retries: 0,
            catalogOptions: choices.map((o) => ({ id: o.id, title: o.title })),
          };
          return { kind: 'wait' };
        }
        return { kind: 'goto', handle: 'next' };
      }
      case 'appointment': {
        delete state.vars[d.saveAs || 'appointment'];
        delete state.vars.appointment_error;
        if (!this.deps.bookAppointment) {
          state.vars.appointment_error = 'Appointment adapter unavailable';
          return { kind: 'goto', handle: 'error' };
        }
        try {
          state.vars[d.saveAs || 'appointment'] = await this.deps.bookAppointment(
            d.serviceId,
            interpolate(d.start, r),
            `${node.id}:${state.totalSteps}`,
          );
          return { kind: 'goto', handle: 'success' };
        } catch (e) {
          state.vars.appointment_error = (e as Error).message;
          return {
            kind: 'goto',
            handle: /unavailable|hours|future/i.test((e as Error).message)
              ? 'unavailable'
              : 'error',
          };
        }
      }
      case 'whatsapp_flow': {
        if (!['whatsapp', 'test'].includes(ctx.channel.type))
          throw new RunError('WhatsApp Flows require a WhatsApp channel');
        const formToken = randomUUID();
        await this.send({
          text: interpolate(d.text, r),
          whatsappFlow: { flowId: d.flowId, token: formToken, cta: d.cta, screen: d.screen },
        });
        state.waiting = { nodeId: node.id, kind: 'answer', retries: 0, formToken };
        return { kind: 'wait' };
      }
      case 'interactive':
      case 'message': {
        const delay = Number(d.delivery?.delaySeconds) || 0;
        if (delay > 0 && this.deliveryReady !== node.id) {
          state.waiting = {
            nodeId: node.id,
            kind: 'delay',
            retries: 0,
            deliveryPending: true,
            until: new Date(
              this.deps.now().getTime() + Math.min(delay, MAX_DELAY_SECONDS) * 1000,
            ).toISOString(),
          };
          return { kind: 'wait' };
        }
        this.deliveryReady = undefined;
        await this.send(this.buildContent(d, ctx, state));
        if (optionsOf(d).length) {
          state.waiting = { nodeId: node.id, kind: 'choice', retries: 0 };
          return { kind: 'wait' };
        }
        return { kind: 'goto', handle: 'next' };
      }

      case 'location': {
        const latText = normalizeDigits(String(interpolateValue(String(d.lat ?? ''), r) ?? '')).trim();
        const lngText = normalizeDigits(String(interpolateValue(String(d.lng ?? ''), r) ?? '')).trim();
        // Missing variables must not silently become the real coordinate zero.
        if (!latText || !lngText) return { kind: 'goto', handle: 'next' };
        const lat = Number(latText);
        const lng = Number(lngText);
        if (
          !Number.isFinite(lat) ||
          !Number.isFinite(lng) ||
          Math.abs(lat) > 90 ||
          Math.abs(lng) > 180
        )
          return { kind: 'goto', handle: 'next' };
        await this.send({
          location: {
            lat,
            lng,
            ...(d.name ? { name: interpolate(String(d.name), r) } : {}),
            ...(d.address ? { address: interpolate(String(d.address), r) } : {}),
          },
        });
        return { kind: 'goto', handle: 'next' };
      }

      case 'cta_url': {
        const content = this.buildContent(
          { text: d.text, media: d.imageUrl ? { kind: 'image', url: d.imageUrl } : undefined },
          ctx,
          state,
        );
        content.cta = { text: String(d.buttonText), url: interpolate(String(d.url), r) };
        await this.send(content);
        return { kind: 'goto', handle: 'next' };
      }

      case 'template': {
        const hdr = d.header;
        await this.send({
          template: {
            name: String(d.name),
            language: String(d.language || 'ar'),
            bodyParams: (d.bodyParams ?? []).map(String),
            ...(d.mediaCarousel ? { mediaCarousel: d.mediaCarousel } : {}),
            ...(d.productCarousel ? { productCarousel: d.productCarousel } : {}),
            ...(d.products ? { products: d.products } : {}),
            ...(d.buttonParams ? { buttonParams: d.buttonParams } : {}),
            ...(hdr?.type === 'text'
              ? { header: { type: 'text' as const, text: interpolate(String(hdr.text), r) } }
              : hdr?.url
                ? {
                    header: {
                      type: hdr.type,
                      url: interpolate(String(hdr.url), r),
                      ...(hdr.filename ? { filename: hdr.filename } : {}),
                    },
                  }
                : {}),
          },
        });
        return { kind: 'goto', handle: 'next' };
      }

      case 'sequence': {
        try {
          if (!d.sequenceId || !this.deps.enrollSequence)
            throw new RunError('Sequence enrollment unavailable');
          // enrolled:false means the contact is already active, not a failure.
          await this.deps.enrollSequence(String(d.sequenceId));
          return { kind: 'goto', handle: 'next' };
        } catch {
          if (node.edges.error) return { kind: 'goto', handle: 'error' };
          // Do not claim successful enrollment or expose provider diagnostics.
          throw new RunError('Sequence enrollment failed; connect the error output');
        }
      }

      case 'image':
      case 'audio':
      case 'video':
      case 'file': {
        const url = interpolate(String(d.url ?? ''), r).trim();
        if (!url) return { kind: 'goto', handle: 'next' };
        await this.send({
          media: {
            kind: node.type,
            url,
            // الصوت لا يدعم تعليقًا في واتساب
            ...(d.caption && node.type !== 'audio'
              ? { caption: interpolate(String(d.caption), r) }
              : {}),
            ...(node.type === 'file' && d.filename
              ? { filename: String(d.filename).slice(0, 200) }
              : {}),
          },
        });
        return { kind: 'goto', handle: 'next' };
      }

      case 'user_input': {
        const qs: any[] = d.questions ?? [];
        if (!qs.length) return { kind: 'goto', handle: 'next' };
        state.waiting = { nodeId: node.id, kind: 'answer', retries: 0, step: 0 };
        await this.askUserInput(node, ctx, state, 0);
        return { kind: 'wait' };
      }

      case 'question': {
        const content = this.buildContent(
          {
            text: d.text,
            buttons: d.allowSkip
              ? [
                  ...(d.buttons ?? []),
                  { id: `__boat_skip:${node.id}`, title: d.skipText || '/skip' },
                ]
              : d.buttons,
          },
          ctx,
          state,
        );
        await this.send(content);
        state.waiting = { nodeId: node.id, kind: 'answer', retries: 0 };
        return { kind: 'wait' };
      }

      case 'condition': {
        const o = this.operands(ctx, state);
        for (const rule of d.rules ?? []) {
          if (evaluateRule(rule, o)) return { kind: 'goto', handle: `rule:${rule.id}` };
        }
        return { kind: 'goto', handle: 'else' };
      }

      case 'set_variable': {
        for (const a of d.assignments ?? []) {
          if (!/^[A-Za-z_][\w]{0,40}$/.test(a.name ?? '')) continue;
          if (a.operation === 'clear') {
            delete state.vars[a.name];
          } else if (a.operation === 'increment') {
            const by = Number(
              normalizeDigits(String(interpolateValue(String(a.value ?? '1'), r) ?? '1')),
            );
            state.vars[a.name] = (Number(state.vars[a.name]) || 0) + (Number.isNaN(by) ? 1 : by);
          } else {
            state.vars[a.name] = interpolateValue(String(a.value ?? ''), r);
          }
        }
        return { kind: 'goto', handle: 'next' };
      }

      case 'set_attribute': {
        const value = interpolateValue(String(d.value ?? ''), r);
        await this.deps.setContactAttribute(d.key, value);
        ctx.contact.attributes[d.key] = value;
        return { kind: 'goto', handle: 'next' };
      }

      case 'tag': {
        const clean = (list: unknown) =>
          [
            ...new Set(
              (Array.isArray(list) ? list : [])
                .map((x) => interpolate(String(x ?? ''), r).trim())
                .filter(Boolean),
            ),
          ]
            .map((x) => x.slice(0, 40))
            .slice(0, 10);
        const add = clean(d.add);
        const remove = clean(d.remove).filter((x) => !add.includes(x));
        if (add.length || remove.length) {
          await this.deps.updateTags({ add, remove });
          const now = new Set([...(ctx.contact.tags ?? []), ...add]);
          for (const x of remove) now.delete(x);
          ctx.contact.tags = [...now];
        }
        return { kind: 'goto', handle: 'next' };
      }

      case 'note': {
        const body = interpolate(String(d.body ?? ''), r)
          .trim()
          .slice(0, 2000);
        if (body) await this.deps.addNote(body);
        return { kind: 'goto', handle: 'next' };
      }

      case 'delay': {
        const secs = Math.min(
          Math.max(Math.round(Number(d.amount) * (UNIT_SECONDS[d.unit] ?? 60)), 1),
          MAX_DELAY_SECONDS,
        );
        const until = new Date(this.deps.now().getTime() + secs * 1000);
        state.waiting = { nodeId: node.id, kind: 'delay', retries: 0, until: until.toISOString() };
        return { kind: 'wait' };
      }

      case 'http_request': {
        if (++this.httpCalls > MAX_HTTP_PER_RUN)
          throw new RunError('Too many HTTP requests in one run');
        const headers: Record<string, string> = {};
        for (const h of d.headers ?? [])
          if (h.key) headers[h.key] = interpolate(String(h.value ?? ''), r);
        const method = String(d.method ?? 'GET').toUpperCase();
        const spec: HttpRequestSpec = {
          method,
          url: interpolate(String(d.url), r, 'url'),
          headers,
          body: d.body && method !== 'GET' ? interpolate(String(d.body), r, 'json') : undefined,
          timeoutMs: Math.min(Number(d.timeoutMs) || 8000, 15000),
        };
        // Resolve request inputs first: an output may also be an input variable.
        this.clearMappedOutputs(d.saveAs, state);
        try {
          const res = await this.deps.http(spec);
          state.vars.http = { status: res.status, ok: res.ok };
          if (res.ok) {
            for (const m of d.saveAs ?? []) {
              if (m.variable && /^[A-Za-z_][\w]{0,40}$/.test(m.variable)) {
                state.vars[m.variable] = m.path ? getPath(res.body, m.path) : res.body;
              }
            }
          }
          return { kind: 'goto', handle: res.ok ? 'success' : 'error' };
        } catch (e) {
          state.vars.http = { status: 0, ok: false, error: (e as Error).message };
          return { kind: 'goto', handle: 'error' };
        }
      }

      case 'sheet_fetch': {
        const lookupValue = interpolate(String(d.lookupValue ?? ''), r);
        this.clearMappedOutputs(d.saveAs, state);
        const ref = parseSheetUrl(String(d.url ?? ''));
        if (!ref && !d.connectionId) {
          state.vars.sheet = { found: false, error: 'Invalid Google Sheet link' };
          return { kind: 'goto', handle: 'error' };
        }
        try {
          let text: string;
          if (d.connectionId) {
            if (!this.deps.readGoogleSheet) throw new Error('Google private reader unavailable');
            text = await this.deps.readGoogleSheet(
              d.connectionId,
              d.spreadsheetId,
              d.range || 'A:ZZ',
            );
          } else {
            let url = ref!.csvUrl;
            let res = await this.sheetGet(url);
            for (let hop = 0; hop < 2 && res.status >= 300 && res.status < 400; hop++) {
              const loc = res.headers?.location;
              const next = new URL(String(Array.isArray(loc) ? loc[0] : (loc ?? '')), url);
              if (next.protocol !== 'https:' || !isAllowedSheetHost(next.hostname))
                throw new Error('Sheet is not public');
              url = next.toString();
              res = await this.sheetGet(url);
            }
            text = typeof res.body === 'string' ? res.body : JSON.stringify(res.body ?? '');
            if (!res.ok || /^\s*</.test(text))
              throw new Error('Sheet is not public or was not found');
          }
          const found = lookupRow(
            parseCsv(text),
            String(d.lookupColumn ?? ''),
            lookupValue,
          );
          if (!found.row) {
            state.vars.sheet = { found: false, total: found.total };
            return { kind: 'goto', handle: 'not_found' };
          }
          for (const m of d.saveAs ?? []) {
            if (m.variable && /^[A-Za-z_][\w]{0,40}$/.test(m.variable))
              state.vars[m.variable] = found.row[String(m.column ?? '').trim()] ?? '';
          }
          state.vars.sheet = {
            found: true,
            index: found.index,
            total: found.total,
            row: found.row,
          };
          return { kind: 'goto', handle: 'found' };
        } catch (e) {
          state.vars.sheet = { found: false, error: (e as Error).message };
          return { kind: 'goto', handle: 'error' };
        }
      }

      case 'business_hours':
        return {
          kind: 'goto',
          handle: isOpenNow(this.deps.now(), d.timezone, d.schedule ?? {}) ? 'open' : 'closed',
        };

      case 'split': {
        const branches: { id: string; weight: number }[] = d.branches ?? [];
        const total = branches.reduce((s, b) => s + Math.max(Number(b.weight) || 0, 0), 0);
        if (total <= 0) throw new RunError('Split has no positive weights');
        let pick = this.deps.random() * total;
        for (const b of branches) {
          pick -= Math.max(Number(b.weight) || 0, 0);
          if (pick < 0) return { kind: 'goto', handle: `branch:${b.id}` };
        }
        return { kind: 'goto', handle: `branch:${branches[branches.length - 1].id}` };
      }

      case 'random_number': {
        const lo = Math.ceil(Number(d.min));
        const hi = Math.floor(Number(d.max));
        if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi)
          throw new RunError('Random number range is invalid');
        if (!/^[A-Za-z_][\w]{0,40}$/.test(d.saveAs ?? ''))
          throw new RunError('Random number variable name is invalid');
        // inclusive on both ends; random() is in [0,1)
        state.vars[d.saveAs] =
          lo + Math.min(Math.floor(this.deps.random() * (hi - lo + 1)), hi - lo);
        return { kind: 'goto', handle: 'next' };
      }

      case 'ai_reply': {
        if (d.greeting) await this.send({ text: interpolate(String(d.greeting), r) });
        // لو العقدة هي بداية الـ flow، نجيب فوراً على الرسالة التي شغّلته
        const first = node.id === this.graph.startNodeId && state.totalSteps === 1;
        if (d.answerFirst !== false && first && ctx.lastMessage.text) {
          return this.aiTurn(node, ctx, state, ctx.lastMessage.text, 1);
        }
        state.waiting = { nodeId: node.id, kind: 'ai', retries: 0 };
        return { kind: 'wait' };
      }

      case 'handoff': {
        if (d.message) await this.send({ text: interpolate(String(d.message), r) });
        await this.deps.handoff({
          assignTo: d.assignTo || undefined,
          departmentId: d.departmentId || undefined,
        });
        state.waiting = null;
        return { kind: 'end', status: 'handed_off' };
      }

      case 'end': {
        if (d.message) await this.send({ text: interpolate(String(d.message), r) });
        if (d.closeConversation) await this.deps.closeConversation();
        state.waiting = null;
        return { kind: 'end', status: 'completed' };
      }

      default:
        throw new RunError(`Unknown node type: ${String((node as FlowNode).type)}`);
    }
  }
}

// ---------------------------------------------------------------- answer parsing

export function parseAnswer(
  raw: string,
  type:
    | 'text'
    | 'number'
    | 'email'
    | 'phone'
    | 'regex'
    | 'url'
    | 'date'
    | 'time'
    | 'datetime'
    | 'file'
    | 'image'
    | 'video',
  pattern?: string,
  media?: FlowContext['lastMessage']['media'],
  regexBudget?: RegexBudget,
): { ok: true; value: string | number } | { ok: false } {
  if (['file', 'image', 'video'].includes(type)) {
    if (media?.kind !== type) return { ok: false };
    const reference = media.url || media.providerMediaId;
    return reference ? { ok: true, value: reference } : { ok: false };
  }
  const text = raw.trim();
  if (!text) return { ok: false };
  switch (type) {
    case 'number': {
      const n = Number(normalizeDigits(text).replace(/,/g, ''));
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false };
    }
    case 'email':
      return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text)
        ? { ok: true, value: text.toLowerCase() }
        : { ok: false };
    case 'phone': {
      const p = normalizeDigits(text).replace(/[\s\-().]/g, '');
      return /^\+?\d{8,15}$/.test(p) ? { ok: true, value: p } : { ok: false };
    }
    case 'url': {
      try {
        const url = new URL(text);
        return ['https:', 'http:'].includes(url.protocol) && !!url.hostname
          ? { ok: true, value: text }
          : { ok: false };
      } catch {
        return { ok: false };
      }
    }
    case 'date': {
      const normalized = normalizeDigits(text);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return { ok: false };
      const date = new Date(normalized + 'T00:00:00Z');
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === normalized
        ? { ok: true, value: normalized }
        : { ok: false };
    }
    case 'time': {
      const normalized = normalizeDigits(text);
      return /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(normalized)
        ? { ok: true, value: normalized }
        : { ok: false };
    }
    case 'datetime': {
      const normalized = normalizeDigits(text);
      const match =
        /^(\d{4}-\d{2}-\d{2})[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.exec(
          normalized,
        );
      return match && parseAnswer(match[1], 'date').ok
        ? { ok: true, value: normalized.replace(' ', 'T') }
        : { ok: false };
    }
    case 'regex': {
      if (!pattern || pattern.length > 200) return { ok: false };
      return boundedRegexTest(pattern, text, regexBudget)
        ? { ok: true, value: text }
        : { ok: false };
    }
    default:
      return { ok: true, value: text };
  }
}
