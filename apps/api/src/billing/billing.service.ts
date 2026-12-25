import { recordStripeBillingAuditFailure } from '../ops/provider-metrics';
import { recordAudit } from '../workspace/audit.service';
import { z } from 'zod';
import { CataloguePrice, matchesStripePrice } from './plan-price';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import Stripe from 'stripe';
import { env } from '../config/env';
import { DatabaseService } from '../database/database.service';

const STATUS_MAP: Record<string, 'trialing' | 'active' | 'past_due' | 'canceled'> = {
  trialing: 'trialing',
  active: 'active',
  past_due: 'past_due',
  unpaid: 'past_due',
  incomplete: 'past_due',
  canceled: 'canceled',
  incomplete_expired: 'canceled',
};

@Injectable()
export class BillingService {
  private readonly log = new Logger(BillingService.name);
  private readonly stripe = env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY) : null;

  constructor(private readonly db: DatabaseService) {}

  private requireStripe(): Stripe {
    if (!this.stripe) throw new ServiceUnavailableException('Billing is not configured');
    return this.stripe;
  }

  async createCheckout(tenantId: string, email: string, planCode: string) {
    const stripe = this.requireStripe();
    const plan = (
      await this.db.query<{ code: string; stripe_price_id: string | null; limits: Record<string, number> } & CataloguePrice>(
        'SELECT code, stripe_price_id, price_cents, currency, interval, limits FROM plans WHERE code = $1 AND is_active AND price_cents > 0',
        [planCode],
      )
    ).rows[0];
    if (!plan) throw new NotFoundException('Plan not found');
    if (!plan.stripe_price_id) throw new BadRequestException('Plan has no Stripe price configured');

    if (!matchesStripePrice(plan, await stripe.prices.retrieve(plan.stripe_price_id))) {
      throw new ServiceUnavailableException('The published plan price does not match Stripe');
    }

    const existing = await this.db.withTenant(tenantId, async (c) =>
      (await c.query('SELECT stripe_customer_id FROM subscriptions')).rows[0],
    );

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price: plan.stripe_price_id, quantity: 1 }],
      customer: existing?.stripe_customer_id ?? undefined,
      customer_email: existing?.stripe_customer_id ? undefined : email,
      client_reference_id: tenantId,
      metadata: { tenantId, planCode: plan.code },
      subscription_data: { metadata: { tenantId, planCode: plan.code, limitsSnapshot: JSON.stringify(plan.limits) } },
      success_url: `${env.APP_URL}/dashboard?billing=success`,
      cancel_url: `${env.APP_URL}/dashboard?billing=cancelled`,
    });
    return { url: session.url };
  }

  async createPortal(tenantId: string) {
    const stripe = this.requireStripe();
    const row = await this.db.withTenant(tenantId, async (c) =>
      (await c.query('SELECT stripe_customer_id FROM subscriptions')).rows[0],
    );
    if (!row?.stripe_customer_id) throw new BadRequestException('No billing account yet');
    const session = await stripe.billingPortal.sessions.create({
      customer: row.stripe_customer_id,
      return_url: `${env.APP_URL}/dashboard`,
    });
    return { url: session.url };
  }

  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined) {
    const stripe = this.requireStripe();
    if (!env.STRIPE_WEBHOOK_SECRET) throw new ServiceUnavailableException('Webhook secret missing');
    if (!rawBody || !signature) throw new BadRequestException('Missing body or signature');

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
    } catch {
      throw new BadRequestException('Invalid signature');
    }

    switch (event.type) {
      case 'checkout.session.completed': {
        const s = event.data.object as Stripe.Checkout.Session;
        const tenantId = s.metadata?.tenantId;
        const planCode = s.metadata?.planCode;
        if (!tenantId || !planCode) break;
        const subscription = typeof s.subscription === 'string' ? await stripe.subscriptions.retrieve(s.subscription) : s.subscription;
        if (subscription) await this.applyStripeSubscription(tenantId, subscription, planCode, event);
        break;
      }
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription;
        const tenantId = sub.metadata?.tenantId;
        if (!tenantId) break;
        await this.applyStripeSubscription(tenantId, sub, sub.metadata?.planCode ?? null, event,
          event.type === 'customer.subscription.deleted');
        break;
      }
      case 'invoice.payment_failed': {
        const inv = event.data.object as Stripe.Invoice;
        const customerId = typeof inv.customer === 'string' ? inv.customer : inv.customer?.id;
        // حالة past_due تُضبط تلقائياً من حدث customer.subscription.updated
        if (customerId) this.log.warn(`Payment failed for Stripe customer ${customerId}`);
        break;
      }
      default:
        break;
    }
    return { received: true };
  }

  private async applyStripeSubscription(tenantId: string, sub: Stripe.Subscription, planCode: string | null, event: Pick<Stripe.Event, 'id' | 'type'>, deleted = false) {
    const periodEnd = (sub as unknown as { current_period_end?: number }).current_period_end
      ?? (sub.items.data[0] as unknown as { current_period_end?: number } | undefined)?.current_period_end;
    let snapshot: Record<string, number> | undefined;
    try {
      snapshot = z.record(z.number().int()).parse(JSON.parse(sub.metadata?.limitsSnapshot ?? 'null'));
    } catch { /* The subscription may have been created before checkout snapshots. */ }
    await this.applySubscription(tenantId, {
      planCode: deleted ? 'free' : planCode, status: deleted ? 'canceled' : (STATUS_MAP[sub.status] ?? 'past_due'),
      customerId: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
      subscriptionId: sub.id, periodEnd: periodEnd ? new Date(periodEnd * 1000) : null, snapshot, event,
    });
  }

  private async applySubscription(
    tenantId: string,
    p: {
      planCode: string | null;
      status: string;
      customerId: string | null;
      subscriptionId: string | null;
      periodEnd?: Date | null;
      snapshot?: Record<string, number>;
      event: Pick<Stripe.Event, 'id' | 'type'>;
    },
  ) {
    const applied = await this.db.withTenant(tenantId, async (c) => {
      const result = await c.query(
        `UPDATE subscriptions SET
           plan_id = COALESCE((SELECT id FROM plans WHERE code = $1), plan_id),
           status = $2,
           stripe_customer_id = COALESCE($3, stripe_customer_id),
           stripe_subscription_id = COALESCE($4, stripe_subscription_id),
           limits_snapshot = CASE
             WHEN $2 IN ('trialing', 'canceled') THEN NULL
             WHEN $5::timestamptz IS NULL THEN limits_snapshot
             WHEN stripe_subscription_id IS DISTINCT FROM $4 OR limits_snapshot IS NULL
               THEN COALESCE($6::jsonb, (SELECT limits FROM plans WHERE id = COALESCE((SELECT id FROM plans WHERE code = $1), plan_id)))
             WHEN $5::timestamptz > current_period_end
               THEN (SELECT limits FROM plans WHERE id = COALESCE((SELECT id FROM plans WHERE code = $1), plan_id))
             ELSE limits_snapshot END,
           current_period_end = COALESCE($5, current_period_end),
           updated_at = now()
         WHERE $2 = 'canceled' OR $5::timestamptz IS NULL OR current_period_end IS NULL
           OR stripe_subscription_id IS DISTINCT FROM $4 OR current_period_end <= $5::timestamptz`,
        [p.planCode, p.status, p.customerId, p.subscriptionId, p.periodEnd ?? null, p.snapshot ? JSON.stringify(p.snapshot) : null],
      );
      return Boolean(result.rowCount);
    });
    if (!applied || (p.event.type !== 'checkout.session.completed' && p.event.type !== 'customer.subscription.deleted')) return;

    try {
      await this.db.withTenant(tenantId, (c) => recordAudit(c, null, 'billing.stripe_event_applied', 'subscription', p.subscriptionId, {
        eventId: p.event.id, eventType: p.event.type, planCode: p.planCode, status: p.status,
      }));
    } catch {
      recordStripeBillingAuditFailure();
      this.log.error({ tenantId, planCode: p.planCode, eventId: p.event.id, eventType: p.event.type },
        'Stripe subscription updated but audit write failed');
    }
  }
}
