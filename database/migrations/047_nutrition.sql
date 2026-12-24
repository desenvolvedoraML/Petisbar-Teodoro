-- NULL preserves unknown values, including for clients predating this migration.
ALTER TABLE ingredients ADD COLUMN IF NOT EXISTS nutrition jsonb;
ALTER TABLE technical_sheets ADD COLUMN IF NOT EXISTS nutrition jsonb;
ALTER TABLE recipe_cards ADD COLUMN IF NOT EXISTS nutrition jsonb;
