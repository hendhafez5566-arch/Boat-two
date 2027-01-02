import { test } from 'node:test';
import assert from 'node:assert/strict';

test('widget signing configuration is fail-closed and independent in every environment', async () => {
  const common = {
    DATABASE_URL: 'postgres://test:test@localhost/test',
    REDIS_URL: 'redis://localhost:6379',
    JWT_SECRET: 'synthetic-app-key-'.repeat(2),
    ENCRYPTION_KEY: '0'.repeat(64),
  };
  Object.assign(process.env, common, { NODE_ENV: 'test' });
  delete process.env.WIDGET_TOKEN_SECRET;
  const { envSchema } = await import('./env');
  const widget = 'w'.repeat(32);
  const invalid = (input: Record<string, string>) => {
    const result = envSchema.safeParse({ ...common, ...input });
    assert.equal(result.success, false);
    assert.ok(!result.success && result.error.issues.some(i => i.path.join('.') === 'WIDGET_TOKEN_SECRET'));
  };
  invalid({ NODE_ENV: 'production' });
  assert.equal(envSchema.safeParse({ ...common, NODE_ENV: 'production', WIDGET_TOKEN_SECRET: widget }).success, true);
  for (const NODE_ENV of ['development', 'test', 'production']) {
    invalid({ NODE_ENV, WIDGET_TOKEN_SECRET: common.JWT_SECRET });
    invalid({ NODE_ENV, WIDGET_TOKEN_SECRET: 'short' });
  }
  for (const NODE_ENV of ['development', 'test'])
    assert.equal(envSchema.safeParse({ ...common, NODE_ENV }).success, true);
});
