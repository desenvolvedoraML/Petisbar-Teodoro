BEGIN;

-- Copão isca a partir de R$ 10, somente para retirada (12/12/2026).
-- O tamanho 300ml entra como opção do Copão (p-drk010) com preço próprio
-- (variante inativa p-drk012, editável no ERP) e restrição de modalidade.
-- Na entrega o Copão não aparece no cardápio; o servidor também recusa
-- itens de copão em pedidos de entrega.
INSERT INTO products (id, sku, name, category, description, sale_price, active)
VALUES ('p-drk012', 'DRK012', 'Copão 300ml (opção retirada)', 'Drinks',
        'Preço da opção 300ml do Copão, somente para retirada', 10.00, false)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  sale_price = EXCLUDED.sale_price,
  active = false,
  updated_at = now();

-- Acrescenta a opção 300ml no início do grupo de tamanho, se ainda não existir.
UPDATE products AS product
SET option_groups = (
  SELECT jsonb_agg(
    CASE WHEN option_group->>'key' = 'size'
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(option_group->'options') AS existing(option)
        WHERE existing.option->>'value' = '300ml'
      )
    THEN jsonb_set(option_group, '{options}',
      '[{"value":"300ml","label":"300 ml","priceMode":"replace","stockMode":"none","priceProductId":"p-drk012","fulfillmentType":"retirada"}]'::jsonb
      || (option_group->'options'), true)
    ELSE option_group END
    ORDER BY group_index
  )
  FROM jsonb_array_elements(product.option_groups) WITH ORDINALITY AS groups(option_group, group_index)
)
WHERE product.id = 'p-drk010'
  AND jsonb_typeof(product.option_groups) = 'array';

-- Garante a restrição de retirada na opção 300ml mesmo se ela já existir.
UPDATE products AS product
SET option_groups = (
  SELECT jsonb_agg(
    CASE WHEN option_group->>'key' = 'size' THEN
      jsonb_set(option_group, '{options}', (
        SELECT jsonb_agg(
          CASE WHEN option->>'value' = '300ml'
            THEN option || '{"priceMode":"replace","priceProductId":"p-drk012","fulfillmentType":"retirada"}'::jsonb
            ELSE option END
          ORDER BY option_index
        )
        FROM jsonb_array_elements(option_group->'options') WITH ORDINALITY AS options(option, option_index)
      ), true)
    ELSE option_group END
    ORDER BY group_index
  )
  FROM jsonb_array_elements(product.option_groups) WITH ORDINALITY AS groups(option_group, group_index)
)
WHERE product.id = 'p-drk010'
  AND jsonb_typeof(product.option_groups) = 'array';

UPDATE products
SET description = 'Copão personalizável de 300ml, 500ml ou 700ml com vodka ou whisky, energético e gelo saborizado. Somente para retirada.',
    updated_at = now()
WHERE id = 'p-drk010';

COMMIT;
