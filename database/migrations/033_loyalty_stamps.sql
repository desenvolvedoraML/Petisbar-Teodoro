BEGIN;
CREATE TABLE loyalty_stamp_orders (
  order_id text PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  guest_claim_hash varchar(64) UNIQUE,
  guest_claim_expires_at timestamptz
);
CREATE TABLE loyalty_stamp_uses (
  redeemed_order_id text PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS orders_stamp_customer_index ON orders(customer_account_id,status)
  WHERE customer_account_id IS NOT NULL;
COMMIT;
