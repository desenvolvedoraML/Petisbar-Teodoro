-- Preserve the ingredient ID, stock, costs and recipe links. Only update the
-- original name; a name already changed by the operator must not be replaced.
UPDATE ingredients
SET name = 'Açaí na caixa', updated_at = now()
WHERE id = 'i-026' AND name = 'Açaí Pronto para Bater'
RETURNING id, name;
