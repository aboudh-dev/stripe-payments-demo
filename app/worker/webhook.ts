import type Stripe from 'stripe';
import { cryptoProvider, money, type Env } from './env';

export type DeliveryResult = 'processed' | 'duplicate' | 'rejected' | 'ignored';

export interface WebhookOutcome {
  status: number;
  result: DeliveryResult;
  note: string;
  eventId?: string;
}

/** The events this shop subscribes to. Anything else is acknowledged and ignored. */
export const HANDLED_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'payment_intent.payment_failed',
  'invoice.paid',
  'invoice.payment_failed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'charge.refunded',
  'charge.dispute.created',
] as const;

type Applied = { result: DeliveryResult; note: string; statements: D1PreparedStatement[] };

const now = () => Date.now();

async function logDelivery(env: Env, eventId: string | null, visitor: string, result: DeliveryResult, note: string) {
  await env.DB.prepare('INSERT INTO deliveries (event_id, visitor, result, note, at) VALUES (?, ?, ?, ?, ?)')
    .bind(eventId, visitor, result, note, now())
    .run();
}

function metaVisitor(obj: { metadata?: Stripe.Metadata | null } | null | undefined): string | undefined {
  const v = obj?.metadata?.visitor;
  return v && /^[a-z0-9]{8,32}$/.test(v) ? v : undefined;
}

function idOf(x: string | { id: string } | null | undefined): string | null {
  if (!x) return null;
  return typeof x === 'string' ? x : x.id;
}

/**
 * Work out which demo visitor an event belongs to. Real shops would resolve the event to their own
 * order/customer through Stripe's object graph; we do the same (customer / payment intent lookups) and
 * only fall back to metadata that we set ourselves at checkout.
 */
async function resolveVisitor(env: Env, event: Stripe.Event): Promise<string> {
  const obj = event.data.object as unknown as Record<string, unknown> & { metadata?: Stripe.Metadata };
  const direct = metaVisitor(obj);
  if (direct) return direct;

  if (event.type.startsWith('invoice.')) {
    const inv = event.data.object as Stripe.Invoice;
    const v = metaVisitor(inv.parent?.subscription_details ?? undefined);
    if (v) return v;
  }
  const customer = idOf(obj.customer as string | { id: string } | null | undefined);
  if (customer) {
    const row = await env.DB.prepare('SELECT visitor FROM orders WHERE customer_id = ? LIMIT 1').bind(customer).first<{ visitor: string }>();
    if (row) return row.visitor;
  }
  const pi = idOf((obj.payment_intent ?? (event.type.startsWith('payment_intent.') ? obj.id : null)) as string | null);
  if (pi) {
    const row = await env.DB.prepare('SELECT visitor FROM orders WHERE payment_intent = ? LIMIT 1').bind(pi).first<{ visitor: string }>();
    if (row) return row.visitor;
  }
  return 'unknown';
}

function productName(kind: string) {
  return kind === 'subscription' ? "Roaster's Choice subscription" : 'House Blend bag';
}

function apply(env: Env, event: Stripe.Event, visitor: string): Applied {
  const t = now();
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const s = event.data.object as Stripe.Checkout.Session;
      const kind = s.mode === 'subscription' ? 'subscription' : 'bag';
      const paid = s.payment_status !== 'unpaid';
      const status = paid ? 'paid' : 'awaiting_payment';
      const stmt = env.DB.prepare(
        `INSERT INTO orders (session_id, visitor, kind, amount, currency, status, customer_id, payment_intent, subscription_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at,
           payment_intent = COALESCE(excluded.payment_intent, orders.payment_intent)`,
      ).bind(s.id, visitor, kind, s.amount_total, s.currency, status, idOf(s.customer), idOf(s.payment_intent), idOf(s.subscription), t);
      return paid
        ? { result: 'processed', note: `Order fulfilled: ${productName(kind)}, ${money(s.amount_total, s.currency ?? 'usd')}`, statements: [stmt] }
        : { result: 'processed', note: 'Checkout done, payment still pending. Not shipping yet.', statements: [stmt] };
    }
    case 'checkout.session.async_payment_failed': {
      const s = event.data.object as Stripe.Checkout.Session;
      return {
        result: 'processed',
        note: 'Delayed payment failed. Order cancelled, nothing shipped.',
        statements: [env.DB.prepare("UPDATE orders SET status = 'payment_failed', updated_at = ? WHERE session_id = ?").bind(t, s.id)],
      };
    }
    case 'payment_intent.payment_failed': {
      const pi = event.data.object as Stripe.PaymentIntent;
      const reason = pi.last_payment_error?.message ?? 'Card declined';
      return { result: 'processed', note: `Payment declined (${reason.replace(/\.$/, '')}). Nothing shipped.`, statements: [] };
    }
    case 'invoice.paid': {
      const inv = event.data.object as Stripe.Invoice;
      return { result: 'processed', note: `Subscription invoice paid: ${money(inv.amount_paid, inv.currency)}. Next bag queued.`, statements: [] };
    }
    case 'invoice.payment_failed': {
      const inv = event.data.object as Stripe.Invoice;
      return { result: 'processed', note: `Renewal failed (${money(inv.amount_due, inv.currency)}). Customer asked to update their card.`, statements: [] };
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const sub = event.data.object as Stripe.Subscription;
      const status = event.type === 'customer.subscription.deleted' ? 'canceled' : sub.status;
      // Events can arrive out of order: only apply a change that is newer than what we already have.
      const stmt = env.DB.prepare(
        `INSERT INTO subscriptions (id, visitor, status, last_event_created, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, last_event_created = excluded.last_event_created, updated_at = excluded.updated_at
         WHERE excluded.last_event_created >= subscriptions.last_event_created`,
      ).bind(sub.id, visitor, status, event.created, t);
      return { result: 'processed', note: `Subscription is now ${status.replace('_', ' ')}.`, statements: [stmt] };
    }
    case 'charge.refunded': {
      const ch = event.data.object as Stripe.Charge;
      return {
        result: 'processed',
        note: `Refund of ${money(ch.amount_refunded, ch.currency)} recorded on the order.`,
        statements: [env.DB.prepare("UPDATE orders SET status = 'refunded', updated_at = ? WHERE payment_intent = ?").bind(t, idOf(ch.payment_intent))],
      };
    }
    case 'charge.dispute.created': {
      const d = event.data.object as Stripe.Dispute;
      return {
        result: 'processed',
        note: `Dispute opened (${money(d.amount, d.currency)}). Order flagged for evidence.`,
        statements: [env.DB.prepare("UPDATE orders SET status = 'disputed', updated_at = ? WHERE payment_intent = ?").bind(t, idOf(d.payment_intent))],
      };
    }
    default:
      return { result: 'ignored', note: `Not subscribed to ${event.type}; acknowledged.`, statements: [] };
  }
}

function describe(event: Stripe.Event): { summary: string; amount: number | null; currency: string | null; objectId: string | null } {
  const o = event.data.object as unknown as Record<string, unknown>;
  const amount =
    (o.amount_total as number | undefined) ??
    (o.amount_paid as number | undefined) ??
    (o.amount_refunded as number | undefined) ??
    (o.amount as number | undefined) ??
    null;
  return {
    summary: event.type.replace(/[._]/g, ' '),
    amount: typeof amount === 'number' ? amount : null,
    currency: (o.currency as string | undefined) ?? null,
    objectId: (o.id as string | undefined) ?? null,
  };
}

/**
 * Verify, deduplicate and apply one webhook delivery.
 * `visitorHint` is only used to show a rejected (unverifiable) request to the visitor who sent it.
 */
export async function handleWebhook(
  env: Env,
  stripe: Stripe,
  rawBody: string,
  signature: string | null,
  visitorHint = 'unknown',
): Promise<WebhookOutcome> {
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(rawBody, signature ?? '', env.STRIPE_WEBHOOK_SECRET, undefined, cryptoProvider);
  } catch {
    const note = 'Signature check failed. Request rejected, nothing changed.';
    await logDelivery(env, null, visitorHint, 'rejected', note);
    return { status: 400, result: 'rejected', note };
  }

  const visitor = await resolveVisitor(env, event);
  const seen = await env.DB.prepare('SELECT 1 FROM events WHERE id = ?').bind(event.id).first();
  if (seen) {
    const note = 'Already processed. Skipped, so nothing ships twice.';
    await logDelivery(env, event.id, visitor, 'duplicate', note);
    return { status: 200, result: 'duplicate', note, eventId: event.id };
  }

  const info = describe(event);
  const applied = apply(env, event, visitor);
  const insertEvent = env.DB.prepare(
    'INSERT INTO events (id, type, visitor, object_id, amount, currency, summary, stripe_created, raw, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).bind(event.id, event.type, visitor, info.objectId, info.amount, info.currency, info.summary, event.created, rawBody, now());

  try {
    // One transaction: the event is marked as seen only if its effects were written too.
    await env.DB.batch([insertEvent, ...applied.statements]);
  } catch (err) {
    if (String(err).includes('UNIQUE')) {
      const note = 'Already processed (parallel delivery). Skipped.';
      await logDelivery(env, event.id, visitor, 'duplicate', note);
      return { status: 200, result: 'duplicate', note, eventId: event.id };
    }
    throw err; // 500: Stripe will retry later, and nothing was half-written.
  }
  await logDelivery(env, event.id, visitor, applied.result, applied.note);
  return { status: 200, result: applied.result, note: applied.note, eventId: event.id };
}
