BEGIN;

-- Correção: copão somente 500ml, todos somente para retirada (13/12/2026).
-- Montagens: Casa R$ 10, Smirnoff R$ 14,90, Whisky R$ 17,90, Gin R$ 14,90.
-- Gelo: coco, maracujá ou morango. Preços em variantes inativas editáveis no ERP.
INSERT INTO products (id, sku, name, category, description, sale_price, active)
VALUES
  ('p-drk012', 'DRK012', 'Copão da Casa 500ml (opção retirada)', 'Drinks',
   'Vodka nacional + energético + gelo saborizado. Somente para retirada.', 10.00, false),
  ('p-drk013', 'DRK013', 'Copão Smirnoff 500ml (opção retirada)', 'Drinks',
   'Smirnoff + energético + gelo saborizado. Somente para retirada.', 14.90, false),
  ('p-drk014', 'DRK014', 'Copão Whisky 500ml (opção retirada)', 'Drinks',
   'Whisky + energético + gelo saborizado. Somente para retirada.', 17.90, false),
  ('p-drk015', 'DRK015', 'Copão Gin 500ml (opção retirada)', 'Drinks',
   'Gin + energético + gelo saborizado. Somente para retirada.', 14.90, false)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  sale_price = EXCLUDED.sale_price,
  active = false,
  updated_at = now();

UPDATE products
SET name = 'Copão 500ml',
    description = 'Copão 500ml a partir de R$ 10,00: Casa, Smirnoff, Whisky ou Gin, com energético e gelo de coco, maracujá ou morango. Somente para retirada.',
    sale_price = 10.00,
    option_groups = '[
      {
        "key": "beverage",
        "label": "Escolha a montagem — copão 500ml",
        "type": "radio",
        "required": true,
        "options": [
          {"value": "casa", "label": "Copão da Casa — vodka nacional + energético", "priceMode": "replace", "stockMode": "none", "priceProductId": "p-drk012", "fulfillmentType": "retirada"},
          {"value": "smirnoff", "label": "Copão Smirnoff + energético", "priceMode": "replace", "stockMode": "none", "priceProductId": "p-drk013", "fulfillmentType": "retirada"},
          {"value": "whisky", "label": "Copão Whisky + energético", "priceMode": "replace", "stockMode": "none", "priceProductId": "p-drk014", "fulfillmentType": "retirada"},
          {"value": "gin", "label": "Copão Gin + energético", "priceMode": "replace", "stockMode": "none", "priceProductId": "p-drk015", "fulfillmentType": "retirada"}
        ]
      },
      {
        "key": "iceFlavor",
        "label": "Escolha o sabor do gelo",
        "type": "radio",
        "required": true,
        "options": [
          {"value": "coco", "label": "Coco", "priceMode": "base", "stockMode": "none"},
          {"value": "maracuja", "label": "Maracujá", "priceMode": "base", "stockMode": "none"},
          {"value": "morango", "label": "Morango", "priceMode": "base", "stockMode": "none"}
        ]
      }
    ]'::jsonb,
    updated_at = now()
WHERE id = 'p-drk010';

-- Sem 300ml/700ml: a variante antiga de 700ml sai da vitrine.
UPDATE products
SET active = false,
    updated_at = now()
WHERE id = 'p-drk011';

COMMIT;
