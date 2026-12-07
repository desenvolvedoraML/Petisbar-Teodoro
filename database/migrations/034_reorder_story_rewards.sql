BEGIN;
-- Separate token namespace in storage: a rollback to the legacy API must not
-- turn a Story reward into a phone-only redemption.
CREATE TABLE reorder_story_rewards (
  origin_order_id text PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  token varchar(32) UNIQUE NOT NULL CHECK (token ~ '^[0-9a-f]{32}$'),
  reference varchar(16) UNIQUE NOT NULL CHECK (reference ~ '^PB-[A-F0-9]{12}$'),
  phone_digest varchar(64) NOT NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE reorder_reward_redemptions DROP CONSTRAINT reorder_reward_redemptions_origin_order_id_fkey;
ALTER TABLE reorder_reward_redemptions ADD CONSTRAINT reorder_reward_redemptions_origin_order_id_fkey
  FOREIGN KEY (origin_order_id) REFERENCES orders(id) ON DELETE CASCADE;
COMMIT;
