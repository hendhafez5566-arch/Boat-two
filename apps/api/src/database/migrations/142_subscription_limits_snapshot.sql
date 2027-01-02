ALTER TABLE subscriptions ADD COLUMN limits_snapshot jsonb;
UPDATE subscriptions AS subscription SET limits_snapshot = plan.limits
FROM plans AS plan
WHERE subscription.plan_id = plan.id AND plan.price_cents > 0
  AND subscription.status IN ('active', 'past_due') AND subscription.current_period_end > now();
