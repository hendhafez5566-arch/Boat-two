export function dailyQuota(
  limits: Record<string, number>,
  settings?: { daily_reply_limit: number | null; conversation_daily_reply_limit: number | null },
) {
  const dailyDefault = limits.ai_daily_replies ?? Math.max(50, Math.ceil((limits.ai_credits ?? 0) / 10));
  const dailyMax = limits.ai_daily_replies_max ?? dailyDefault;
  const conversationDefault = limits.ai_conversation_daily_replies ?? 20;
  const conversationMax = Math.min(limits.ai_conversation_daily_replies_max ?? conversationDefault, dailyMax);
  const daily = Math.min(settings?.daily_reply_limit ?? dailyDefault, dailyMax);
  const conversation = Math.min(settings?.conversation_daily_reply_limit ?? conversationDefault, conversationMax, daily);
  return { daily, conversation, dailyMax, conversationMax };
}
