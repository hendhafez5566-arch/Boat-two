# Launch on-call runbook

Use the incident log for timestamps, affected services, operator identity, actions, and verification. Keep tokens, passwords, message content, and customer PII out of that log. Send P1 pages to primary on-call, escalating to the secondary if unacknowledged in five minutes. The billing and infrastructure owners join incidents in their areas.

## Alerts

Scrape `/metrics` using the operator token. Use counter rates per replica and aggregate only after applying the rate. Probe health from outside the service. Rules that use ingress logs, filesystem telemetry, or the backup timer need those sources configured on the host before launch.

| Condition | Threshold | Severity | Recipient | Verification |
| --- | --- | --- | --- | --- |
| New dead letter | Any new row | P1 | App on-call | Poll `SELECT id, provider, dead_letter_at FROM webhook_inbox WHERE dead_letter_at > :last_poll` or compare the per-provider dead-letter gauges. Use timestamp polling across cleanup. |
| Outbound queue stalled | Oldest queued message over 300 seconds | P1 | App on-call | `boat_outbound_oldest_queued_seconds > 300` |
| Inbound webhook backlog | Oldest over 120 seconds or pending count over 100 | P1 | App on-call | `boat_webhook_oldest_pending_seconds > 120 or boat_webhook_pending > 100` |
| API readiness failing | Continuous non-200 for two minutes | P1 | Infrastructure on-call | `GET /health/ready`; record the reported reason |
| Redis down | Reported down continuously for two minutes | P1 | Infrastructure on-call | `GET /health/ready` and check `redis == "down"` |
| Backup stale | No complete snapshot for 26 hours | P1 | Recovery on-call | Check `boat-backup-freshness.timer` logs and the latest complete snapshot in the private store. The existing freshness unit can alert earlier. |
| API server errors | 5xx rate over 1% during five minutes | P1 | App on-call | Ingress log 5xx count divided by total API requests in the same window |
| Anthropic errors | More than 10% errors over ten minutes | P1 | App on-call | Sum increases for non-success `boat_provider_anthropic_*_total`, divided by all outcomes over ten minutes when traffic exists |
| Monthly AI budget reached | One or more exhausted tenant budgets | Ticket | Customer operations | `boat_ai_monthly_budgets_exhausted > 0`. Review the affected customer's plan and usage. |
| Metrics scrape failed | `up{job="boat-api"} == 0` for two minutes. Enable absence alerting only after configuring and verifying that scrape job | P1 | Infrastructure on-call | Check the scraper and confirm authenticated `GET /metrics` over the same route. |
| Partial metrics scrape | Any `boat_metrics_group_up_*` gauge is 0 for two minutes | Warning | App on-call | The zero gauge names the failing group. Other groups remain available. |
| Stripe webhook failure | Any signature rejection or 5xx | P1 | Billing owner and app on-call | Stripe event delivery history plus response status for `POST /billing/webhook` |
| Stripe billing audit write failed | Any increase over ten minutes | P1 | Billing owner and app on-call | `sum(increase(boat_stripe_billing_audit_failures_total[10m])) > 0`. Correlate the tenant, plan and Stripe event in API logs. A successful webhook response can coexist with a missing audit row. |
| Upload volume usage | Above 85%; page at 95% | Warning / P1 | Infrastructure on-call | `df -P "$UPLOAD_DIR"` on the mounted upload filesystem |

## Failure procedures

### Worker stalled or restart loop

Queued deliveries and automation stall. The inbox remains readable while the API is healthy; webhooks accepted into PostgreSQL remain durable. One worker can affect its in-flight jobs; a fleet outage affects all queues.

1. Check `/health/live` and `/health/ready` on each replica.
2. Inspect `boat_webhook_pending`, `boat_outbound_queued`, and their oldest ages.
3. Check `docker compose ps` and `docker compose logs --since 15m api` for restart churn, a blocked shutdown step, lease renewal failures or settlement mismatches.

Restore the failing dependency or roll back the faulty image using [DEPLOY.md](DEPLOY.md). Restart one replica at a time. Let leases expire naturally and confirm both queues drain. Never bulk-retry uncertain deliveries: a provider may have accepted them before the worker stopped.

A shutdown exit code of 1 with only `pending: ["flow runtime"]` can be a slow AI job rather than a hung worker. Shutdown drains in-flight work without canceling provider requests. A single flow can run embeddings, then token counts, then chat, and exceed the **50-second** application deadline even when every provider call is healthy. Correlate with provider traces and queue progress before diagnosing a hang. Docker allows **55 seconds** via `stop_grace_period`, leaving a five-second buffer for the application to log the deadline and exit before Docker forces termination.

### Redis unavailable

Customers can still use database-backed inbox paths, but cross-replica events and conversation serialization are affected. Flow processing can stall while the configured Redis is unreachable. The affected scope is the Redis deployment's API fleet.

1. Inspect the `redis` field in `/health/ready`.
2. Run `docker compose exec redis redis-cli ping`.
3. Check API logs for Redis connection/lease errors and watch `boat_flow_pending`.

Keep at most one API replica during recovery. Repair Redis, verify reconnect and queue progress, and scale back only after a test conversation succeeds. Keep PostgreSQL queues intact. Recent SSE events can be missed; the persisted inbox is the source of truth.

### Meta outage

Inbound status updates and outbound delivery can lag. Scope may be one credential, one channel, or the provider across tenants.

1. Inspect provider Graph 5xx/429 counter changes and check Meta service status.
2. Distinguish credential HTTP 401 or Graph error 190 in operator logs from widespread 5xx.
3. Read `boat_delivery_uncertain`, `boat_outbound_oldest_queued_seconds`, and the affected conversation history.

Allow built-in retries for requests known to have been rejected. When delivery is uncertain, check status webhooks or confirm with the customer before an owner, admin, or assigned agent uses the inbox resend action (`POST /conversations/:id/messages/:messageId/resend`). Avoid rotating working credentials during a provider outage. Duplicate delivery is the main risk.

### Poisoned queue row

One conversation or channel may stop progressing while unrelated ones continue. An inbound event can land in dead letters, or an outbound message can become exhausted.

1. Check `boat_webhook_dead_letters_*`, `boat_flow_pending`, and `boat_dispatch_exhausted`.
2. Inspect `SELECT id, provider, attempts, available_at, lease_until, completed_at, dead_letter_at FROM webhook_inbox WHERE id = :'job_id'::bigint` in administrative psql.
3. Review the worker error and confirm the upstream fix and downstream idempotency before replay.

With approved incident scope, requeue only the investigated dead letter. Replaying can trigger customer-visible work. Preserve evidence and document the operator, row ID, cause, and outcome in the restricted incident log. Leave the row dead when replay cannot be made safe.

```sql
BEGIN;
UPDATE webhook_inbox SET attempts = 0, available_at = now(),
  completed_at = NULL, dead_letter_at = NULL, lease_until = NULL
WHERE id = :'job_id'::bigint AND dead_letter_at IS NOT NULL
  AND (lease_until IS NULL OR lease_until <= now())
RETURNING id;
-- Commit only after confirming the single intended row.
```

### Production restore

An outage or verified corruption requires a recovery decision. Writes pause and customers may lose records newer than the selected snapshot; the blast radius is every tenant in the restored database.

1. Identify the approved snapshot timestamp, verify both encrypted artifacts and record the cutoff.
2. Check that the target is an isolated PostgreSQL cluster and that the restore roles are prepared.
3. Compare the isolated rehearsal's counts, attachment checksum and readiness against backup evidence.

Freeze writes through ingress and stop API workers. Follow [DEPLOY.md](DEPLOY.md#restore-drill), then point services at the verified database and upload volume under change approval. Recheck one attachment, the critical counts and `/health/ready` before reopening traffic. Notify affected tenants of the write-loss window. Reconcile provider accepts after the snapshot before restarting sends.

### Stripe drift

Customers may see the wrong plan or be blocked from paid features. Scope starts at the affected subscription and widens if webhook verification is broken.

1. Confirm the current Stripe subscription and tenant metadata in the correct mode.
2. Inspect delivery of the relevant event and `/billing/webhook` response.
3. Compare `SELECT tenant_id, plan_id, status, stripe_subscription_id, current_period_end, updated_at FROM subscriptions WHERE tenant_id = :'tenant_id'::uuid` with Stripe.

The billing owner should replay the verified event through Stripe's delivery history and confirm the row and customer entitlement. This applies the app's own period fence and limit snapshot logic. Record event ID, before/after state, and operator in the restricted incident log. If a canceled subscription has been superseded, confirm current state before replaying any older event.

### AI outage or exhausted budget

AI replies fail or fall back to existing bot behavior. An exhausted budget affects that tenant; rising provider errors can affect all AI tenants.

1. Check Anthropic provider counters and `boat_ai_monthly_budgets_exhausted`.
2. Read the affected tenant's `GET /ai/usage` and the rejection reason.
3. Check provider status and the correction audit before changing usage.

For a provider outage, use the manual support flow until calls recover. For a verified incorrect usage block, an authorized platform corrector can use `POST /ai/platform/usage/:tenantId/unblock`. Record the reason and verify the next permitted reply. Usage corrections affect entitlements and can incur provider cost.

### Upload disk full

Attachment uploads or downloads that require local persistence can fail. Text messaging can continue while PostgreSQL and workers stay healthy. Scope is the mounted volume and its replica.

1. Check `df -P "$UPLOAD_DIR"` and `df -Pi "$UPLOAD_DIR"`.
2. Inspect `/health/ready` for `uploads_unwritable`.
3. Check upload errors, volume mount and filesystem ownership in the API logs.

Expand the mounted volume or remove confirmed disposable files outside stored attachments. Never delete an attachment referenced by a conversation. Verify a test upload and one existing attachment. Failed uploads may need the customer to retry.

### Owner locked out

The tenant may lose administrative access. Existing member access can remain healthy. A global credential or proxy incident can affect multiple tenants.

1. Verify the owner's identity through the documented support channel and require a second operator to approve a manual reset.
2. Check the tenant and owner membership with `SELECT user_id, role FROM memberships WHERE tenant_id = :'tenant_id'::uuid AND role = 'owner'`.
3. Review recent login failures and prior account changes. Confirm whether the owner user has memberships in other tenants.

Use an existing authorized owner or recovery procedure first. For approved manual recovery, generate a fresh temporary credential with the application password-hash helper offline. Pass only its hash to administrative psql. Verify exactly one intended user before commit, revoke that user's refresh tokens, and record the reset in the audit trail. Deliver credentials via the approved secure channel. Existing short-lived access tokens and memberships on other tenants are part of the blast radius.

```sql
BEGIN;
UPDATE users SET password_hash = :'password_hash'
WHERE id = :'user_id'::uuid AND EXISTS (
  SELECT 1 FROM memberships WHERE tenant_id = :'tenant_id'::uuid
    AND user_id = :'user_id'::uuid AND role = 'owner'
) RETURNING id;
-- Stop and roll back unless exactly one row was returned.
UPDATE refresh_tokens SET revoked_at = now()
WHERE user_id = :'user_id'::uuid AND revoked_at IS NULL;
INSERT INTO audit_events (tenant_id, actor_label, action, target_type, target_id, metadata)
VALUES (:'tenant_id'::uuid, :'operator', 'owner_password_recovery', 'user', :'user_id',
        jsonb_build_object('incident', :'incident'));
-- Commit after the second operator reviews the result.
```

## First-week scorecard

Record these eight indicators daily for the first seven days in the go-live evidence folder. Use UTC calendar days and record unavailable measurements explicitly.

| Indicator | Source |
| --- | --- |
| Inbound and outbound messages per day | Count by direction and `created_at` in the UTC day, excluding internal messages |
| Outbound failures by class | `boat_outbound_failed_24h_*` |
| Dead letters | Count rows with `dead_letter_at` in the UTC day, grouped by provider |
| Median and worst dispatch latency | Median and max of `dispatch_started_at - created_at` for outbound messages started that day; this measures queue-to-dispatch time |
| AI replies and rejections | Daily completed reservations before retention cleanup, plus `boat_ai_rejections_today_*` |
| Active channels | `boat_channels_active` |
| Webhook 5xx | Ingress logs for webhook routes in the UTC day |
| Backup age | UTC age of the newest complete encrypted database/upload pair |
