import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

Object.assign(process.env, {
  DATABASE_URL: 'postgres://test:test@localhost/test',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'isolated-catalog-integration-secret',
  ENCRYPTION_KEY: '0'.repeat(64),
});

const tenantId = '10000000-0000-4000-8000-000000000001';
const conversationId = '10000000-0000-4000-8000-000000000002';
const channelId = '10000000-0000-4000-8000-000000000003';
const messageId = '10000000-0000-4000-8000-000000000004';
const offerId = '10000000-0000-4000-8000-000000000005';

test('WhatsApp quote confirmation is bound to its conversation and updates the order only once', async () => {
  const { CommerceService } = await import('./commerce.service');
  const pg = new PGlite();
  try {
    await pg.exec(`
      CREATE ROLE app_user;
      CREATE TABLE tenants (id uuid PRIMARY KEY);
      CREATE TABLE conversations (id uuid PRIMARY KEY);
      CREATE TABLE commerce_orders (id uuid PRIMARY KEY);
      CREATE TABLE messages (id uuid PRIMARY KEY, channel_id uuid, status text);
      INSERT INTO tenants VALUES ('${tenantId}');
      INSERT INTO conversations VALUES ('${conversationId}');
      INSERT INTO messages VALUES ('${messageId}','${channelId}','delivered');
      INSERT INTO commerce_orders VALUES ('${messageId}');
    `);
    await pg.exec(readFileSync('src/database/migrations/131_catalog_quotes.sql', 'utf8'));
    await pg.query(
      'INSERT INTO catalog_quotes(id,tenant_id,conversation_id,outbound_id,selection,terms) VALUES($1,$2,$3,$4,$5,$6)',
      [offerId, tenantId, conversationId, messageId, JSON.stringify({ quantity: 2 }), JSON.stringify({ totalCents: '990', currency: 'EGP' })],
    );
    const db = { withTenant: (_tenantId: string, fn: (client: unknown) => unknown) => pg.transaction(async client => fn(client)) };
    const service = new CommerceService(db as never, {} as never, {} as never);
    let orders = 0;
    service.createOrder = (async (_tenant, _actor, selection, _origin, checkout) => {
      orders++;
      assert.equal(selection.requestId, offerId);
      assert.equal(selection.quantity, 2);
      assert.equal(checkout?.terms.totalCents, '990');
      return { id: messageId };
    }) as typeof service.createOrder;
    const event = { tenantId, conversationId, channelId, channelType: 'whatsapp',
      contactId: tenantId, messageId, handledBy: 'human' as const,
      content: { reply: { id: 'quote:accept:' + offerId, title: 'Confirm' } } };
    await service.onQuoteReply({ ...event, conversationId: channelId });
    assert.equal(orders, 0);
    await service.onQuoteReply(event);
    await service.onQuoteReply(event);
    assert.equal(orders, 1);
    assert.deepEqual((await pg.query('SELECT status,order_id FROM catalog_quotes')).rows,
      [{ status: 'accepted', order_id: messageId }]);
  } finally {
    await pg.close();
  }
});

test('Meta import verifies WABA linkage, follows cursors and never follows a provider-supplied URL', async context => {
  const { MetaCatalogController } = await import('./meta-catalog.controller');
  const requests: string[] = [];
  context.mock.method(globalThis, 'fetch', async (target: string) => {
    const url = new URL(target);
    requests.push(target);
    if (url.pathname.endsWith('/product_catalogs')) return Response.json({ data: [{ id: '99' }] });
    if (!url.searchParams.has('after')) return Response.json({ data: [
      { retailer_id: 'desk', name: 'Desk', price: 200, currency: 'EGP' },
    ], paging: { next: 'https://example.invalid/', cursors: { after: 'page-2' } } });
    return Response.json({ data: [{ retailer_id: 'invalid' }] });
  });
  const records: unknown[][] = [];
  const client = { query: async (sql: string, args: unknown[]) => {
    if (sql.startsWith('SELECT *')) return { rows: [{ status: 'active', settings: { metaCatalog: { id: '99' } } }] };
    if (sql.startsWith('INSERT')) records.push(args);
    return { rowCount: 1 };
  } };
  const db = { withTenant: (_tenant: string, fn: (c: typeof client) => unknown) => fn(client) };
  const service = new MetaCatalogController(db as never, { credentials: () => ({ wabaId: '10', accessToken: 'mock' }) } as never);
  const result = await service.import({ user: { tenantId } } as never, channelId);
  assert.equal(result.synced, 1);
  assert.equal(result.skipped, 1);
  assert.equal(records[0][1], 'desk');
  assert.equal(requests.length, 3);
  assert.ok(requests.every(url => new URL(url).hostname === 'graph.facebook.com'));
  assert.ok(requests[2].includes('after=page-2'));
});
