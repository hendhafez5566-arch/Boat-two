export interface CataloguePrice {
  price_cents: number;
  currency: string;
  interval: string;
}

export function matchesStripePrice(plan: CataloguePrice, price: {
  unit_amount: number | null; currency: string; recurring: { interval: string; interval_count: number } | null; active: boolean;
}) {
  return price.active && price.unit_amount === plan.price_cents
    && price.currency.toLowerCase() === plan.currency.toLowerCase()
    && price.recurring?.interval === plan.interval && price.recurring.interval_count === 1;
}
