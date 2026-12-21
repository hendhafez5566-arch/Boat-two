import { LIMIT, LIMIT_CATALOGUE, LimitKey } from './limits';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';

export interface TenantPlan {
  status: string;
  trial_ends_at: Date | null;
  current_period_end: Date | null;
  plan_code: string;
  plan_name: string;
  limits: Record<string, number>;
  trial_expired: boolean;
}

@Injectable()
export class PlansService {
  constructor(private readonly db: DatabaseService) {}

  async listPublic() {
    const r = await this.db.query(
      `SELECT code, name, price_cents, currency, interval, limits
       FROM plans WHERE is_active ORDER BY sort_order`,
    );
    return r.rows.map((row) => ({ ...row, catalogue: LIMIT_CATALOGUE }));
  }

  /** الخطة الفعلية للشركة الحالية (يجب استدعاؤها داخل withTenant). التجربة المنتهية تُعامل كخطة free. */
  async getTenantPlan(c: PoolClient): Promise<TenantPlan> {
    const r = await c.query(
      `SELECT s.status, s.trial_ends_at, s.current_period_end,
              p.code AS plan_code, p.name AS plan_name,
              CASE WHEN p.price_cents > 0 AND s.status <> 'trialing' AND s.current_period_end > now()
                THEN p.limits || COALESCE(s.limits_snapshot, '{}') ELSE p.limits END AS limits
       FROM subscriptions s JOIN plans p ON p.id = s.plan_id LIMIT 1`,
    );
    const row = r.rows[0];
    if (!row) throw new ForbiddenException('No subscription');

    const trialExpired =
      row.status === 'trialing' && row.trial_ends_at && new Date(row.trial_ends_at) < new Date();
    if (trialExpired || row.status === 'canceled') {
      const free = await c.query(
        "SELECT code AS plan_code, name AS plan_name, limits FROM plans WHERE code = 'free'",
      );
      return { ...row, ...free.rows[0], trial_expired: !!trialExpired };
    }
    return { ...row, trial_expired: false };
  }

  async usage(c: PoolClient) {
    const { rows: [usage] } = await c.query<Record<string, number>>(`
      SELECT (SELECT count(*)::int FROM memberships) + (SELECT count(*)::int FROM invitations
        WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()) AS agents,
        (SELECT count(*)::int FROM channels WHERE deleted_at IS NULL) AS channels,
        (SELECT count(*)::int FROM flows) AS flows, (SELECT count(*)::int FROM contacts) AS contacts,
        (SELECT count(*)::int FROM knowledge_sources) AS knowledge_sources,
        (SELECT count(*)::int FROM messages WHERE direction='out' AND NOT is_internal
          AND created_at >= date_trunc('month', now(), 'UTC')) AS messages_per_month,
        COALESCE((SELECT replies FROM ai_usage WHERE period = (date_trunc('month', now(), 'UTC') AT TIME ZONE 'UTC')::date), 0) AS ai_credits
    `);
    return usage;
  }

  async assertMessagingLimit(c: PoolClient, tenant: string, key: typeof LIMIT.contacts | typeof LIMIT.messages) {
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [key, tenant]);
    const query = key === LIMIT.contacts ? 'SELECT count(*)::int AS count FROM contacts'
      : "SELECT count(*)::int AS count FROM messages WHERE direction='out' AND NOT is_internal AND created_at >= date_trunc('month', now(), 'UTC')";
    const { rows: [row] } = await c.query<{ count: number }>(query);
    await this.assertWithinLimit(c, key, row.count);
  }

  /** يرفض العملية لو الاستخدام الحالي وصل للحد. -1 = غير محدود */
  async assertWithinLimit(c: PoolClient, key: LimitKey, current: number) {
    const plan = await this.getTenantPlan(c);
    const limit = plan.limits[key];
    if (limit !== undefined && limit !== -1 && current >= limit) {
      throw new ForbiddenException({ code: 'PLAN_LIMIT', limit: key, max: limit, plan: plan.plan_code, message: 'Plan limit reached. Upgrade to add more.' });
    }
  }
}
