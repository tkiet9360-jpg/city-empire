CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  gems INTEGER NOT NULL DEFAULT 0 CHECK(gems >= 0),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  order_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  amount INTEGER NOT NULL,
  gems INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','paid','failed')),
  trans_id TEXT,
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  credited_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_orders_account_created ON orders(account_id,created_at DESC);
