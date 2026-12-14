// Seed the Stripe TEST-mode sandbox for the Demo Roastery payments demo. Idempotent.
// Usage: node --env-file=../.dev.vars scripts/seed.ts [webhookUrl]
import Stripe from 'stripe';

const key = process.env.STRIPE_SECRET_KEY ?? '';
if (!/^(sk|rk)_test_/.test(key)) throw new Error('STRIPE_SECRET_KEY must be a test-mode key');
const stripe = new Stripe(key);

async function price(lookup: string, product: { name: string; description: string }, unit: number, recurring?: Stripe.PriceCreateParams.Recurring) {
  const found = await stripe.prices.list({ lookup_keys: [lookup], limit: 1 });
  if (found.data[0]) return found.data[0].id;
  const p = await stripe.products.create({ ...product, metadata: { demo: 'stripe-flow' } });
  const pr = await stripe.prices.create({ product: p.id, unit_amount: unit, currency: 'usd', lookup_key: lookup, ...(recurring ? { recurring } : {}) });
  return pr.id;
}

const bag = await price('roastery_bag', { name: 'House Blend, 340 g bag', description: 'Medium roast. Chocolate, toasted almond.' }, 1800);
const sub = await price('roastery_monthly', { name: "Roaster's Choice, monthly", description: 'A fresh single-origin bag every month.' }, 1600, { interval: 'month' });
console.log(`PRICE_BAG=${bag}`);
console.log(`PRICE_SUBSCRIPTION=${sub}`);

// Repair scenario: real test-mode payments, some refunded, some failed.
const existing = await stripe.paymentIntents.search({ query: "metadata['demo']:'repair'", limit: 100 });
if (existing.data.length >= 12) {
  console.log(`repair payments: ${existing.data.length} already exist`);
} else {
  const people: [string, number, 'ok' | 'refund' | 'decline'][] = [
    ['Maya Brooks', 3600, 'ok'], ['Daniel Ortiz', 1800, 'ok'], ['Priya Natarajan', 5400, 'ok'], ['Sam Whitfield', 1600, 'ok'],
    ['Lena Fischer', 3200, 'refund'], ['Marcus Hale', 1800, 'ok'], ['Ana Lucía Reyes', 7200, 'ok'], ['Tom Becker', 1600, 'decline'],
    ['Grace Kim', 3600, 'ok'], ['Oliver Grant', 1800, 'refund'], ['Hannah Cole', 5400, 'ok'], ['Ravi Shah', 1600, 'decline'],
    ['Chloe Martin', 1800, 'ok'], ['Jonah Price', 3600, 'ok'],
  ];
  for (const [name, amount, kind] of people) {
    const pm = kind === 'decline' ? 'pm_card_chargeDeclined' : 'pm_card_visa';
    try {
      const pi = await stripe.paymentIntents.create({
        amount,
        currency: 'usd',
        payment_method: pm,
        confirm: true,
        automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
        description: `Demo Roastery order for ${name}`,
        metadata: { demo: 'repair', customer_name: name },
      });
      if (kind === 'refund') await stripe.refunds.create({ payment_intent: pi.id });
      console.log(`${name}: ${pi.id} ${kind}`);
    } catch (err) {
      const e = err as Stripe.errors.StripeError;
      console.log(`${name}: declined as planned (${e.code ?? e.message})`);
    }
  }
}

// Webhook endpoint (only when a URL is given). Prints the signing secret to stdout ONLY if created now,
// so the caller can pipe it straight into `wrangler secret put` without it being shown.
const url = process.argv[2];
if (url) {
  const events: Stripe.WebhookEndpointCreateParams.EnabledEvent[] = [
    'checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed',
    'payment_intent.payment_failed', 'invoice.paid', 'invoice.payment_failed',
    'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
    'charge.refunded', 'charge.dispute.created',
  ];
  const list = await stripe.webhookEndpoints.list({ limit: 100 });
  const hit = list.data.find((w) => w.url === url);
  if (hit) {
    console.error(`webhook exists: ${hit.id}`);
  } else {
    const ep = await stripe.webhookEndpoints.create({ url, enabled_events: events, description: 'Demo Roastery payments demo' });
    process.stderr.write(`webhook created: ${ep.id}\n`);
    process.stdout.write(`WEBHOOK_SECRET=${ep.secret}\n`);
  }
}
