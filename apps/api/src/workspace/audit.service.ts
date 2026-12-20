import type { PoolClient } from 'pg';

export async function recordAudit(client: PoolClient, actor: string | null, action: string, target: string,
  targetId: string | null, metadata: Record<string, unknown> = {}) {
  await client.query(`
    INSERT INTO audit_events (tenant_id, actor_user_id, actor_label, action, target_type, target_id, metadata)
    VALUES (current_setting('app.tenant_id')::uuid, $1,
      COALESCE((SELECT concat_ws(' · ', NULLIF(full_name, ''), email) FROM users WHERE id = $1), 'System'),
      $2, $3, $4, $5)
  `, [actor, action, target, targetId, JSON.stringify(metadata)]);
}
