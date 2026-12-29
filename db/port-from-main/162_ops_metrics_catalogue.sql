-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/029_ops_metrics_catalogue.sql
-- Original number: 029
-- Source commit: 3aea9dc7 (main)
-- Ported number: 162. Body below is byte-identical to the original.

ALTER TABLE public.webhook_inbox ADD COLUMN accepted_at timestamptz;
ALTER TABLE public.webhook_inbox ALTER COLUMN accepted_at SET DEFAULT now();

ALTER TABLE public.messages ADD COLUMN failed_at timestamptz, ADD COLUMN sent_at timestamptz;
CREATE FUNCTION public.ops_record_message_outcome() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'failed' THEN
    IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.failed_at := clock_timestamp();
    END IF;
  END IF;
  IF NEW.status IN ('sent', 'delivered', 'read') AND NEW.sent_at IS NULL THEN
    IF TG_OP = 'INSERT' OR OLD.status NOT IN ('sent', 'delivered', 'read') THEN
      NEW.sent_at := clock_timestamp();
    END IF;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.ops_record_message_outcome() FROM PUBLIC;
CREATE TRIGGER ops_record_message_outcome BEFORE INSERT OR UPDATE OF status ON public.messages
FOR EACH ROW WHEN (NEW.status IN ('sent', 'delivered', 'read', 'failed')) EXECUTE FUNCTION public.ops_record_message_outcome();

DROP FUNCTION public.ops_launch_counts();
CREATE FUNCTION public.ops_launch_counts(metric_group text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog
SET row_security = off
AS $$
DECLARE
  result jsonb;
  utc_day date := (now() AT TIME ZONE 'UTC')::date;
  utc_month date := date_trunc('month', now() AT TIME ZONE 'UTC')::date;
BEGIN
  CASE metric_group
  WHEN 'webhooks' THEN
    SELECT jsonb_build_object(
      'webhook_pending', count(*) FILTER (WHERE completed_at IS NULL),
      'webhook_oldest_pending_seconds', greatest(0, extract(epoch FROM now() - min(coalesce(accepted_at, available_at)) FILTER (WHERE completed_at IS NULL))),
      'webhook_dead_letters_meta', count(*) FILTER (WHERE dead_letter_at IS NOT NULL AND provider = 'meta'),
      'webhook_dead_letters_whatsapp', count(*) FILTER (WHERE dead_letter_at IS NOT NULL AND provider = 'whatsapp')
    ) INTO result FROM public.webhook_inbox;
  WHEN 'messaging' THEN
    SELECT jsonb_build_object(
      'messages', count(*),
      'outbound_queued', count(*) FILTER (WHERE direction = 'out' AND NOT is_internal AND status = 'queued'),
      'outbound_oldest_queued_seconds', greatest(0, extract(epoch FROM now() - min(created_at) FILTER (WHERE direction = 'out' AND NOT is_internal AND status = 'queued'))),
      'dispatch_exhausted', count(*) FILTER (WHERE dispatch_exhausted),
      'delivery_uncertain', count(*) FILTER (WHERE delivery_uncertain),
      'flow_pending', count(*) FILTER (WHERE flow_pending),
      'flow_oldest_available_seconds', greatest(0, extract(epoch FROM now() - min(flow_available_at) FILTER (WHERE flow_pending))),
      'messages_sent_month', count(*) FILTER (WHERE direction = 'out' AND NOT is_internal AND status IN ('sent', 'delivered', 'read') AND coalesce(sent_at, created_at) >= utc_month::timestamp AT TIME ZONE 'UTC')
    ) INTO result FROM public.messages;
    WITH failures AS (
      SELECT CASE
        WHEN delivery_uncertain THEN 'uncertain'
        WHEN dispatch_exhausted THEN 'exhausted'
        WHEN error ~ '^131047:' OR error = 'Channel unavailable or messaging window expired' THEN 'channel_or_window'
        WHEN error ~ '^(132000|132001|TEMPLATE_NOT_APPROVED)' THEN 'template'
        ELSE 'other' END AS kind
      FROM public.messages
      WHERE direction = 'out' AND NOT is_internal AND status = 'failed'
        AND coalesce(failed_at, created_at) >= now() - interval '24 hours'
    )
    SELECT result || jsonb_build_object(
      'outbound_failed_24h_uncertain', count(*) FILTER (WHERE kind = 'uncertain'),
      'outbound_failed_24h_exhausted', count(*) FILTER (WHERE kind = 'exhausted'),
      'outbound_failed_24h_channel_or_window', count(*) FILTER (WHERE kind = 'channel_or_window'),
      'outbound_failed_24h_template', count(*) FILTER (WHERE kind = 'template'),
      'outbound_failed_24h_other', count(*) FILTER (WHERE kind = 'other')
    ) INTO result FROM failures;
  WHEN 'ai' THEN
    SELECT jsonb_build_object(
      'ai_reservations_pending', count(*) FILTER (WHERE completed_at IS NULL AND reserved_at > now() - interval '5 minutes'),
      'ai_reservations_expired', count(*) FILTER (WHERE completed_at IS NULL AND reserved_at <= now() - interval '5 minutes')
    ) INTO result FROM public.ai_reply_reservations;
    SELECT result || jsonb_build_object(
      'ai_rejections_today_monthly_budget_blocked', count(*) FILTER (WHERE reason = 'monthly_budget_blocked'),
      'ai_rejections_today_reply_quota_exhausted', count(*) FILTER (WHERE reason = 'reply_quota_exhausted'),
      'ai_rejections_today_per_reply_tokens', count(*) FILTER (WHERE reason = 'per_reply_tokens'),
      'ai_rejections_today_monthly_tokens', count(*) FILTER (WHERE reason = 'monthly_tokens'),
      'ai_rejections_today_other', count(*) FILTER (WHERE reason NOT IN ('monthly_budget_blocked','reply_quota_exhausted','per_reply_tokens','monthly_tokens'))
    ) INTO result FROM public.ai_token_rejections WHERE day = utc_day;
    WITH entitlements AS (
      SELECT subscription.tenant_id, CASE
        WHEN subscription.status = 'canceled' OR (subscription.status = 'trialing' AND subscription.trial_ends_at < now())
          THEN (SELECT limits FROM public.plans WHERE code = 'free')
        WHEN plan.price_cents > 0 AND subscription.status <> 'trialing' AND subscription.current_period_end > now()
          THEN plan.limits || coalesce(subscription.limits_snapshot, '{}'::jsonb)
        ELSE plan.limits END AS limits
      FROM public.subscriptions AS subscription JOIN public.plans AS plan ON plan.id = subscription.plan_id
    ), budgets AS (
      SELECT entitlement.tenant_id, coalesce((limits->>'ai_tokens_monthly')::bigint,
        CASE WHEN (limits->>'ai_credits')::bigint = -1 THEN 12000000
          ELSE coalesce((limits->>'ai_credits')::bigint, 0) * 12000 END) AS cap
      FROM entitlements AS entitlement
    )
    SELECT result || jsonb_build_object(
      'ai_monthly_tokens_used', coalesce(sum(usage.input_tokens + usage.output_tokens), 0),
      'ai_monthly_tokens_cap', coalesce(sum(budgets.cap), 0),
      'ai_monthly_budgets_exhausted', count(*) FILTER (WHERE usage.token_blocked_at IS NOT NULL OR
        (budgets.cap > 0 AND coalesce(usage.input_tokens + usage.output_tokens, 0) >= budgets.cap))
    ) INTO result FROM budgets FULL JOIN
      (SELECT * FROM public.ai_usage WHERE period = utc_month) AS usage USING (tenant_id);
  WHEN 'inventory' THEN
    SELECT jsonb_build_object(
      'channels', (SELECT count(*) FROM public.channels WHERE deleted_at IS NULL),
      'channels_active', (SELECT count(*) FROM public.channels WHERE deleted_at IS NULL AND status = 'active'),
      'channels_disabled', (SELECT count(*) FROM public.channels WHERE deleted_at IS NULL AND status <> 'active'),
      'contacts', (SELECT count(*) FROM public.contacts),
      'conversations', (SELECT count(*) FROM public.conversations)
    ) INTO result;
  ELSE
    RAISE EXCEPTION 'Unknown metrics group';
  END CASE;
  RETURN result;
END
$$;

REVOKE ALL ON FUNCTION public.ops_launch_counts(text) FROM PUBLIC, app_user;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'boat_metrics') THEN
    GRANT EXECUTE ON FUNCTION public.ops_launch_counts(text) TO boat_metrics;
  END IF;
END
$$;
