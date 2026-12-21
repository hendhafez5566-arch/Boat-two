export const LIMIT = {
  agents: 'agents', channels: 'channels', flows: 'flows', contacts: 'contacts',
  messages: 'messages_per_month', knowledge: 'knowledge_sources', ai: 'ai_credits',
  daily: 'ai_daily_replies', conversation: 'ai_conversation_daily_replies',
  dailyMax: 'ai_daily_replies_max', conversationMax: 'ai_conversation_daily_replies_max',
  replyTokens: 'ai_tokens_per_reply', monthlyTokens: 'ai_tokens_monthly',
} as const;

export const LIMIT_CATALOGUE = {
  [LIMIT.agents]: { ar: 'مقاعد الفريق', en: 'Team seats', unit: 'seats', measured: 'Members and active invitations', enforcedBy: 'workspace/workspace.controller.ts:invite' },
  [LIMIT.channels]: { ar: 'القنوات', en: 'Channels', unit: 'channels', measured: 'Active and disabled channels excluding deleted channels', enforcedBy: 'messaging/channels.service.ts:create' },
  [LIMIT.flows]: { ar: 'السيناريوهات', en: 'Flows', unit: 'flows', measured: 'Saved flows', enforcedBy: 'flows/flows.service.ts:create' },
  [LIMIT.contacts]: { ar: 'جهات الاتصال', en: 'Contacts', unit: 'contacts', measured: 'Saved contacts. Cap applies to manual creation.', enforcedBy: 'inbox/inbox.controller.ts:createContact' },
  [LIMIT.messages]: { ar: 'الرسائل الصادرة شهريًا', en: 'Monthly outbound messages', unit: 'messages', measured: 'Outbound non-internal messages in the UTC calendar month', enforcedBy: 'messaging/messaging.service.ts:enqueueOutbound' },
  [LIMIT.knowledge]: { ar: 'مصادر المعرفة', en: 'Knowledge sources', unit: 'sources', measured: 'Saved knowledge sources', enforcedBy: 'ai/knowledge/knowledge.service.ts:insert' },
  [LIMIT.ai]: { ar: 'ردود الذكاء الاصطناعي شهريًا', en: 'Monthly AI replies', unit: 'replies', measured: 'Settled replies and active reservations', enforcedBy: 'ai/ai.service.ts:reserveReply' },
  [LIMIT.daily]: { ar: 'الحد اليومي الافتراضي للردود', en: 'Default daily replies', unit: 'replies', measured: 'Replies per workspace per UTC day', enforcedBy: 'ai/quota-limits.ts:dailyQuota' },
  [LIMIT.conversation]: { ar: 'الحد اليومي الافتراضي للمحادثة', en: 'Default daily replies per conversation', unit: 'replies', measured: 'Replies per conversation per UTC day', enforcedBy: 'ai/quota-limits.ts:dailyQuota' },
  [LIMIT.dailyMax]: { ar: 'أقصى حد يومي للردود', en: 'Maximum daily replies', unit: 'replies', measured: 'Configurable workspace daily maximum', enforcedBy: 'ai/quota-limits.ts:dailyQuota' },
  [LIMIT.conversationMax]: { ar: 'أقصى حد يومي للمحادثة', en: 'Maximum daily replies per conversation', unit: 'replies', measured: 'Configurable conversation daily maximum', enforcedBy: 'ai/quota-limits.ts:dailyQuota' },
  [LIMIT.replyTokens]: { ar: 'التوكنز لكل رد', en: 'Tokens per reply', unit: 'tokens', measured: 'Reserved and settled tokens per reply', enforcedBy: 'ai/ai.service.ts:tokenCaps' },
  [LIMIT.monthlyTokens]: { ar: 'التوكنز شهريًا', en: 'Monthly tokens', unit: 'tokens', measured: 'Reserved and settled tokens per UTC month', enforcedBy: 'ai/ai.service.ts:tokenCaps' },
} satisfies Record<(typeof LIMIT)[keyof typeof LIMIT], { ar: string; en: string; unit: string; measured: string; enforcedBy: string }>;

export type LimitKey = keyof typeof LIMIT_CATALOGUE;
