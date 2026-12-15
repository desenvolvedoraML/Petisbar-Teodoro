BEGIN;

-- Batidinha de açaí não tem complementos: remove o grupo de escolha
-- (leite condensado, leite em pó, granola, paçoca) do produto.
UPDATE products
SET option_groups = COALESCE((
      SELECT jsonb_agg(option_group ORDER BY group_index)
      FROM jsonb_array_elements(option_groups) WITH ORDINALITY AS groups(option_group, group_index)
      WHERE option_group->>'key' <> 'complement'
    ), '[]'::jsonb),
    description = regexp_replace(description, '\s*[-—]?\s*finalize com os complementos[^.]*\.', '.', 'i'),
    updated_at = now()
WHERE id = 'p-aca001'
  AND jsonb_typeof(option_groups) = 'array';

-- Combos: a descrição não mostra mais o percentual de desconto.
-- O preço antigo riscado + "a partir de" é calculado na vitrine.
UPDATE promotions
SET description = regexp_replace(description, ',\s*com\s+\d+%\s+de desconto sobre os itens escolhidos', '', 'i'),
    updated_at = now()
WHERE code IN ('SOLO-COMPLETO','PRA-DIVIDIR','CASAL-ECONOMICO','FAMILIA-PETISBAR');

COMMIT;
