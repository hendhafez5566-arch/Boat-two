import type { PoolClient } from 'pg';

const counters = {
  social_accounts:
    "SELECT count(*)::int AS value FROM channels WHERE deleted_at IS NULL AND type IN ('facebook','instagram')",
  social_posts_per_month:
    "SELECT count(*)::int AS value FROM social_posts WHERE created_at >= date_trunc('month',now())",
  social_scheduled_posts:
    "SELECT count(*)::int AS value FROM social_posts WHERE status='scheduled'",
  social_comment_rules: 'SELECT count(*)::int AS value FROM marketing_comment_rules',
  social_automatic_replies_per_month:
    "SELECT count(*)::int AS value FROM marketing_comments WHERE automation_status IS NOT NULL AND created_at >= date_trunc('month',now())",
} as const;

export type MarketingLimit = keyof typeof counters;

export async function marketingCounter(c: PoolClient, key: MarketingLimit) {
  return (await c.query<{ value: number }>(counters[key])).rows[0].value;
}

export async function marketingUsage(c: PoolClient, limits: Record<string, number>) {
  const usage = {} as Record<MarketingLimit, { used: number; limit: number }>;
  for (const key of Object.keys(counters) as MarketingLimit[])
    usage[key] = { used: await marketingCounter(c, key), limit: limits[key] ?? -1 };
  return usage;
}
