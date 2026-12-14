import Stripe from 'stripe';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  STRIPE_PUBLISHABLE_KEY: string;
  PRICE_BAG: string;
  PRICE_SUBSCRIPTION: string;
}

export const cryptoProvider = Stripe.createSubtleCryptoProvider();

export function stripeFor(env: Env): Stripe {
  // Demo safety: this app only ever talks to Stripe test mode.
  if (!/^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY)) {
    throw new Error('Refusing to start: STRIPE_SECRET_KEY is not a test-mode key.');
  }
  return new Stripe(env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 2,
  });
}

export const VISITOR_RE = /^[a-z0-9]{8,32}$/;

export function money(amount: number | null | undefined, currency = 'usd'): string {
  if (amount == null) return '';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(amount / 100);
}
