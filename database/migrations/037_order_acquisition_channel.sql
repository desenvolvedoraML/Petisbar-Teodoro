ALTER TABLE orders ADD COLUMN IF NOT EXISTS acquisition_channel text
  CHECK (acquisition_channel IN ('Instagram', 'Google', 'WhatsApp', 'Facebook', 'TikTok', 'Outro canal', 'Mesa QR', 'Sem referência'));
