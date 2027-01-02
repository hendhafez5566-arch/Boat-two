import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { AuthedRequest } from '../common/types';

test('template drafts isolate tenants and remain recoverable without resubmitting', async (t) => {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://test:test@localhost/test',
    REDIS_URL: 'redis://localhost:6379',
    JWT_SECRET: 'test-only-secret-not-used-for-delivery',
    ENCRYPTION_KEY: '0'.repeat(64),
    EXTERNAL_DELIVERY_ENABLED: 'true',
    META_APP_ID: '500',
  });
  const { syncWhatsAppTemplate } = await import('./whatsapp-template-sync');
  const { TemplatesController } = await import('./templates.controller');
  const { WhatsAppTemplateSyncWorker } = await import('./whatsapp-template-sync.worker');
  const pg = new PGlite();
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  const channel = '33333333-3333-4333-8333-333333333333';
  const foreign = '44444444-4444-4444-8444-444444444444';
  const owner = { user: { tenantId: a, userId: a, role: 'owner' } } as AuthedRequest;
  const other = { user: { tenantId: b, role: 'admin' } } as AuthedRequest;
  await pg.exec(`CREATE ROLE app_user; CREATE TABLE tenants(id uuid PRIMARY KEY);
    CREATE TABLE plans(id uuid PRIMARY KEY, price_cents int, limits jsonb);
    CREATE TABLE subscriptions(plan_id uuid, status text, current_period_end timestamptz);
    CREATE TABLE channels(id uuid PRIMARY KEY, tenant_id uuid NOT NULL, type text, status text, name text, settings jsonb, credentials_enc text,deleted_at timestamptz);
    INSERT INTO tenants VALUES ('${a}'), ('${b}');
    INSERT INTO channels VALUES ('${channel}','${a}','whatsapp','active','Test', '{}','encrypted'),
      ('${foreign}','${b}','whatsapp','disabled','Other', '{}','encrypted');
    ALTER TABLE channels ENABLE ROW LEVEL SECURITY;
    CREATE POLICY channels_isolated ON channels USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
    GRANT SELECT, UPDATE ON channels TO app_user;`);
  for (const name of [
    '011_templates_and_causality.sql',
    '020_template_support.sql',
    '071_template_components.sql',
    '072_template_draft_revision.sql',
    '126_template_quality.sql',
    '127_template_organization.sql',
    '128_template_history.sql',
    '129_whatsapp_template_sync.sql',
    '130_template_sync_failures.sql',
    '141_whatsapp_template_approval.sql',
    '142_subscription_limits_snapshot.sql',
  ]) {
    const schema = readFileSync(resolve(__dirname, '../database/migrations', name), 'utf8');
    await pg.exec(name.startsWith('011') ? schema.split('ALTER TABLE domain_events')[0] : schema);
  }
  await pg.exec(`CREATE TABLE messages(tenant_id uuid, channel_id uuid, direction text, is_internal boolean, content jsonb, status text, error text, created_at timestamptz DEFAULT now());
    ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
    CREATE POLICY messages_isolated ON messages USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
    GRANT SELECT ON messages TO app_user;
    INSERT INTO messages(tenant_id,channel_id,direction,is_internal,content,status) VALUES
    ('${a}','${channel}','out',false,'{"template":{"name":"qa_draft","language":"ar"}}','read'),
    ('${a}','${channel}','out',false,'{"template":{"name":"qa_draft","language":"ar"}}','failed'),
    ('${a}','${channel}','out',true,'{"template":{"name":"qa_draft","language":"ar"}}','sent'),
    ('${b}','${foreign}','out',false,'{"template":{"name":"qa_draft","language":"ar"}}','sent');`);
  await pg.exec(`CREATE TABLE campaigns(id uuid DEFAULT gen_random_uuid(), tenant_id uuid, channel_id uuid, name text, status text, content jsonb);
    CREATE TABLE sequences(id uuid DEFAULT gen_random_uuid(), tenant_id uuid, channel_id uuid, name text, status text, steps jsonb);
    CREATE TABLE automation_rules(id uuid DEFAULT gen_random_uuid(), tenant_id uuid, name text, enabled boolean, actions jsonb);
    CREATE TABLE flows(id uuid, tenant_id uuid, name text, status text, channel_ids uuid[], draft_graph jsonb, published_version_id uuid);
    CREATE TABLE flow_versions(id uuid, flow_id uuid, tenant_id uuid, channel_ids uuid[], graph jsonb);
    GRANT SELECT ON flows, flow_versions TO app_user;
    INSERT INTO flows VALUES ('00000000-0000-4000-8000-000000000001','${a}','Booking bot','published',ARRAY['${channel}'::uuid],
      '{"nodes":[{"type":"template","data":{"name":"qa_draft"}}]}','00000000-0000-4000-8000-000000000002');
    INSERT INTO flow_versions VALUES ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','${a}',ARRAY['${channel}'::uuid],
      '{"nodes":[],"policy":{"businessHours":{"offHoursGraph":{"nodes":[{"type":"template","data":{"name":"qa_draft","language":"ar"}}]}}}}');
    GRANT SELECT ON campaigns, sequences, automation_rules TO app_user;
    INSERT INTO campaigns(tenant_id,channel_id,name,status,content) VALUES
      ('${a}','${channel}','Booking campaign','draft','{"template":{"name":"qa_draft","language":"ar","bodyParams":[]}}'),
      ('${a}','${channel}','Wrong language','draft','{"template":{"name":"qa_draft","language":"en"}}'),
      ('${b}','${channel}','Wrong tenant','draft','{"template":{"name":"qa_draft","language":"ar"}}');
    INSERT INTO sequences(tenant_id,channel_id,name,status,steps) VALUES
      ('${a}','${channel}','Booking sequence','active','[{"content":{"template":{"name":"qa_draft","language":"ar"}}}]');
    INSERT INTO automation_rules(tenant_id,name,enabled,actions) VALUES
      ('${a}','Booking automation',true,'[{"type":"branch","then":[{"type":"delay","actions":[{"type":"whatsapp_template","channelId":"${channel}","template":{"name":"qa_draft","language":"ar"}}]}],"otherwise":[]}]'),
      ('${a}','Wrong channel',true,'[{"type":"whatsapp_template","channelId":"${foreign}","template":{"name":"qa_draft","language":"ar"}}]');`);
  const db = {
      query: (sql: string, params: unknown[]) => pg.query(sql, params),
      withTenant(
        tenant: string,
        work: (c: { query: (sql: string, params?: unknown[]) => Promise<unknown> }) => unknown,
      ) {
        return pg.transaction(async (tx) => {
          await tx.exec('SET LOCAL ROLE app_user');
          await tx.query("SELECT set_config('app.tenant_id',$1,true)", [tenant]);
          return work({
            query: async (sql, params) => {
              const result = await tx.query(sql, params);
              return { ...result, rowCount: result.affectedRows || result.rows.length };
            },
          });
        });
      },
    } as never;
  const channels = { credentials: () => ({ wabaId: '900', accessToken: 'synthetic-token' }) } as never;
  const controller = new TemplatesController(db, channels);
  const worker = new WhatsAppTemplateSyncWorker(db, channels);
  const draft = {
    name: 'qa_draft',
    language: 'ar',
    category: 'UTILITY',
    body: 'حجز {{1}} مؤكد.',
    examples: ['QA-47'],
  };
  let targetedStatus = 'PAUSED';
  let providerQuality = 'RED';
  let pagedRefresh = false;
  let providerUnavailable = false;
  const calls: Array<{ url: string; headers?: HeadersInit }> = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    calls.push({ url: String(input), headers: init?.headers });
    assert.equal(new URL(input).hostname, 'graph.facebook.com');
    if (input.includes('/500/uploads')) return Response.json({ id: 'upload:abc?sig=xyz' });
    if (input.includes('/upload:abc')) return Response.json({ h: '2:synthetic-media-reference' });
    if (init?.method === 'POST') return Response.json({ id: '991' });
    if (providerUnavailable) return Response.json({ error: { message: 'Synthetic provider details' } }, { status: 503 });
    if (new URL(input).searchParams.get('name') === 'targeted') return Response.json({
      data: [{
        id: '994', name: 'targeted', language: 'ar', category: 'UTILITY', status: targetedStatus,
        rejected_reason: 'synthetic '.repeat(100), components: [{ type: 'BODY', text: 'Provider text' }],
      }],
    });
    const after = new URL(input).searchParams.get('after');
    if (pagedRefresh && !after) return Response.json({
      data: [], paging: { next: 'https://example.test/ignored', cursors: { after: 'worker-page' } },
    });
    if (after === 'qa-start') return Response.json({
      data: [],
      paging: { next: 'https://example.test/ignored', cursors: { after: 'qa-end' } },
    });
    if (after === 'qa-end') return Response.json({ data: [], paging: { cursors: { after: 'unused' } } });
    return Response.json({
      data: [
        {
          id: '992',
          name: 'qa_draft_copy',
          language: 'ar',
          category: 'UTILITY',
          status: 'APPROVED',
          components: [{ type: 'BODY', text: 'Provider text' }],
        },
        {
          id: '993',
          name: 'qa_rejected',
          language: 'ar',
          category: 'UTILITY',
          status: 'REJECTED',
          rejected_reason: 'Synthetic reason',
          quality_score: { score: providerQuality },
          components: [{ type: 'BODY', text: 'Provider text' }],
        },
      ],
    });
  });
  try {
    assert.deepEqual(Reflect.getMetadata('roles', TemplatesController), ['owner', 'admin']);
    assert.deepEqual(await controller.analytics(owner, channel, '30'), { days: 30, rows: [{ name:'qa_draft',language:'ar',total:2,queued:0,sent:1,delivered:1,read:1,failed:1 }] });
    await assert.rejects(controller.analytics(other, channel, '30'), /channel not found/i);
    await assert.rejects(controller.analytics(owner, channel, '91'));
    const first = await controller.create(owner, channel, draft);
    const portable = await controller.exportDraft(owner, channel, first.id);
    const preview = await controller.previewImport(owner, channel, portable);
    assert.equal(preview.body, draft.body);
    assert.deepEqual(preview.components, first.components);
    assert.equal((await controller.list(owner, channel)).length, 1);
    assert.ok(!JSON.stringify(portable).includes(channel));
    await assert.rejects(controller.exportDraft(other, channel, first.id), /channel not found/i);
    await assert.rejects(controller.previewImport(owner, channel, { ...portable, version: 2 }));
    await assert.rejects(controller.previewImport(owner, channel, {
      ...portable, draft: { ...portable.draft, header: { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['test-handle'] } } },
    }), /text header/i);
    await assert.rejects(controller.create(owner, channel, draft), /already uses/i);
    await assert.rejects(controller.list(other, channel), /channel not found/i);
    assert.deepEqual(await controller.list(other, foreign), []);
    await assert.rejects(controller.archive(other, foreign, first.id, { revision: 1 }), /changed/);
    const organization = { revision: 1, folder: 'Bookings', tags: ['VIP', 'vip'], favorite: true };
    await assert.rejects(controller.organize(other, channel, first.id, organization), /channel not found/i);
    const organized = await controller.organize(owner, channel, first.id, organization);
    assert.deepEqual(organized.tags, ['vip']);
    assert.equal(organized.folder, 'Bookings');
    assert.equal(organized.favorite, true);
    assert.equal(organized.organization_revision, 2);
    await assert.rejects(controller.organize(owner, channel, first.id, organization), /changed/);
    const edited = await controller.edit(owner, channel, first.id, {
      revision: 1,
      draft: { ...draft, body: 'تم تأكيد الحجز {{1}}.' },
    });
    assert.equal(edited.revision, 2);
    const history = await controller.history(owner, channel, first.id);
    assert.deepEqual(history.entries.map(entry => entry.action), ['updated', 'updated', 'created']);
    assert.equal(history.entries[0].snapshot.body, 'تم تأكيد الحجز {{1}}.');
    assert.equal(history.entries[1].snapshot.folder, 'Bookings');
    assert.equal(history.truncated, false);
    const references = await controller.references(owner, channel, first.id);
    assert.deepEqual(references.entries.map(({ kind, name, status }) => [kind, name, status]), [
      ['automation', 'Booking automation', 'active'], ['campaign', 'Booking campaign', 'draft'],
      ['flow', 'Booking bot', 'draft'], ['flow', 'Booking bot', 'published'],
      ['sequence', 'Booking sequence', 'active'],
    ]);
    await assert.rejects(controller.references(other, foreign, first.id), /template not found/i);
    const usage = await controller.usage(owner, channel, first.id, '30');
    assert.equal(usage.rows.length, 1);
    assert.deepEqual(usage.failures, [{ reason: 'UNKNOWN', count: 1 }]);
    await pg.exec("UPDATE messages SET error='private provider detail' WHERE status='failed'");
    assert.deepEqual((await controller.usage(owner, channel, first.id, '30')).failures, [{ reason: 'OTHER', count: 1 }]);
    await pg.exec("UPDATE messages SET error='TEMPLATE_DEFINITION_INVALID' WHERE status='failed'");
    assert.deepEqual((await controller.usage(owner, channel, first.id, '30')).failures, [{ reason: 'TEMPLATE_DEFINITION_INVALID', count: 1 }]);
    assert.deepEqual({ ...usage.rows[0], day: undefined },
      { day: undefined, total: 2, queued: 0, sent: 1, delivered: 1, read: 1, failed: 1 });
    await assert.rejects(controller.usage(other, foreign, first.id, '30'), /template not found/i);
    await assert.rejects(controller.history(other, foreign, first.id), /template not found/i);
    const copy = await controller.create(owner, channel, { ...draft, name: 'qa_draft_copy' });
    await controller.archive(owner, channel, copy.id, { revision: 1 });
    await assert.rejects(controller.restore(owner, channel, copy.id, { revision: 1 }), /changed/);
    await controller.restore(owner, channel, copy.id, { revision: 2 });
    assert.equal(
      (await controller.list(owner, channel)).find((row: { id: string }) => row.id === copy.id)
        .status,
      'DRAFT',
    );
    const copyHistory = await controller.history(owner, channel, copy.id);
    const original = copyHistory.entries.find(entry => entry.action === 'created')!;
    const archived = copyHistory.entries.find(entry => entry.snapshot.status === 'ARCHIVED')!;
    await controller.edit(owner, channel, copy.id, {
      revision: 3,
      draft: { ...draft, name: 'qa_draft_copy', body: 'Updated {{1}}', examples: ['Updated'] },
    });
    await controller.organize(owner, channel, copy.id, organization);
    await assert.rejects(controller.restoreVersion(other, channel, copy.id, original.id, { revision: 4 }), /channel not found/i);
    await assert.rejects(controller.restoreVersion(owner, channel, first.id, original.id, { revision: 2 }), /no longer available/i);
    await assert.rejects(controller.restoreVersion(owner, channel, copy.id, archived.id, { revision: 4 }), /no longer available/i);
    await assert.rejects(controller.restoreVersion(owner, channel, copy.id, original.id, { revision: 3 }), /no longer available/i);
    assert.deepEqual(await controller.restoreVersion(owner, channel, copy.id, original.id, { revision: 4 }), {
      id: copy.id, revision: 5,
    });
    const restoredDraft = (await controller.list(owner, channel)).find(row => row.id === copy.id);
    assert.equal(restoredDraft.body, draft.body);
    assert.deepEqual(restoredDraft.examples, draft.examples);
    assert.equal(restoredDraft.components[0].text, draft.body);
    assert.equal(restoredDraft.folder, organization.folder);
    assert.equal(restoredDraft.status, 'DRAFT');
    assert.equal((await controller.history(owner, channel, copy.id)).entries[0].snapshot.body, draft.body);
    const sync = await controller.sync(owner, channel);
    const providerCall = calls.find(call => call.url.includes('fields='));
    assert.match(new URL(providerCall!.url).searchParams.get('fields')!, /quality_score/);
    const rejected = (await controller.list(owner, channel)).find(row => row.provider_id === '993');
    assert.equal(rejected.quality_score, 'RED');
    assert.equal(sync.skippedDrafts, 1);
    assert.equal(
      (await controller.list(owner, channel)).find(
        (row: { name: string }) => row.name === 'qa_rejected',
      ).error,
      'Synthetic reason',
    );
    const { lastManualSyncAt: repeatedSyncAt, ...repeated } = await controller.sync(owner, channel);
    assert.deepEqual(repeated, { synced: 0, skippedDrafts: 1, unchanged: 1, moreAvailable: false, nextCursor: null });
    assert.ok(repeatedSyncAt && Number.isFinite(Date.parse(repeatedSyncAt)));
    assert.equal((await controller.availability(owner, channel)).lastManualSyncAt, repeatedSyncAt);
    const afterRepeat = (await controller.list(owner, channel)).find(row => row.id === rejected.id);
    assert.equal(afterRepeat.revision, rejected.revision);
    assert.deepEqual(afterRepeat.updated_at, rejected.updated_at);
    providerQuality = 'YELLOW';
    const changed = await controller.sync(owner, channel);
    assert.equal(changed.synced, 1);
    const afterChange = (await controller.list(owner, channel)).find(row => row.id === rejected.id);
    assert.equal(afterChange.quality_score, 'YELLOW');
    assert.equal(afterChange.revision, rejected.revision + 1);
    await controller.submit(owner, channel, first.id);
    await assert.rejects(controller.submit(owner, channel, first.id), /already submitted/);
    await assert.rejects(controller.archive(owner, channel, first.id, { revision: 3 }), /changed/);
    assert.equal(calls.filter((call) => call.url.includes('/message_templates')).length, 4);
    const { lastManualSyncAt: continuedSyncAt, ...continued } = await controller.sync(owner, channel, 'qa-start');
    assert.deepEqual(continued, { synced: 0, skippedDrafts: 0, unchanged: 0, moreAvailable: false, nextCursor: null });
    assert.ok(continuedSyncAt && Number.isFinite(Date.parse(continuedSyncAt)));
    assert.equal((await controller.availability(owner, channel)).lastManualSyncAt, continuedSyncAt);
    assert.deepEqual(calls.slice(-2).map(call => new URL(call.url).searchParams.get('after')), ['qa-start', 'qa-end']);
    providerQuality = 'GREEN';
    pagedRefresh = true;
    await worker.tick();
    assert.equal((await controller.availability(owner, channel)).lastAutomaticSyncAt, null);
    const afterFirstPage = calls.length;
    await worker.tick();
    assert.equal(calls.length, afterFirstPage);
    await pg.query('UPDATE channels SET template_sync_due_at=now() WHERE id=$1', [channel]);
    await worker.tick();
    assert.equal(new URL(calls.at(-1)!.url).searchParams.get('after'), 'worker-page');
    const refreshed = (await controller.list(owner, channel)).find(row => row.id === rejected.id);
    assert.equal(refreshed.quality_score, 'GREEN');
    assert.equal(refreshed.revision, afterChange.revision + 1);
    assert.ok((await controller.availability(owner, channel)).lastAutomaticSyncAt);
    const afterWorkerCalls = calls.length;
    await worker.tick();
    assert.equal(calls.length, afterWorkerCalls);
    const originalSync = (await controller.availability(owner, channel)).lastAutomaticSyncAt;
    providerUnavailable = true;
    await pg.query('UPDATE channels SET template_sync_due_at=now() WHERE id=$1', [channel]);
    await worker.tick();
    const retry = await controller.availability(owner, channel);
    assert.deepEqual(retry.lastAutomaticSyncAt, originalSync);
    assert.ok(retry.automaticSyncRetryAt && new Date(retry.automaticSyncRetryAt).getTime() > Date.now());
    assert.ok(!JSON.stringify(retry).includes('Synthetic provider details'));
    pagedRefresh = false;
    providerUnavailable = false;
    await pg.query('UPDATE channels SET template_sync_due_at=now() WHERE id=$1', [channel]);
    await worker.tick();
    assert.equal((await controller.availability(owner, channel)).automaticSyncRetryAt, null);
    await assert.rejects(
      controller.uploadMedia(owner, channel, 'IMAGE', {
        originalname: 'fake.png',
        mimetype: 'image/png',
        buffer: Buffer.from('fake'),
      }),
      /Invalid template media/,
    );
    assert.deepEqual(
      await controller.uploadMedia(owner, channel, 'DOCUMENT', {
        originalname: 'synthetic.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('%PDF-1.7\n'),
      }),
      { h: '2:synthetic-media-reference' },
    );
    assert.equal(new Headers(calls.at(-1)?.headers).get('file_offset'), '0');
  } finally {
    const syncTarget = () => syncWhatsAppTemplate(
    db, a, channel, { wabaId: '900', accessToken: 'synthetic-token' }, 'targeted', 'ar',
  );
  const readTarget = async () => (await pg.query<{
    status: string; provider_status: string; revision: number;
    decided_at: Date; last_synced_at: Date; rejection_reason: string;
  }>("SELECT status,provider_status,revision,decided_at,last_synced_at,rejection_reason FROM whatsapp_templates WHERE name='targeted'")).rows[0];
  assert.equal(await syncTarget(), true);
  const paused = await readTarget();
  assert.equal(paused.status, 'PAUSED');
  assert.equal(paused.rejection_reason, 'synthetic '.repeat(100));
  assert.ok(paused.last_synced_at);
  assert.ok(paused.decided_at);
  assert.equal(await syncTarget(), true);
  assert.deepEqual(await readTarget(), paused);
  targetedStatus = 'SOMETHING_NEW';
  assert.equal(await syncTarget(), true);
  const unknown = await readTarget();
  assert.equal(unknown.status, 'UNKNOWN');
  assert.equal(unknown.provider_status, 'SOMETHING_NEW');
  assert.equal(unknown.revision, paused.revision + 1);
  assert.deepEqual(unknown.decided_at, paused.decided_at);

  await pg.close();
  }
});
