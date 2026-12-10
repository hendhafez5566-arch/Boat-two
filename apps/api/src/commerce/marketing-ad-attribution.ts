import type { PoolClient } from 'pg';

export async function readAdAttribution(
  client: PoolClient,
  tenantId: string,
  from: string,
  until: string,
) {
  const { rows } = await client.query(
    `WITH bounds AS (
       SELECT $2::date::timestamp AT TIME ZONE 'UTC' AS start_at,
              ($3::date + 1)::timestamp AT TIME ZONE 'UTC' AS end_at
     ), referrals AS (
       SELECT m.conversation_id, cv.contact_id, m.content #>> '{metaAdReferral,adId}' AS ad_id
       FROM messages m
       JOIN conversations cv ON cv.id=m.conversation_id AND cv.tenant_id=m.tenant_id
                             AND cv.channel_id=m.channel_id
       JOIN channels ch ON ch.id=m.channel_id AND ch.tenant_id=m.tenant_id AND ch.type='whatsapp'
       CROSS JOIN bounds
       WHERE m.tenant_id=$1 AND m.direction='in'
         AND m.created_at>=start_at AND m.created_at<end_at
         AND (m.content #>> '{metaAdReferral,adId}') ~ '^[0-9]{1,32}$'
     ), attributed_orders AS (
       SELECT o.status, o.snapshot->>'currency' AS currency,
              CASE WHEN (o.snapshot->>'totalCents') ~ '^[0-9]{1,30}$'
                   THEN (o.snapshot->>'totalCents')::numeric END AS value_minor,
              source.ad_id
       FROM commerce_orders o
       JOIN conversations cv ON cv.tenant_id=o.tenant_id AND cv.contact_id=o.contact_id
          AND cv.id::text=o.request #>> '{origin,conversationId}'
          AND cv.channel_id::text=o.request #>> '{origin,channelId}'
       JOIN channels ch ON ch.id=cv.channel_id AND ch.tenant_id=o.tenant_id AND ch.type='whatsapp'
       CROSS JOIN bounds
       CROSS JOIN LATERAL (
         SELECT m.content #>> '{metaAdReferral,adId}' AS ad_id
         FROM messages m
         WHERE m.tenant_id=o.tenant_id AND m.conversation_id=cv.id AND m.channel_id=cv.channel_id
           AND m.direction='in' AND (m.content #>> '{metaAdReferral,adId}') ~ '^[0-9]{1,32}$'
           AND m.created_at<=o.created_at AND m.created_at>=o.created_at-interval '168 hours'
         ORDER BY m.created_at DESC,m.seq DESC LIMIT 1
       ) source
       WHERE o.tenant_id=$1 AND o.status<>'cancelled' AND o.created_at>=start_at AND o.created_at<end_at
     ), traffic AS (
       SELECT ad_id,count(DISTINCT conversation_id)::int AS conversations,
         count(DISTINCT contact_id)::int AS contacts FROM referrals GROUP BY ad_id
     ), sales AS (
       SELECT ad_id,count(*)::int AS orders,count(*) FILTER(WHERE status='completed')::int AS completed
       FROM attributed_orders GROUP BY ad_id
     ), totals AS (
       SELECT ad_id,currency,sum(value_minor)::text AS total FROM attributed_orders
       WHERE status='completed' AND currency ~ '^[A-Z]{3}$' AND value_minor IS NOT NULL
       GROUP BY ad_id,currency
     ), values_by_ad AS (
       SELECT ad_id,jsonb_object_agg(currency,total) AS amounts FROM totals GROUP BY ad_id
     )
     SELECT coalesce(traffic.ad_id,sales.ad_id) AS "adId",
       coalesce(conversations,0) AS conversations,coalesce(contacts,0) AS contacts,
       coalesce(orders,0) AS orders,coalesce(completed,0) AS completed,
       coalesce(amounts,'{}'::jsonb) AS "completedValueMinor"
     FROM traffic FULL JOIN sales USING(ad_id)
     LEFT JOIN values_by_ad ON values_by_ad.ad_id=coalesce(traffic.ad_id,sales.ad_id)
     ORDER BY conversations DESC, orders DESC, "adId" LIMIT 501`,
    [tenantId, from, until],
  );
  return { items: rows.slice(0, 500), partial: rows.length > 500 };
}
