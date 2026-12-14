-- Every Stripe event we have accepted (deduplicated by Stripe's event id).
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  visitor TEXT NOT NULL,
  object_id TEXT,
  amount INTEGER,
  currency TEXT,
  summary TEXT NOT NULL,
  stripe_created INTEGER NOT NULL,
  raw TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_visitor ON events(visitor);

-- Every delivery attempt that reached the webhook, including duplicates and forged requests.
CREATE TABLE IF NOT EXISTS deliveries (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT,
  visitor TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('processed','duplicate','rejected','ignored')),
  note TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS deliveries_visitor ON deliveries(visitor, seq);

-- The shop's own order records, written only by the webhook handler.
CREATE TABLE IF NOT EXISTS orders (
  session_id TEXT PRIMARY KEY,
  visitor TEXT NOT NULL,
  kind TEXT NOT NULL,
  amount INTEGER,
  currency TEXT,
  status TEXT NOT NULL,
  customer_id TEXT,
  payment_intent TEXT,
  subscription_id TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS orders_pi ON orders(payment_intent);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  visitor TEXT NOT NULL,
  status TEXT NOT NULL,
  last_event_created INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Repair demo: a per-visitor copy of a store database that has drifted away from Stripe.
CREATE TABLE IF NOT EXISTS store_orders (
  visitor TEXT NOT NULL,
  order_no TEXT NOT NULL,
  payment_intent TEXT NOT NULL,
  customer TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL,
  PRIMARY KEY (visitor, order_no)
);
