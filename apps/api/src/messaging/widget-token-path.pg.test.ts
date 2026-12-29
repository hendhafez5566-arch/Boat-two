import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { HttpException } from '@nestjs/common';
import type { Request } from 'express';
import { createHmac } from 'node:crypto';
import { signWidgetToken, verifyWidgetToken, WIDGET_TOKEN_LIFETIME_SECONDS } from '../security/widget-token';

test('real widget controller and channel lookup reject app keys, legacy tokens and archived channels', async () => {
  Object.assign(process.env, {
    NODE_ENV: 'test', DATABASE_URL: 'postgres://test:test@localhost/test',
    REDIS_URL: 'redis://localhost:6379', JWT_SECRET: 'synthetic-app-key-'.repeat(2),
    WIDGET_TOKEN_SECRET: 'synthetic-widget-key-'.repeat(2), ENCRYPTION_KEY: '0'.repeat(64),
  });
  const { env } = await import('../config/env');
  const { ChannelsService } = await import('./channels.service');
  const { WidgetController } = await import('./widget.controller');
  const { CryptoService } = await import('./crypto.service');
  const pg = new PGlite();
  const tenant = '11111111-1111-4111-8111-111111111111', channel = '22222222-2222-4222-8222-222222222222';
  const secret = env.WIDGET_TOKEN_SECRET!;
  const visitor = 'visitor-test-123', key = 'synthetic-widget';
  const code = (status: number) => (error: unknown) => error instanceof HttpException && error.getStatus() === status;
  try {
    await pg.exec('CREATE ROLE app_user; CREATE TABLE tenants(id uuid PRIMARY KEY); CREATE TABLE users(id uuid PRIMARY KEY);');
    for (const file of ['003_channels_messaging.sql', '140_channel_archive.sql'])
      await pg.transaction(tx => tx.exec(readFileSync(join(__dirname, '../database/migrations', file), 'utf8')));
    await pg.exec(`ALTER TABLE messages ADD COLUMN is_internal boolean NOT NULL DEFAULT false;
      CREATE TABLE campaigns(id uuid PRIMARY KEY,channel_id uuid);
      CREATE TABLE campaign_recipients(campaign_id uuid,message_id uuid,tenant_id uuid);
      GRANT SELECT ON campaigns,campaign_recipients TO app_user;
      INSERT INTO tenants VALUES ('${tenant}');
      INSERT INTO channels(id,tenant_id,type,name,external_id,settings)
      VALUES ('${channel}','${tenant}','web','Synthetic','${key}','{"allowedOrigins":["https://widget.invalid"]}');`);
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
    const channels = new ChannelsService(db as never, {} as never, new CryptoService());
    const controller = new WidgetController(channels, {} as never, db as never, {} as never);
    const req = { headers: { origin: 'https://widget.invalid' } } as Request;
    const session = await controller.session(key, { visitorId: visitor }, req);
    const now = Math.floor(Date.now() / 1000);
    assert.equal(session.visitorId, visitor);
    assert.equal(verifyWidgetToken(secret, channel, visitor, session.token, now), true);
    assert.equal(verifyWidgetToken(env.JWT_SECRET, channel, visitor, session.token, now), false);
    const forged = signWidgetToken(env.JWT_SECRET, channel, visitor, now + WIDGET_TOKEN_LIFETIME_SECONDS);
    const legacy = createHmac('sha256', env.JWT_SECRET).update(`widget:${channel}:${visitor}`).digest('hex');
    for (const rejected of [forged, legacy]) {
      await assert.rejects(controller.messages(key, visitor, undefined, rejected, req), code(401));
      await assert.rejects(controller.optOut(key, visitor, rejected, req), code(401));
    }
    assert.deepEqual(await controller.messages(key, visitor, undefined, session.token, req), { hasMore: false, messages: [] });
    await assert.rejects(controller.session(key, { visitorId: visitor }, { headers: { origin: 'https://other.invalid' } } as Request), code(403));
    delete env.WIDGET_TOKEN_SECRET;
    await assert.rejects(controller.session(key, { visitorId: visitor }, req), code(503));
    await assert.rejects(controller.messages(key, visitor, undefined, session.token, req), code(503));
    env.WIDGET_TOKEN_SECRET = secret;
    await channels.remove(tenant, channel);
    await assert.rejects(controller.session(key, { visitorId: visitor }, req), code(404));
    await assert.rejects(controller.messages(key, visitor, undefined, session.token, req), code(404));
  } finally {
    await pg.close();
  }
});
