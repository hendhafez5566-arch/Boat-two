import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { LIMIT, LIMIT_CATALOGUE } from './limits';
import { matchesStripePrice } from '../billing/plan-price';

test('catalogue covers seeded limits with localized labels and real enforcement sites', () => {
  const migration = (id: string) => readFileSync(join(__dirname, '../database/migrations', id), 'utf8');
  const seed = migration('002_auth_plans.sql');
  const keys = new Set<string>();
  for (const match of seed.matchAll(/'(\{"agents"[^']+\})'/g)) {
    for (const key of Object.keys(JSON.parse(match[1]))) keys.add(key);
  }
  for (const key of [LIMIT.knowledge, LIMIT.daily, LIMIT.conversation, LIMIT.dailyMax, LIMIT.conversationMax, LIMIT.replyTokens, LIMIT.monthlyTokens]) keys.add(key);
  assert.deepEqual([...keys].sort(), Object.keys(LIMIT_CATALOGUE).sort());
  for (const [name, description] of Object.entries(LIMIT_CATALOGUE)) {
    assert.match(description.ar, /[\u0600-\u06ff]/);
    assert.match(description.en, /[A-Za-z]/);
    const [file, fn] = description.enforcedBy.split(':');
    const code = readFileSync(join(__dirname, '..', file), 'utf8');
    assert.ok(code.includes(fn + '('), description.enforcedBy);
    const constant = Object.entries(LIMIT).find(([, key]) => key === name)?.[0];
    assert.ok(new RegExp('\\bLIMIT\\.' + constant + '\\b').test(code), name);
  }
});

test('Stripe checkout requires the advertised amount, currency and monthly cadence', () => {
  const plan = { price_cents: 1200, currency: 'USD', interval: 'month' };
  const price = { active: true, unit_amount: 1200, currency: 'usd', recurring: { interval: 'month', interval_count: 1 } };
  assert.equal(matchesStripePrice(plan, price), true);
  assert.equal(matchesStripePrice({ ...plan, price_cents: 1100 }, price), false);
  assert.equal(matchesStripePrice({ ...plan, currency: 'EUR' }, price), false);
  assert.equal(matchesStripePrice(plan, { ...price, recurring: { interval: 'month', interval_count: 2 } }), false);
});
