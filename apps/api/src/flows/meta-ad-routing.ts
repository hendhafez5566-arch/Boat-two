import type { PoolClient } from 'pg';
import type { FlowGraph } from './engine';

type AdFlow = { flow_id: string; version_id: string; graph: FlowGraph };

export async function findMetaAdRoutes(
  c: PoolClient,
  tenantId: string,
  adId: string,
  channelId: string,
) {
  return (
    await c.query<AdFlow>(
      `SELECT DISTINCT f.id AS flow_id, v.id AS version_id, v.graph
             FROM marketing_meta_ad_routes r
             JOIN marketing_meta_ad_accounts a ON a.id=r.account_id AND a.tenant_id=r.tenant_id
             JOIN flows f ON f.id=r.flow_id
             JOIN flow_versions v ON v.id=f.published_version_id
            WHERE r.tenant_id=$1 AND r.provider_ad_id=$2 AND a.disconnected_at IS NULL
              AND f.status='published' AND NOT f.is_component
              AND (cardinality(v.channel_ids)=0 OR $3=ANY(v.channel_ids))
            LIMIT 2`,
      [tenantId, adId, channelId],
    )
  ).rows;
}
