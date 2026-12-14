export type DeliveryResult = 'processed' | 'duplicate' | 'rejected' | 'ignored';

export interface Delivery {
  seq: number;
  event_id: string | null;
  result: DeliveryResult;
  note: string;
  at: number;
  type: string | null;
  amount: number | null;
  currency: string | null;
}

export interface Finding {
  key: string;
  order_no: string | null;
  pi: string;
  customer: string;
  kind: 'ok' | 'missed_payment' | 'refund_not_synced' | 'shipped_unpaid' | 'missing_order' | 'duplicate' | 'amount_mismatch';
  store: { status: string; amount: number } | null;
  stripe: { status: string; amount: number };
  problem: string;
  fix: string;
}

export interface StoreRow { order_no: string; payment_intent: string; customer: string; amount: number; status: string }

function makeVisitor(): string {
  const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => a[b % a.length]).join('');
}

export const visitor: string = (() => {
  try {
    const params = new URLSearchParams(location.search);
    if (params.has('story')) return makeVisitor(); // every recording starts clean
    const saved = localStorage.getItem('roastery-visitor');
    if (saved && /^[a-z0-9]{8,32}$/.test(saved)) return saved;
    const v = makeVisitor();
    localStorage.setItem('roastery-visitor', v);
    return v;
  } catch {
    return makeVisitor();
  }
})();

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { headers: { 'content-type': 'application/json' }, ...init });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

const post = <T>(path: string, body: object) => call<T>(path, { method: 'POST', body: JSON.stringify({ visitor, ...body }) });

export const api = {
  config: () => call<{ publishableKey: string }>('/api/config'),
  checkout: (kind: 'bag' | 'subscription') => post<{ clientSecret: string; sessionId: string }>('/api/checkout', { kind }),
  feed: (after: number) => call<{ deliveries: Delivery[]; orders: unknown[] }>(`/api/feed?visitor=${visitor}&after=${after}`),
  retry: (eventId: string) => post<{ result: DeliveryResult; note: string }>('/api/simulate/retry', { eventId }),
  forged: () => post<{ result: DeliveryResult; note: string }>('/api/simulate/forged', {}),
  repairReset: () => post<{ store: StoreRow[] }>('/api/repair/reset', {}),
  repairScan: () => call<{ findings: Finding[] }>(`/api/repair/scan?visitor=${visitor}`),
  repairFix: () => post<{ fixed: Finding[]; findings: Finding[] }>('/api/repair/fix', {}),
};

export function money(cents: number | null | undefined, currency = 'usd'): string {
  if (cents == null) return '';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase(), maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
}

export const story = new URLSearchParams(location.search).has('story');

/** Sound cues for the video edit: the recorder reads these timestamps and the editor places matching SFX. */
export function sfx(kind: string): void {
  const w = window as unknown as { __sfx?: { k: string; t: number }[] };
  (w.__sfx ??= []).push({ k: kind, t: performance.now() });
}
