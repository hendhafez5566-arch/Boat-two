import console from 'node:console';
import { createRequire } from 'node:module';
import process from 'node:process';

const load = createRequire(new globalThis.URL('../apps/api/package.json', import.meta.url));
const { matchesStripePrice } = createRequire(import.meta.url)('../apps/api/dist/billing/plan-price.js');
const key = process.env.STRIPE_SECRET_KEY;
if (!key) {
  console.log('SKIP Stripe price check: STRIPE_SECRET_KEY is absent');
} else {
  const { Pool } = load('pg');
  const Stripe = load('stripe');
  const stripe = new Stripe(key);
  const connectionString = process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Set DATABASE_ADMIN_URL or DATABASE_URL');
  const pool = new Pool({ connectionString });
  try {
    const result = await pool.query('SELECT code, price_cents, currency, interval, stripe_price_id FROM plans WHERE is_active AND stripe_price_id IS NOT NULL');
    for (const plan of result.rows) {
      const price = await stripe.prices.retrieve(plan.stripe_price_id);
      if (!matchesStripePrice(plan, price)) throw new Error('Stripe price differs from the catalogue for ' + plan.code);
    }
    console.log(result.rowCount ? 'PASS Stripe prices match the active catalogue' : 'SKIP Stripe price check: no active plans have Stripe price IDs');
  } finally { await pool.end(); }
}
