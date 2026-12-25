import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import console from 'node:console';
import process from 'node:process';
import { liveApi, poll, smoke, testTenant } from './live-smoke-support.mjs';

await smoke('Stripe sandbox', ['LIVE_API_URL', 'LIVE_SMOKE_TEST_TARGET', 'STRIPE_SMOKE_TEST_KEY'], async (pass) => {
  const key = process.env.STRIPE_SMOKE_TEST_KEY;
  assert.match(key, /^(sk|rk)_test_/, 'STRIPE_SMOKE_TEST_KEY must belong to Stripe test mode');
  const require = createRequire(new globalThis.URL('../apps/api/package.json', import.meta.url));
  const Stripe = require('stripe');
  const stripe = new Stripe(key, { timeout: 15_000 });
  const api = liveApi();
  const { accessToken: token, tenantId } = await testTenant(api, 'stripe');
  const plans = (await api('/plans')).filter((plan) => plan.price_cents > 0);
  assert.ok(plans.length && plans.every((plan) => plan.currency === plans[0].currency),
    'A single currency is required to choose the cheapest enabled paid plan');
  plans.sort((a, b) => a.price_cents - b.price_cents || a.code.localeCompare(b.code));
  const plan = plans[0];
  assert.equal(plan.interval, 'month', 'The cheapest plan must use monthly billing');
  const { url } = await api('/billing/checkout', { method: 'POST', token, body: { planCode: plan.code } });
  const checkout = new globalThis.URL(url);
  const sessionId = checkout.pathname.match(/\/((?:cs_test_)[A-Za-z0-9]+)\/?$/)?.[1];
  assert.ok(checkout.origin === 'https://checkout.stripe.com' && sessionId,
    'The deployment did not return a Stripe-hosted test-mode session');
  const initial = await stripe.checkout.sessions.retrieve(sessionId);
  assert.equal(initial.livemode, false);
  assert.equal(initial.metadata?.tenantId, tenantId);
  assert.equal(initial.metadata?.planCode, plan.code);
  pass('test-mode checkout created', `tenant=${tenantId} plan=${plan.code}`);
  console.error('Open this checkout as the test operator and complete it with Stripe test card 4242 4242 4242 4242, any future expiry and any valid test CVC:');
  console.error(checkout.href);

  const complete = await poll('operator to complete test checkout', async () => {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    return session.status === 'complete' && session.payment_status === 'paid' && typeof session.subscription === 'string'
      ? session : null;
  }, 600_000, 3000);
  const subscriptionId = complete.subscription;
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  assert.equal(sub.livemode, false);
  assert.equal(sub.metadata?.tenantId, tenantId);
  assert.equal(sub.metadata?.planCode, plan.code);

  async function applied(type, planCode, status) {
    return poll(type + ' webhook and workspace subscription', async () => {
      const audit = (await api('/workspace/audit', { token })).items.find((item) =>
        item.action === 'billing.stripe_event_applied' && item.target_id === subscriptionId &&
        item.metadata?.eventType === type && item.metadata.planCode === planCode && item.metadata.status === status);
      if (!audit) return null;
      const event = await stripe.events.retrieve(audit.metadata.eventId);
      assert.equal(event.livemode, false);
      assert.equal(event.type, type);
      assert.equal(event.data.object.id, type === 'checkout.session.completed' ? sessionId : subscriptionId);
      const workspace = await api('/workspace', { token });
      return workspace.plan.plan_code === planCode && workspace.plan.status === status ? event : null;
    });
  }

  try {
    const active = await applied('checkout.session.completed', plan.code, 'active');
    pass('signed completion webhook applied active paid plan', active.id);
  } finally {
    const canceled = await stripe.subscriptions.cancel(subscriptionId);
    assert.equal(canceled.status, 'canceled', 'Test subscription cancellation failed');
    const reverted = await applied('customer.subscription.deleted', 'free', 'canceled');
    pass('signed cancellation webhook restored free plan', reverted.id);
  }
});
