BEGIN;
CREATE TABLE reorder_rewards (
  origin_order_id text PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  token varchar(32) UNIQUE NOT NULL CHECK (token ~ '^[0-9a-f]{32}$'),
  phone_digest varchar(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE reorder_reward_redemptions (
  phone_digest varchar(64) PRIMARY KEY,
  origin_order_id text NOT NULL REFERENCES reorder_rewards(origin_order_id) ON DELETE CASCADE,
  redeemed_order_id text UNIQUE NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app_settings(key,value) VALUES ('storefront.reorderRewardStartsAt', to_jsonb(now())) ON CONFLICT(key) DO NOTHING;
COMMIT;
