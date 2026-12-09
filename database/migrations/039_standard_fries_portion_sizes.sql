UPDATE products AS p
SET option_groups = (
  SELECT jsonb_agg(
    CASE WHEN group_entry.value->>'key' = 'size' THEN
      jsonb_set(group_entry.value, '{options}', COALESCE((
        SELECT jsonb_agg(
          CASE size_entry.value->>'value'
            WHEN 'P' THEN jsonb_set(size_entry.value, '{label}', to_jsonb('P — 300 g'::text))
            WHEN 'G' THEN jsonb_set(size_entry.value, '{label}', to_jsonb('G — 500 g'::text))
            ELSE size_entry.value
          END ORDER BY size_entry.position)
        FROM jsonb_array_elements(group_entry.value->'options') WITH ORDINALITY AS size_entry(value, position)
      ), '[]'::jsonb))
    ELSE group_entry.value
    END ORDER BY group_entry.position)
  FROM jsonb_array_elements(p.option_groups) WITH ORDINALITY AS group_entry(value, position)
), updated_at = NOW()
WHERE p.id IN ('p-pet001', 'p-pet002') AND p.option_groups @> '[{"key":"size"}]'::jsonb;

UPDATE products
SET weight_grams = CASE WHEN id IN ('p-pet001', 'p-pet002') THEN 300 ELSE 500 END,
    description = CASE WHEN id = 'p-pet002'
      THEN 'Batata frita com cheddar e bacon. Porção total de 300 g (P) ou 500 g (G), com as coberturas incluídas.'
      ELSE description END,
    name = CASE WHEN id = 'p-pet007' THEN regexp_replace(name, '700[[:space:]]*g', '500 g', 'gi')
      ELSE name END,
    updated_at = NOW()
WHERE id IN ('p-pet001', 'p-pet002', 'p-pet006', 'p-pet007');

-- Peso nominal da porção montada. Mantém a proporção da batata e das
-- coberturas, com arredondamento em gramas inteiros para a cozinha.
WITH portions(product_id, ingredient_id, grams) AS (VALUES
  ('p-pet002', 'i-016', 225), ('p-pet002', 'i-017', 45), ('p-pet002', 'i-018', 30),
  ('p-pet007', 'i-016', 357), ('p-pet007', 'i-017', 86), ('p-pet007', 'i-018', 57)
)
UPDATE technical_sheet_items AS item
SET quantity = CASE item.unit WHEN 'kg' THEN portions.grams / 1000.0 ELSE portions.grams END
    * sheet.yield
FROM technical_sheets AS sheet, portions
WHERE sheet.product_id = portions.product_id AND item.sheet_id = sheet.id
  AND item.ingredient_id = portions.ingredient_id AND item.unit IN ('g', 'kg');
