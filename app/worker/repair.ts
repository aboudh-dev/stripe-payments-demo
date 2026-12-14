import type Stripe from 'stripe';
import type { Env } from './env';

/**
 * Repair demo: a store database that drifted away from Stripe (missed webhooks, refunds never synced,
 * orders shipped on failed payments, duplicates). The scan compares it against LIVE Stripe test-mode
 * data and the fix writes Stripe's truth back into the store.
 */

export type StripeTruth = { pi: string; customer: string; amount: number; status: 'paid' | 'refunded' | 'failed'; created: number };
export type StoreRow = { order_no: string; payment_intent: string; customer: string; amount: number; status: string };

export type FindingKind = 'ok' | 'missed_payment' | 'refund_not_synced' | 'shipped_unpaid' | 'missing_order' | 'duplicate' | 'amount_mismatch';

export interface Finding {
  key: string;
  order_no: string | null;
  pi: string;
  customer: string;
  kind: FindingKind;
  store: { status: string; amount: number } | null;
  stripe: { status: string; amount: number };
  problem: string;
  fix: string;
}

const PROBLEM: Record<FindingKind, [string, string]> = {
  ok: ['Matches Stripe', 'Nothing to do'],
  missed_payment: ['Paid in Stripe, still "unpaid" in your store', 'Mark paid, release the order'],
  refund_not_synced: ['Refunded in Stripe, still "paid" in your store', 'Mark refunded, stop fulfilment'],
  shipped_unpaid: ['Payment failed in Stripe, but the store marked it paid', 'Mark failed, flag for follow-up'],
  missing_order: ['Customer paid, but there is no order in your store', 'Recreate the order from Stripe'],
  duplicate: ['Same payment recorded twice', 'Remove the duplicate order'],
  amount_mismatch: ['Amount differs from what Stripe charged', "Correct the amount to Stripe's"],
};

function truthStatus(pi: Stripe.PaymentIntent): StripeTruth['status'] {
  if (pi.status !== 'succeeded') return 'failed';
  const charge = pi.latest_charge && typeof pi.latest_charge !== 'string' ? pi.latest_charge : null;
  if (charge && charge.amount_refunded >= charge.amount) return 'refunded';
  return 'paid';
}

export async function fetchTruth(stripe: Stripe): Promise<StripeTruth[]> {
  const res = await stripe.paymentIntents.search({
    query: "metadata['demo']:'repair'",
    limit: 100,
    expand: ['data.latest_charge'],
  });
  return res.data
    .map((pi) => ({
      pi: pi.id,
      customer: pi.metadata.customer_name ?? 'Customer',
      amount: pi.amount,
      status: truthStatus(pi),
      created: pi.created,
    }))
    .sort((a, b) => a.created - b.created || a.pi.localeCompare(b.pi));
}

/** Deterministically build a drifted copy of the store from Stripe's truth. */
export function driftedStore(truth: StripeTruth[]): StoreRow[] {
  const rows: StoreRow[] = [];
  let n = 1041;
  const paid = truth.filter((t) => t.status === 'paid');
  const plan = new Map<string, 'unpaid' | 'missing' | 'duplicate' | 'amount'>();
  paid.slice(0, 3).forEach((t) => plan.set(t.pi, 'unpaid'));
  paid.slice(3, 5).forEach((t) => plan.set(t.pi, 'missing'));
  paid.slice(5, 6).forEach((t) => plan.set(t.pi, 'duplicate'));
  paid.slice(6, 7).forEach((t) => plan.set(t.pi, 'amount'));

  let failedSeen = 0;
  for (const t of truth) {
    const p = plan.get(t.pi);
    const base = { payment_intent: t.pi, customer: t.customer, amount: t.amount };
    if (p === 'missing') continue;
    let status: string = t.status;
    if (t.status === 'refunded') status = 'paid'; // refund never synced
    if (t.status === 'failed') status = failedSeen++ === 0 ? 'paid' : 'failed'; // first failed one got shipped anyway
    if (p === 'unpaid') status = 'unpaid';
    rows.push({ order_no: `#${n++}`, ...base, status, amount: p === 'amount' ? t.amount - 500 : t.amount });
    if (p === 'duplicate') rows.push({ order_no: `#${n++}`, ...base, status });
  }
  return rows;
}

export function compare(truth: StripeTruth[], store: StoreRow[]): Finding[] {
  const findings: Finding[] = [];
  const seenPi = new Set<string>();
  for (const row of store) {
    const t = truth.find((x) => x.pi === row.payment_intent);
    if (!t) continue; // not a Stripe-backed order (none in this demo)
    let kind: FindingKind = 'ok';
    if (seenPi.has(row.payment_intent)) kind = 'duplicate';
    else if (t.status === 'paid' && row.status === 'unpaid') kind = 'missed_payment';
    else if (t.status === 'refunded' && row.status !== 'refunded') kind = 'refund_not_synced';
    else if (t.status === 'failed' && row.status === 'paid') kind = 'shipped_unpaid';
    else if (row.amount !== t.amount) kind = 'amount_mismatch';
    else if (row.status !== t.status) kind = t.status === 'paid' ? 'missed_payment' : t.status === 'refunded' ? 'refund_not_synced' : 'shipped_unpaid';
    seenPi.add(row.payment_intent);
    const [problem, fix] = PROBLEM[kind];
    findings.push({
      key: row.order_no,
      order_no: row.order_no,
      pi: t.pi,
      customer: row.customer,
      kind,
      store: { status: row.status, amount: row.amount },
      stripe: { status: t.status, amount: t.amount },
      problem,
      fix,
    });
  }
  for (const t of truth) {
    if (seenPi.has(t.pi) || t.status !== 'paid') continue;
    const [problem, fix] = PROBLEM.missing_order;
    findings.push({ key: `missing-${t.pi}`, order_no: null, pi: t.pi, customer: t.customer, kind: 'missing_order', store: null, stripe: { status: t.status, amount: t.amount }, problem, fix });
  }
  return findings;
}

export async function loadStore(env: Env, visitor: string): Promise<StoreRow[]> {
  const { results } = await env.DB.prepare('SELECT order_no, payment_intent, customer, amount, status FROM store_orders WHERE visitor = ? ORDER BY order_no')
    .bind(visitor)
    .all<StoreRow>();
  return results;
}

export async function resetStore(env: Env, visitor: string, truth: StripeTruth[]): Promise<void> {
  const rows = driftedStore(truth);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM store_orders WHERE visitor = ?').bind(visitor),
    ...rows.map((r) =>
      env.DB.prepare('INSERT INTO store_orders (visitor, order_no, payment_intent, customer, amount, status) VALUES (?, ?, ?, ?, ?, ?)').bind(
        visitor, r.order_no, r.payment_intent, r.customer, r.amount, r.status,
      ),
    ),
  ]);
}

export async function applyFixes(env: Env, visitor: string, findings: Finding[]): Promise<void> {
  const stmts: D1PreparedStatement[] = [];
  const store = await loadStore(env, visitor);
  let next = Math.max(1040, ...store.map((r) => Number(r.order_no.slice(1)) || 0)) + 1;
  for (const f of findings) {
    switch (f.kind) {
      case 'missed_payment':
      case 'refund_not_synced':
      case 'shipped_unpaid':
      case 'amount_mismatch':
        stmts.push(
          env.DB.prepare('UPDATE store_orders SET status = ?, amount = ? WHERE visitor = ? AND order_no = ?').bind(f.stripe.status, f.stripe.amount, visitor, f.order_no),
        );
        break;
      case 'duplicate':
        stmts.push(env.DB.prepare('DELETE FROM store_orders WHERE visitor = ? AND order_no = ?').bind(visitor, f.order_no));
        break;
      case 'missing_order':
        stmts.push(
          env.DB.prepare('INSERT INTO store_orders (visitor, order_no, payment_intent, customer, amount, status) VALUES (?, ?, ?, ?, ?, ?)').bind(
            visitor, `#${next++}`, f.pi, f.customer, f.stripe.amount, f.stripe.status,
          ),
        );
        break;
      default:
        break;
    }
  }
  if (stmts.length) await env.DB.batch(stmts);
}
