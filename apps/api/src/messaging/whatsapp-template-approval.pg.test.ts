import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = (name: string) => readFileSync(resolve(__dirname, '../database/migrations', name), 'utf8');

test('template approval migrates legacy values before enforcing vocabulary', async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  await pg.exec(`CREATE ROLE app_user;
    CREATE TABLE tenants(id uuid PRIMARY KEY);
    CREATE TABLE channels(id uuid PRIMARY KEY, tenant_id uuid NOT NULL, type text,
      status text, credentials_enc text, deleted_at timestamptz);
    CREATE TABLE plans(id int PRIMARY KEY, price_cents int, limits jsonb);
    CREATE TABLE subscriptions(plan_id int, status text, current_period_end timestamptz);
    INSERT INTO plans VALUES (1, 100, '{"ai":12}'), (2, 0, '{"ai":2}');
    INSERT INTO subscriptions VALUES
      (1, 'active', now()+interval '1 day'), (1, 'active', now()-interval '1 day'),
      (1, 'canceled', now()+interval '1 day'), (2, 'active', now()+interval '1 day');
    INSERT INTO tenants VALUES ('11111111-1111-4111-8111-111111111111');
    INSERT INTO channels VALUES ('22222222-2222-4222-8222-222222222222',
      '11111111-1111-4111-8111-111111111111','whatsapp','active',null,null);`);
  await pg.exec(migration('011_templates_and_causality.sql').split('ALTER TABLE domain_events')[0]);
  for (const name of [
    '020_template_support.sql', '071_template_components.sql', '072_template_draft_revision.sql',
    '126_template_quality.sql', '127_template_organization.sql', '128_template_history.sql',
    '129_whatsapp_template_sync.sql', '130_template_sync_failures.sql',
  ]) await pg.exec(migration(name));
  await pg.exec(`INSERT INTO whatsapp_templates(tenant_id,channel_id,name,language,category,body,status,error)
    SELECT tenant_id,id,v.name,'en','UTILITY','Test',v.status,v.error FROM channels
    CROSS JOIN (VALUES ('one','approved',null), ('two','SOMETHING_NEW',null), ('three','REJECTED','Legacy reason'))
      AS v(name,status,error)`);
  const approval = migration('141_whatsapp_template_approval.sql');
  await pg.exec(approval);
  await pg.exec(migration('142_subscription_limits_snapshot.sql'));
  const rows = () => pg.query('SELECT name,status,provider_status,rejection_reason FROM whatsapp_templates ORDER BY name');
  const expected = [
    { name: 'one', status: 'APPROVED', provider_status: null, rejection_reason: null },
    { name: 'three', status: 'REJECTED', provider_status: null, rejection_reason: 'Legacy reason' },
    { name: 'two', status: 'UNKNOWN', provider_status: 'SOMETHING_NEW', rejection_reason: null },
  ];
  assert.deepEqual((await rows()).rows, expected);
  await assert.rejects(pg.exec("UPDATE whatsapp_templates SET status='INVALID'"), /whatsapp_templates_status_vocabulary/);
  await pg.exec(approval);
  assert.deepEqual((await rows()).rows, expected);
  assert.deepEqual((await pg.query('SELECT limits_snapshot FROM subscriptions WHERE limits_snapshot IS NOT NULL')).rows,
    [{ limits_snapshot: { ai: 12 } }]);
});
