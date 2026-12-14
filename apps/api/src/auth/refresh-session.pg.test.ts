import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';

test('refresh rotation rolls back on signing failure and issues only one replacement', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE users (
        id uuid PRIMARY KEY, session_version int NOT NULL, disabled_at timestamptz
      );
      CREATE TABLE refresh_tokens (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
        tenant_id uuid NOT NULL, token_hash text UNIQUE NOT NULL,
        expires_at timestamptz NOT NULL, revoked_at timestamptz
      );
      CREATE TABLE memberships (user_id uuid, tenant_id uuid, role text);
      CREATE FUNCTION auth_user_memberships(uuid) RETURNS SETOF memberships
      LANGUAGE sql STABLE AS 'SELECT * FROM memberships WHERE user_id=$1';
    `);
    const user = randomUUID();
    const tenant = randomUUID();
    const hash = createHash('sha256').update('synthetic-refresh').digest('hex');
    await db.query('INSERT INTO users VALUES ($1, 7, NULL)', [user]);
    await db.query("INSERT INTO memberships VALUES ($1, $2, 'agent')", [user, tenant]);
    await db.query(
      "INSERT INTO refresh_tokens (user_id, tenant_id, token_hash, expires_at) VALUES ($1,$2,$3,now()+interval '1 day')",
      [user, tenant, hash],
    );
    const database = {
      query: db.query.bind(db),
      withTenant: (scope: string, run: (client: { query: (sql: string, params?: unknown[]) => Promise<unknown> }) => Promise<unknown>) => {
        assert.equal(scope, tenant);
        return db.transaction(async (transaction) => run({
          async query(sql: string, params?: unknown[]) {
            const result = await transaction.query(sql, params);
            return { ...result, rowCount: result.rows.length || result.affectedRows || 0 };
          },
        }));
      },
    };
    const auth = new AuthService(database as never, new JwtService(), null as never);
    await assert.rejects(auth.refresh('synthetic-refresh'), /secretOrPrivateKey/);
    const jwt = new JwtService({ secret: 'synthetic-session-signing-test' });
    const workingAuth = new AuthService(database as never, jwt, null as never);
    const results = await Promise.allSettled([
      workingAuth.refresh('synthetic-refresh'),
      workingAuth.refresh('synthetic-refresh'),
    ]);
    const issued = results.filter((result) => result.status === 'fulfilled');
    assert.equal(issued.length, 1);
    const payload = jwt.verify(issued[0].value.accessToken);
    assert.equal(payload.sv, 7);
    assert.equal(payload.tid, tenant);
    assert.equal(payload.role, 'agent');
    assert.equal((await db.query('SELECT id FROM refresh_tokens WHERE revoked_at IS NULL')).rows.length, 1);

    await db.query('UPDATE users SET disabled_at=now() WHERE id=$1', [user]);
    await assert.rejects(workingAuth.refresh(issued[0].value.refreshToken), /Account unavailable/);
  } finally {
    await db.close();
  }
});
