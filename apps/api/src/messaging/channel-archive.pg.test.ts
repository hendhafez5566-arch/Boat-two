import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

test('archive preserves history, tenant isolation, lookup privileges and reusable account identity; queued sends fail closed', async () => {
  Object.assign(process.env, {
    NODE_ENV: 'test', DATABASE_URL: 'postgres://test:test@localhost/test',
    REDIS_URL: 'redis://localhost:6379', JWT_SECRET: 'synthetic-app-key-'.repeat(2),
    ENCRYPTION_KEY: '0'.repeat(64), EXTERNAL_DELIVERY_ENABLED: 'true',
  });
  const { ChannelsService } = await import('./channels.service');
  const { CryptoService } = await import('./crypto.service');
  const { OutboundService } = await import('./outbound.service');
  const { WebhooksController } = await import('./webhooks.controller');
  const pg = new PGlite();
  const tenant = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
  const web = '33333333-3333-4333-8333-333333333333', wa = '44444444-4444-4444-8444-444444444444';
  const contact = '55555555-5555-4555-8555-555555555555', conversation = '66666666-6666-4666-8666-666666666666';
  const message = '77777777-7777-4777-8777-777777777777';
  const webConversation = '88888888-8888-4888-8888-888888888888', webMessage = '99999999-9999-4999-8999-999999999999';
  const migrate = (file: string) => pg.transaction(tx => tx.exec(readFileSync(join(__dirname, '../database/migrations', file), 'utf8')));
  try {
    await pg.exec('CREATE ROLE app_user; CREATE ROLE unprivileged; CREATE TABLE tenants(id uuid PRIMARY KEY); CREATE TABLE users(id uuid PRIMARY KEY); GRANT SELECT,UPDATE ON tenants TO app_user;');
    await migrate('003_channels_messaging.sql');
    const constraints = (await pg.query<{conname: string}>("SELECT conname FROM pg_constraint WHERE conrelid = 'channels'::regclass ORDER BY conname")).rows.map(r => r.conname);
    console.log('003 channels constraints:', constraints.join(', '));
    assert.ok(constraints.includes('channels_type_external_id_key'));
    await migrate('140_channel_archive.sql');
    await migrate('140_channel_archive.sql');
    const permissions = (await pg.query<{ app: boolean; outsider: boolean }>(
      "SELECT has_function_privilege('app_user','channel_lookup(text,text)','EXECUTE') AS app, has_function_privilege('unprivileged','channel_lookup(text,text)','EXECUTE') AS outsider",
    )).rows[0];
    assert.deepEqual(permissions, { app: true, outsider: false });
    // Apply the actual durable job migration; supply only the later columns and
    // consent relation needed to exercise its worker's real SQL.
    await pg.exec(`ALTER TABLE messages ADD COLUMN is_internal boolean DEFAULT false;
      ALTER TABLE conversations ADD COLUMN crm_initiated boolean NOT NULL DEFAULT false;
      ALTER TABLE contacts ADD COLUMN archived_at timestamptz, ADD COLUMN merged_into_id uuid;
      ALTER TABLE contact_channels ADD COLUMN blocked_at timestamptz;
      CREATE TABLE contact_consents(contact_id uuid,channel_id uuid,status text);
      GRANT SELECT ON contact_consents TO app_user;
      INSERT INTO tenants VALUES ('${tenant}'), ('${other}');`);
    await migrate('008_webhook_jobs.sql');
    await migrate('009_durable_events.sql');
    await pg.exec(`INSERT INTO channels(id,tenant_id,type,name,external_id)
      VALUES ('${web}','${tenant}','web','Original website','site-key'),
             ('${wa}','${tenant}','whatsapp','Original WhatsApp','555123');
      INSERT INTO contacts(id,tenant_id,name) VALUES ('${contact}','${tenant}','Synthetic contact');
      INSERT INTO contact_channels(tenant_id,contact_id,channel_id,external_id)
      VALUES ('${tenant}','${contact}','${web}','visitor-test'),
             ('${tenant}','${contact}','${wa}','555000');
      INSERT INTO conversations(id,tenant_id,channel_id,contact_id)
      VALUES ('${conversation}','${tenant}','${wa}','${contact}'), ('${webConversation}','${tenant}','${web}','${contact}');
      INSERT INTO messages(id,tenant_id,conversation_id,channel_id,direction,sender_type,type,content,status)
      VALUES ('${message}','${tenant}','${conversation}','${wa}','out','agent','text','{"text":"Retained history"}','queued'),
             ('${webMessage}','${tenant}','${webConversation}','${web}','in','contact','text','{"text":"Retained website history"}','received');
      INSERT INTO outbound_jobs(tenant_id,message_id) VALUES ('${tenant}','${message}');
      INSERT INTO webhook_jobs(tenant_id,channel_id,dedupe_key,payload,attempts)
      VALUES ('${tenant}','${wa}','old-job','{"kind":"message","channelType":"whatsapp","externalChannelId":"555123","contactExternalId":"555000","content":{"text":"Old queued webhook"}}',4);`);
    const db = {
      query: (sql: string, args: unknown[]) => pg.transaction(async tx => {
        await tx.exec('SET LOCAL ROLE app_user');
        return tx.query(sql, args);
      }),
      withTenant: (id: string, fn: (c: {query: (sql: string, args?: unknown[]) => Promise<unknown>}) => Promise<unknown>) => pg.transaction(async tx => {
        await tx.exec('SET LOCAL ROLE app_user');
        await tx.query("SELECT set_config('app.tenant_id',$1,true)", [id]);
        return fn({ query: async (sql, args = []) => {
          const result = await tx.query(sql, args);
          return { ...result, rowCount: result.affectedRows || result.rows.length };
        } });
      }),
    };
    await pg.exec('ALTER TABLE channels ADD COLUMN waba_id text');
    const counts: number[] = [];
    const channels = new ChannelsService(db as never, {
      assertWithinLimit: (_c: unknown, type: string, count: number) => {
        assert.equal(type, 'channels');
        counts.push(count);
        if (count >= 2) throw new ForbiddenException('PLAN_LIMIT');
      },
    } as never, new CryptoService());
    const replacement = { type: 'whatsapp' as const, name: 'Replacement', credentials: { phoneNumberId: '555123', accessToken: 'synthetic-provider-token' } };
    await assert.rejects(channels.create(tenant, replacement), ForbiddenException);
    await assert.rejects(channels.remove(other, wa), NotFoundException);
    assert.equal((await channels.list(tenant)).length, 2);
    assert.equal((await channels.lookup('web', 'site-key'))?.id, web);
    assert.deepEqual(await channels.remove(tenant, wa), { removed: true });
    assert.equal(await channels.lookup('whatsapp', '555123'), null);
    assert.deepEqual((await channels.list(tenant)).map(row => row.id), [web]);
    await assert.rejects(channels.remove(tenant, wa), NotFoundException);
    await assert.rejects(channels.update(tenant, wa, { status: 'active' }), NotFoundException);
    await assert.rejects(channels.reconnect(tenant, wa, 'synthetic-provider-token'), NotFoundException);
    const newChannel = await channels.create(tenant, replacement);
    assert.notEqual(newChannel.id, wa);
    assert.deepEqual(counts, [2, 1]);
    assert.deepEqual(await channels.remove(tenant, web), { removed: true });
    assert.equal(await channels.lookup('web', 'site-key'), null);
    assert.equal((await pg.query('SELECT id FROM conversations WHERE id=$1', [webConversation])).rows.length, 1);
    assert.deepEqual((await pg.query('SELECT content FROM messages WHERE id=$1', [webMessage])).rows[0], { content: { text: 'Retained website history' } });
    assert.equal((await pg.query('SELECT * FROM contact_channels WHERE channel_id=$1', [web])).rows.length, 1);
    assert.equal((await channels.lookup('whatsapp', '555123'))?.id, newChannel.id);
    assert.deepEqual((await channels.list(tenant)).map(row => row.id), [newChannel.id]);
    assert.deepEqual(await channels.list(other), []);
    const conversationRow = (await pg.query<{id: string; name: string; status: string}>(
      'SELECT cv.id,ch.name,ch.status FROM conversations cv JOIN channels ch ON ch.id=cv.channel_id WHERE cv.id=$1', [conversation],
    )).rows[0];
    assert.deepEqual(conversationRow, { id: conversation, name: 'Original WhatsApp', status: 'disabled' });
    assert.equal((await pg.query('SELECT * FROM contact_channels WHERE channel_id=$1', [wa])).rows.length, 1);
    assert.deepEqual((await pg.query('SELECT content FROM messages WHERE id=$1', [message])).rows[0], { content: { text: 'Retained history' } });
    const webhook = new WebhooksController(db as never, channels, { receive: () => assert.fail('Old webhook must not reach the replacement account') } as never);
    await (webhook as unknown as { tick(): Promise<void> }).tick();
    assert.deepEqual((await pg.query("SELECT status,error FROM webhook_jobs WHERE dedupe_key='old-job'")).rows[0], { status: 'failed', error: 'Channel unavailable or disabled' });
    const neverProvider = { send: () => assert.fail('Archived channel reached the provider') };
    const worker = new OutboundService(db as never, { take: () => assert.fail('Archived channel reached budget') } as never, channels, neverProvider as never, neverProvider as never, neverProvider as never);
    await worker.tick();
    assert.deepEqual((await pg.query('SELECT status,error FROM outbound_jobs WHERE message_id=$1', [message])).rows[0], { status: 'failed', error: 'CHANNEL_ARCHIVED' });
    assert.deepEqual((await pg.query('SELECT status,error,content FROM messages WHERE id=$1', [message])).rows[0], { status: 'failed', error: 'CHANNEL_ARCHIVED', content: { text: 'Retained history' } });
  } finally {
    await pg.close();
  }
});
