-- Caipirinha somente para retirada (some da entrega, como o copão).
UPDATE products
SET description = 'Caipirinha 500ml com cachaça 51, açúcar e gelo. Escolha limão, morango ou maracujá — somente para retirada.',
    updated_at = now()
WHERE id = 'p-drk001';
