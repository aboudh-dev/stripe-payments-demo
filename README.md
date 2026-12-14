# Demo Roastery: Stripe payments that land exactly once

A small coffee shop store wired to Stripe the way it should be: real Stripe Checkout, webhooks that are verified and
never processed twice, subscriptions, and a tool that repairs orders that drifted out of sync with Stripe.

Everything runs in **Stripe test mode**. No real money is involved.

**Live demo:** https://roastery-payments-demo.aboudh-dev.workers.dev

## What it shows

**Live payments**
- Buy a bag (one-time) or subscribe monthly through Stripe's embedded Checkout.
- Every webhook event travels through two checks before it touches the orders database:
  1. *Real Stripe signature?* Forged requests are rejected and change nothing.
  2. *Handled before?* Stripe retries deliveries; a repeat is detected and skipped, so nothing ships twice.
- "Stripe sends it twice" re-delivers a real, re-signed event. "Someone fakes a payment" sends an unsigned one.

**Order repair**
- The store's order table is deliberately broken in the ways real integrations break: paid orders stuck as unpaid,
  missing orders, refunds still marked paid, an order shipped on a declined card, a duplicate, a wrong amount.
- "Compare with Stripe" checks every order against live Stripe data and explains each mismatch.
  "Repair" fixes them in one transaction.

## How it works

| Part | Where |
|---|---|
| Checkout Sessions (embedded, one-time + subscription) | `app/worker/index.ts` |
| Webhook: signature check, idempotency, per-event handlers, one D1 transaction per event | `app/worker/webhook.ts` |
| Reconciliation: fetch truth from Stripe, compare, fix | `app/worker/repair.ts` |
| Schema | `app/migrations/0001_init.sql` |
| Seed (prices, test payments, webhook endpoint), idempotent | `app/scripts/seed.ts` |
| UI (Vue 3 + Vite) | `app/src/` |

Design choices worth noting:
- Fulfilment happens on `checkout.session.completed` / `checkout.session.async_payment_succeeded`, gated on
  `payment_status`, never on the success page.
- The event id is the primary key, so a duplicate delivery can't be applied twice even under concurrency.
- Subscription updates only apply if they are newer than the last one seen (Stripe doesn't guarantee order).
- Processing errors return 500 so Stripe retries; everything else returns 2xx quickly.
- The server refuses to start with a live key. A restricted key (`rk_test_…`) is recommended.

## Run it yourself

Requires Node 22+, pnpm, a Cloudflare account and a Stripe account (test mode / sandbox).

```bash
cd app
pnpm install
cp .dev.vars.example .dev.vars        # add your test keys
pnpm exec wrangler d1 create roastery-payments-demo   # put the id in wrangler.jsonc
pnpm exec wrangler d1 migrations apply roastery-payments-demo --remote
node --env-file=.dev.vars scripts/seed.ts https://<your-worker>.workers.dev/api/webhook
pnpm build && pnpm exec wrangler deploy
```

The seed script prints the webhook signing secret once; store it with `wrangler secret put STRIPE_WEBHOOK_SECRET`.
