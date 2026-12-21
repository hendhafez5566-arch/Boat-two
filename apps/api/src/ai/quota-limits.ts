import { LIMIT } from '../plans/limits';
export function dailyQuota(
  limits: Record<string, number>,
  settings?: { daily_reply_limit: number | null; conversation_daily_reply_limit: number | null },
) {
  const dailyDefault = limits[LIMIT.daily] ?? Math.max(50, Math.ceil((limits[LIMIT.ai] ?? 0) / 10));
  const dailyMax = limits[LIMIT.dailyMax] ?? dailyDefault;
  const conversationDefault = limits[LIMIT.conversation] ?? 20;
  const conversationMax = Math.min(limits[LIMIT.conversationMax] ?? conversationDefault, dailyMax);
  const daily = Math.min(settings?.daily_reply_limit ?? dailyDefault, dailyMax);
  const conversation = Math.min(settings?.conversation_daily_reply_limit ?? conversationDefault, conversationMax, daily);
  return { daily, conversation, dailyMax, conversationMax };
}
