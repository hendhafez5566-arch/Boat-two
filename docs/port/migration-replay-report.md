# Migration replay report

- Design branch commit: ae987ec62e40c6931f8f70f9eb7e3521432f674f
- Source main commit: 3aea9dc753fcabf03d407b149e24fb006a52fa34
- Scratch database: boat_migration_replay_ae987ec_2729_1798525528287
- PostgreSQL: 16.16 (Debian 16.16-1.pgdg13+1)
- Node.js: v22.24.0
- Started UTC: 2026-12-29T06:25:28.203Z

## Summary

| Ported files | Clean | Failing | Statements applied | Statements failed | Baseline files |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 24 | 22 | 2 | 143 | 3 | 146 |

The migration ledger contained **146** rows before replay and **146** after replay.

| Ported file | Original file | Statements | Verdict | First failure SQLSTATE |
| --- | --- | ---: | --- | --- |
| `140_soft_delete.sql` | `007_soft_delete.sql` | 2 | clean | — |
| `141_login_attempts.sql` | `008_login_attempts.sql` | 4 | clean | — |
| `142_reusable_channel_identifier.sql` | `009_reusable_channel_identifier.sql` | 2 | clean | — |
| `143_ai_reply_reservations.sql` | `010_ai_reply_reservations.sql` | 11 | clean | — |
| `144_ai_daily_plan_limits.sql` | `011_ai_daily_plan_limits.sql` | 2 | clean | — |
| `145_ai_reservation_audit.sql` | `012_ai_reservation_audit.sql` | 6 | clean | — |
| `146_ai_token_budget.sql` | `013_ai_token_budget.sql` | 2 | clean | — |
| `147_ai_usage_admin.sql` | `014_ai_usage_admin.sql` | 8 | clean | — |
| `148_ai_usage_safety.sql` | `015_ai_usage_safety.sql` | 8 | clean | — |
| `149_ai_quota_review.sql` | `016_ai_quota_review.sql` | 4 | clean | — |
| `150_durable_messaging.sql` | `017_durable_messaging.sql` | 23 | clean | — |
| `150a_reconcile_durable_messaging.sql` | `017a_reconcile_durable_messaging.sql` | 11 | clean | — |
| `151_messages_idempotency_key_idx.sql` | `018_messages_idempotency_key_idx.sql` | 1 | clean | — |
| `152_messages_outbound_pending_idx.sql` | `019_messages_outbound_pending_idx.sql` | 1 | clean | — |
| `153_messages_pending_flow_idx.sql` | `020_messages_pending_flow_idx.sql` | 1 | clean | — |
| `154_webhook_inbox_completed_idx.sql` | `021_webhook_inbox_completed_idx.sql` | 1 | clean | — |
| `155_messaging_recovery.sql` | `022_messaging_recovery.sql` | 13 | clean | — |
| `156_messages_resend_lookup_idx.sql` | `023_messages_resend_lookup_idx.sql` | 1 | clean | — |
| `157_team_audit.sql` | `024_team_audit.sql` | 12 | clean | — |
| `158_templates_pricing.sql` | `025_templates_pricing.sql` | 17 | failing | 42P07 |
| `159_plan_features_template_status.sql` | `026_plan_features_template_status.sql` | 2 | failing | 42704 |
| `160_outbound_lease_heartbeat.sql` | `027_outbound_lease_heartbeat.sql` | 2 | clean | — |
| `161_ops_aggregate_access.sql` | `028_ops_aggregate_access.sql` | 2 | clean | — |
| `162_ops_metrics_catalogue.sql` | `029_ops_metrics_catalogue.sql` | 10 | clean | — |

## 140_soft_delete.sql

Original: `007_soft_delete.sql` (007), source `3aea9dc7`. Verdict: **clean**. Statements: 2.

### Statement 1 · line 1 · applied

### Statement 2 · line 9 · applied

## 141_login_attempts.sql

Original: `008_login_attempts.sql` (008), source `3aea9dc7`. Verdict: **clean**. Statements: 4.

### Statement 1 · line 1 · applied

### Statement 2 · line 12 · applied

### Statement 3 · line 13 · applied

### Statement 4 · line 14 · applied

## 142_reusable_channel_identifier.sql

Original: `009_reusable_channel_identifier.sql` (009), source `3aea9dc7`. Verdict: **clean**. Statements: 2.

### Statement 1 · line 1 · applied

### Statement 2 · line 8 · applied

## 143_ai_reply_reservations.sql

Original: `010_ai_reply_reservations.sql` (010), source `3aea9dc7`. Verdict: **clean**. Statements: 11.

### Statement 1 · line 1 · applied

### Statement 2 · line 15 · applied

### Statement 3 · line 16 · applied

### Statement 4 · line 17 · applied

### Statement 5 · line 18 · applied

### Statement 6 · line 19 · applied

### Statement 7 · line 20 · applied

### Statement 8 · line 23 · applied

### Statement 9 · line 25 · applied

### Statement 10 · line 31 · applied

### Statement 11 · line 32 · applied

## 144_ai_daily_plan_limits.sql

Original: `011_ai_daily_plan_limits.sql` (011), source `3aea9dc7`. Verdict: **clean**. Statements: 2.

### Statement 1 · line 1 · applied

### Statement 2 · line 20 · applied

## 145_ai_reservation_audit.sql

Original: `012_ai_reservation_audit.sql` (012), source `3aea9dc7`. Verdict: **clean**. Statements: 6.

### Statement 1 · line 1 · applied

### Statement 2 · line 15 · applied

### Statement 3 · line 16 · applied

### Statement 4 · line 17 · applied

### Statement 5 · line 18 · applied

### Statement 6 · line 21 · applied

## 146_ai_token_budget.sql

Original: `013_ai_token_budget.sql` (013), source `3aea9dc7`. Verdict: **clean**. Statements: 2.

### Statement 1 · line 1 · applied

### Statement 2 · line 9 · applied

## 147_ai_usage_admin.sql

Original: `014_ai_usage_admin.sql` (014), source `3aea9dc7`. Verdict: **clean**. Statements: 8.

### Statement 1 · line 1 · applied

### Statement 2 · line 17 · applied

### Statement 3 · line 18 · applied

### Statement 4 · line 19 · applied

### Statement 5 · line 20 · applied

### Statement 6 · line 23 · applied

### Statement 7 · line 25 · applied

### Statement 8 · line 34 · applied

## 148_ai_usage_safety.sql

Original: `015_ai_usage_safety.sql` (015), source `3aea9dc7`. Verdict: **clean**. Statements: 8.

### Statement 1 · line 1 · applied

### Statement 2 · line 8 · applied

### Statement 3 · line 10 · applied

### Statement 4 · line 15 · applied

### Statement 5 · line 21 · applied

### Statement 6 · line 22 · applied

### Statement 7 · line 23 · applied

### Statement 8 · line 26 · applied

## 149_ai_quota_review.sql

Original: `016_ai_quota_review.sql` (016), source `3aea9dc7`. Verdict: **clean**. Statements: 4.

### Statement 1 · line 1 · applied

### Statement 2 · line 11 · applied

### Statement 3 · line 12 · applied

### Statement 4 · line 13 · applied

## 150_durable_messaging.sql

Original: `017_durable_messaging.sql` (017), source `3aea9dc7`. Verdict: **clean**. Statements: 23.

### Statement 1 · line 1 · applied

### Statement 2 · line 19 · applied

### Statement 3 · line 20 · applied

### Statement 4 · line 26 · applied

### Statement 5 · line 46 · applied

### Statement 6 · line 57 · applied

### Statement 7 · line 58 · applied

### Statement 8 · line 59 · applied

### Statement 9 · line 60 · applied

### Statement 10 · line 61 · applied

### Statement 11 · line 62 · applied

### Statement 12 · line 64 · applied

### Statement 13 · line 70 · applied

### Statement 14 · line 74 · applied

### Statement 15 · line 88 · applied

### Statement 16 · line 89 · applied

### Statement 17 · line 91 · applied

### Statement 18 · line 95 · applied

### Statement 19 · line 105 · applied

### Statement 20 · line 106 · applied

### Statement 21 · line 108 · applied

### Statement 22 · line 118 · applied

### Statement 23 · line 119 · applied

## 150a_reconcile_durable_messaging.sql

Original: `017a_reconcile_durable_messaging.sql` (017a), source `3aea9dc7`. Verdict: **clean**. Statements: 11.

### Statement 1 · line 1 · applied

### Statement 2 · line 13 · applied

### Statement 3 · line 17 · applied

### Statement 4 · line 37 · applied

### Statement 5 · line 48 · applied

### Statement 6 · line 59 · applied

### Statement 7 · line 70 · applied

### Statement 8 · line 71 · applied

### Statement 9 · line 72 · applied

### Statement 10 · line 73 · applied

### Statement 11 · line 74 · applied

## 151_messages_idempotency_key_idx.sql

Original: `018_messages_idempotency_key_idx.sql` (018), source `3aea9dc7`. Verdict: **clean**. Statements: 1.

### Statement 1 · line 1 · applied

## 152_messages_outbound_pending_idx.sql

Original: `019_messages_outbound_pending_idx.sql` (019), source `3aea9dc7`. Verdict: **clean**. Statements: 1.

### Statement 1 · line 1 · applied

## 153_messages_pending_flow_idx.sql

Original: `020_messages_pending_flow_idx.sql` (020), source `3aea9dc7`. Verdict: **clean**. Statements: 1.

### Statement 1 · line 1 · applied

## 154_webhook_inbox_completed_idx.sql

Original: `021_webhook_inbox_completed_idx.sql` (021), source `3aea9dc7`. Verdict: **clean**. Statements: 1.

### Statement 1 · line 1 · applied

## 155_messaging_recovery.sql

Original: `022_messaging_recovery.sql` (022), source `3aea9dc7`. Verdict: **clean**. Statements: 13.

### Statement 1 · line 1 · applied

### Statement 2 · line 9 · applied

### Statement 3 · line 10 · applied

### Statement 4 · line 14 · applied

### Statement 5 · line 16 · applied

### Statement 6 · line 25 · applied

### Statement 7 · line 35 · applied

### Statement 8 · line 42 · applied

### Statement 9 · line 52 · applied

### Statement 10 · line 53 · applied

### Statement 11 · line 54 · applied

### Statement 12 · line 55 · applied

### Statement 13 · line 57 · applied

## 156_messages_resend_lookup_idx.sql

Original: `023_messages_resend_lookup_idx.sql` (023), source `3aea9dc7`. Verdict: **clean**. Statements: 1.

### Statement 1 · line 1 · applied

## 157_team_audit.sql

Original: `024_team_audit.sql` (024), source `3aea9dc7`. Verdict: **clean**. Statements: 12.

### Statement 1 · line 1 · applied

### Statement 2 · line 8 · applied

### Statement 3 · line 15 · applied

### Statement 4 · line 18 · applied

### Statement 5 · line 19 · applied

### Statement 6 · line 20 · applied

### Statement 7 · line 31 · applied

### Statement 8 · line 32 · applied

### Statement 9 · line 33 · applied

### Statement 10 · line 35 · applied

### Statement 11 · line 36 · applied

### Statement 12 · line 38 · applied

## 158_templates_pricing.sql

Original: `025_templates_pricing.sql` (025), source `3aea9dc7`. Verdict: **failing**. Statements: 17.

### Statement 1 · line 1 · failed

- SQLSTATE: `42P07`
- Message: relation "whatsapp_templates" already exists

```sql
-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/025_templates_pricing.sql
-- Original number: 025
-- Source commit: 3aea9dc7 (main)
-- Ported number: 158. Body below is byte-identical to the original.

CREATE TABLE whatsapp_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  name text NOT NULL, language text NOT NULL, category text NOT NULL,
  components jsonb NOT NULL, variable_examples jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','approved','rejected','paused','disabled')),
  meta_template_id text, rejected_reason text, submitted_at timestamptz,
  decided_at timestamptz, last_synced_at timestamptz, created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel_id, name, language)
);
```

### Statement 2 · line 19 · applied

### Statement 3 · line 27 · applied

### Statement 4 · line 28 · applied

### Statement 5 · line 29 · applied

### Statement 6 · line 30 · applied

### Statement 7 · line 31 · failed

- SQLSTATE: `42710`
- Message: policy "tenant_isolation" for table "whatsapp_templates" already exists

```sql
CREATE POLICY tenant_isolation ON whatsapp_templates USING
 (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
```

### Statement 8 · line 33 · applied

### Statement 9 · line 35 · applied

### Statement 10 · line 36 · applied

### Statement 11 · line 37 · applied

### Statement 12 · line 38 · applied

### Statement 13 · line 39 · applied

### Statement 14 · line 40 · applied

### Statement 15 · line 44 · applied

### Statement 16 · line 50 · applied

### Statement 17 · line 51 · applied

## 159_plan_features_template_status.sql

Original: `026_plan_features_template_status.sql` (026), source `3aea9dc7`. Verdict: **failing**. Statements: 2.

### Statement 1 · line 1 · applied

### Statement 2 · line 11 · failed

- SQLSTATE: `42704`
- Message: constraint "whatsapp_templates_status_check" of relation "whatsapp_templates" does not exist

```sql
ALTER TABLE whatsapp_templates
  DROP CONSTRAINT whatsapp_templates_status_check,
  ADD CONSTRAINT whatsapp_templates_status_check
    CHECK (status IN ('draft','pending','approved','rejected','paused','disabled','in_appeal','limit_exceeded','unknown')),
  ADD COLUMN provider_status text;
```

## 160_outbound_lease_heartbeat.sql

Original: `027_outbound_lease_heartbeat.sql` (027), source `3aea9dc7`. Verdict: **clean**. Statements: 2.

### Statement 1 · line 1 · applied

### Statement 2 · line 9 · applied

## 161_ops_aggregate_access.sql

Original: `028_ops_aggregate_access.sql` (028), source `3aea9dc7`. Verdict: **clean**. Statements: 2.

### Statement 1 · line 1 · applied

### Statement 2 · line 19 · applied

## 162_ops_metrics_catalogue.sql

Original: `029_ops_metrics_catalogue.sql` (029), source `3aea9dc7`. Verdict: **clean**. Statements: 10.

### Statement 1 · line 1 · applied

### Statement 2 · line 8 · applied

### Statement 3 · line 10 · applied

### Statement 4 · line 11 · applied

### Statement 5 · line 27 · applied

### Statement 6 · line 28 · applied

### Statement 7 · line 31 · applied

### Statement 8 · line 32 · applied

### Statement 9 · line 127 · applied

### Statement 10 · line 128 · applied

