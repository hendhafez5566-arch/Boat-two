import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';
import process from 'node:process';
import { mock } from 'node:test';

const require = createRequire(import.meta.url);
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://fixture@localhost/fixture',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'synthetic-fixture-jwt-secret-000000',
  WIDGET_TOKEN_SECRET: 'synthetic-fixture-widget-key-000000',
  ENCRYPTION_KEY: '00'.repeat(32),
});
let inTransaction = false;
const derive = mock.method(require('node:crypto'), 'scrypt', (_password, _salt, length, callback) => {
  assert.equal(inTransaction, false, 'password derivation must run before starting the counter transaction');
  callback(null, Buffer.alloc(length));
});
try {
  const { AuthService } = require('../apps/api/dist/auth/auth.service.js');
  const db = {
    async query(sql) {
      assert.equal(inTransaction, false);
      if (sql.includes('FROM users')) return { rows: [{ id: 'fixture', password_hash: 'scrypt$00$' + '00'.repeat(64) }] };
      if (sql.includes('auth_user_memberships')) return { rows: [{ role: 'owner', tenant_id: 'tenant' }] };
      return { rows: [] };
    },
    async transaction(run) {
      assert.equal(derive.mock.callCount(), 1);
      inTransaction = true;
      try {
        return await run({ query: async () => ({ rows: [] }) });
      } finally {
        inTransaction = false;
      }
    },
  };
  const auth = new AuthService(db, { signAsync: async () => 'fixture-access-token' });
  assert.equal((await auth.login({ email: 'fixture@example.invalid', password: 'fake' })).accessToken, 'fixture-access-token');
} finally {
  derive.mock.restore();
}
