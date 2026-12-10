import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { readAdAttribution } from './marketing-ad-attribution';

test('ad attribution uses same conversation, last referral before checkout and separate currencies', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`
      CREATE TABLE messages (tenant_id text, conversation_id text, channel_id text, created_at timestamptz,
        seq int, direction text, content jsonb);
      CREATE TABLE conversations (id text, tenant_id text, channel_id text, contact_id text);
      CREATE TABLE channels(id text, tenant_id text, type text);
      CREATE TABLE commerce_orders(tenant_id text, contact_id text, request jsonb, status text,
        created_at timestamptz, snapshot jsonb);
      INSERT INTO channels VALUES ('wa','a','whatsapp'),('web','a','webchat'),('wa','b','whatsapp');
      INSERT INTO conversations VALUES ('c','a','wa','lead'),('web','a','web','lead'),('c','b','wa','lead');
      INSERT INTO messages VALUES
         ('a','c','wa','2026-12-01 11:00Z',1,'in','{"metaAdReferral":{"adId":"100"}}'),
         ('a','c','wa','2026-12-01 12:00Z',2,'in','{"metaAdReferral":{"adId":"200"}}'),
         ('a','c','wa','2026-12-01 12:01Z',3,'out','{"metaAdReferral":{"adId":"300"}}'),
         ('a','c','wa','2026-12-01 12:02Z',4,'in','{"metaAdReferral":{"adId":"invalid"}}'),
         ('a','c','wa','2026-12-01 12:03Z',5,'in','{"metaAdReferral":{"adId":"200"}}'),
         ('b','c','wa','2026-12-01 12:00Z',6,'in','{"metaAdReferral":{"adId":"900"}}'),
         ('a','web','web','2026-12-01 12:00Z',7,'in','{"metaAdReferral":{"adId":"400"}}');
      INSERT INTO commerce_orders
        SELECT tenant, contact, origin::jsonb, status, date::timestamptz,
          jsonb_build_object('currency', currency, 'totalCents', amount)
        FROM (VALUES
          ('a','lead','{"origin":{"conversationId":"c","channelId":"wa"}}','completed','2026-12-01 11:30Z','USD','500'),
          ('a','lead','{"origin":{"conversationId":"c","channelId":"wa"}}','completed','2026-12-02 00:00Z','EGP','900'),
          ('a','lead','{"origin":{"conversationId":"c","channelId":"wa"}}','completed','2026-12-02 00:01Z','USD','0'),
          ('a','lead','{"origin":{"conversationId":"c","channelId":"wa"}}','cancelled','2026-12-02 00:02Z','EGP','999'),
          ('a','lead','{"origin":{"conversationId":"c","channelId":"wa"}}','completed','2026-12-09 00:00Z','EGP','999'),
          ('a','someone','{"origin":{"conversationId":"c","channelId":"wa"}}','completed','2026-12-02 00:03Z','EGP','999'),
          ('a','lead','{}','completed','2026-12-02 00:04Z','EGP','999'),
          ('b','lead','{"origin":{"conversationId":"c","channelId":"wa"}}','completed','2026-12-02 00:00Z','EGP','999')
        ) AS v(tenant,contact,origin,status,date,currency,amount);
    `);
    await pg.exec(readFileSync('src/database/migrations/139_marketing_ad_referrals.sql', 'utf8'));
    const report = await readAdAttribution(pg as never, 'a', '2026-12-01', '2026-12-09');
    assert.deepEqual(report, {
      partial: false,
      items: [
        {
          adId: '200',
          conversations: 1,
          contacts: 1,
          orders: 2,
          completed: 2,
          completedValueMinor: { EGP: '900', USD: '0' },
        },
        {
          adId: '100',
          conversations: 1,
          contacts: 1,
          orders: 1,
          completed: 1,
          completedValueMinor: { USD: '500' },
        },
      ],
    });
    const followingDay = await readAdAttribution(pg as never, 'a', '2026-12-02', '2026-12-02');
    assert.deepEqual(
      followingDay.items.map((row) => [row.adId, row.conversations, row.orders]),
      [['200', 0, 2]],
    );
  } finally {
    await pg.close();
  }
});
