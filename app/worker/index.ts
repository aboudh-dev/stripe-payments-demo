import { Hono } from 'hono';
import { stripeFor, cryptoProvider, VISITOR_RE, type Env } from './env';
import { handleWebhook } from './webhook';
import { applyFixes, compare, fetchTruth, loadStore, resetStore } from './repair';

const app = new Hono<{ Bindings: Env }>();

function letters(n: number) {
  const a = 'abcdefghijklmnopqrstuvwxyz';
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => a[b % 26]).join('');
}

function visitorOf(v: unknown): string | null {
  return typeof v === 'string' && VISITOR_RE.test(v) ? v : null;
}

app.get('/api/config', (c) => c.json({ publishableKey: c.env.STRIPE_PUBLISHABLE_KEY }));

app.post('/api/checkout', async (c) => {
  const body = await c.req.json<{ kind?: string; visitor?: string }>().catch(() => ({}) as { kind?: string; visitor?: string });
  const visitor = visitorOf(body.visitor);
  const kind = body.kind === 'subscription' ? 'subscription' : body.kind === 'bag' ? 'bag' : null;
  if (!visitor || !kind) return c.json({ error: 'Send { kind: "bag" | "subscription", visitor }.' }, 400);

  const stripe = stripeFor(c.env);
  const session = await stripe.checkout.sessions.create({
    ui_mode: 'embedded_page',
    mode: kind === 'subscription' ? 'subscription' : 'payment',
    line_items: [{ price: kind === 'subscription' ? c.env.PRICE_SUBSCRIPTION : c.env.PRICE_BAG, quantity: 1 }],
    redirect_on_completion: 'never',
    customer_email: `buyer-${visitor.slice(0, 6)}@example.com`,
    metadata: { visitor, demo: 'stripe-flow' },
    ...(kind === 'bag'
      ? { customer_creation: 'always' as const, payment_intent_data: { metadata: { visitor, demo: 'stripe-flow' } } }
      : { subscription_data: { metadata: { visitor, demo: 'stripe-flow' } } }),
    integration_identifier: `demo-roastery-${letters(8)}`,
  });
  return c.json({ clientSecret: session.client_secret, sessionId: session.id });
});

app.post('/api/webhook', async (c) => {
  const raw = await c.req.text();
  const out = await handleWebhook(c.env, stripeFor(c.env), raw, c.req.header('stripe-signature') ?? null);
  return c.json({ received: out.result !== 'rejected', result: out.result }, out.status as 200 | 400);
});

/** Re-deliver an already-received event exactly as Stripe's automatic retries do (same id, same payload, fresh signature). */
app.post('/api/simulate/retry', async (c) => {
  const body = await c.req.json<{ visitor?: string; eventId?: string }>().catch(() => ({}) as { visitor?: string; eventId?: string });
  const visitor = visitorOf(body.visitor);
  if (!visitor || !body.eventId) return c.json({ error: 'visitor and eventId required' }, 400);
  const row = await c.env.DB.prepare('SELECT raw FROM events WHERE id = ? AND visitor = ?').bind(body.eventId, visitor).first<{ raw: string }>();
  if (!row) return c.json({ error: 'No such event for this visitor yet.' }, 404);
  const stripe = stripeFor(c.env);
  const header = await stripe.webhooks.generateTestHeaderStringAsync({ payload: row.raw, secret: c.env.STRIPE_WEBHOOK_SECRET, cryptoProvider });
  const out = await handleWebhook(c.env, stripe, row.raw, header, visitor);
  return c.json(out);
});

/** Send a forged "order paid" request without a valid Stripe signature. It must be rejected. */
app.post('/api/simulate/forged', async (c) => {
  const body = await c.req.json<{ visitor?: string }>().catch(() => ({}) as { visitor?: string });
  const visitor = visitorOf(body.visitor);
  if (!visitor) return c.json({ error: 'visitor required' }, 400);
  const fake = JSON.stringify({
    id: `evt_forged_${letters(10)}`,
    type: 'checkout.session.completed',
    created: Math.floor(Date.now() / 1000),
    data: { object: { id: `cs_fake_${letters(10)}`, mode: 'payment', payment_status: 'paid', amount_total: 0, metadata: { visitor } } },
  });
  const header = `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`;
  const out = await handleWebhook(c.env, stripeFor(c.env), fake, header, visitor);
  return c.json(out);
});

app.get('/api/feed', async (c) => {
  const visitor = visitorOf(c.req.query('visitor'));
  const after = Number(c.req.query('after') ?? 0) || 0;
  if (!visitor) return c.json({ error: 'visitor required' }, 400);
  const { results } = await c.env.DB.prepare(
    `SELECT d.seq, d.event_id, d.result, d.note, d.at, e.type, e.amount, e.currency
       FROM deliveries d LEFT JOIN events e ON e.id = d.event_id
      WHERE d.visitor = ? AND d.seq > ? ORDER BY d.seq LIMIT 60`,
  )
    .bind(visitor, after)
    .all();
  const orders = await c.env.DB.prepare('SELECT kind, amount, currency, status FROM orders WHERE visitor = ? ORDER BY updated_at DESC LIMIT 12')
    .bind(visitor)
    .all();
  return c.json({ deliveries: results, orders: orders.results });
});

app.post('/api/repair/reset', async (c) => {
  const body = await c.req.json<{ visitor?: string }>().catch(() => ({}) as { visitor?: string });
  const visitor = visitorOf(body.visitor);
  if (!visitor) return c.json({ error: 'visitor required' }, 400);
  const truth = await fetchTruth(stripeFor(c.env));
  await resetStore(c.env, visitor, truth);
  return c.json({ store: await loadStore(c.env, visitor) });
});

app.get('/api/repair/scan', async (c) => {
  const visitor = visitorOf(c.req.query('visitor'));
  if (!visitor) return c.json({ error: 'visitor required' }, 400);
  const truth = await fetchTruth(stripeFor(c.env));
  let store = await loadStore(c.env, visitor);
  if (store.length === 0) {
    await resetStore(c.env, visitor, truth);
    store = await loadStore(c.env, visitor);
  }
  return c.json({ findings: compare(truth, store), checkedAt: Date.now() });
});

app.post('/api/repair/fix', async (c) => {
  const body = await c.req.json<{ visitor?: string }>().catch(() => ({}) as { visitor?: string });
  const visitor = visitorOf(body.visitor);
  if (!visitor) return c.json({ error: 'visitor required' }, 400);
  const stripe = stripeFor(c.env);
  const truth = await fetchTruth(stripe);
  const before = compare(truth, await loadStore(c.env, visitor));
  await applyFixes(c.env, visitor, before.filter((f) => f.kind !== 'ok'));
  const after = compare(truth, await loadStore(c.env, visitor));
  return c.json({ fixed: before.filter((f) => f.kind !== 'ok'), findings: after });
});

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'Something went wrong on the server. Try again in a moment.' }, 500);
});

export default app;
