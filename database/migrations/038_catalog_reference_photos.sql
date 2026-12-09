UPDATE products AS p
SET photo_url = photos.new_url, updated_at = NOW()
FROM (VALUES
  ('p-aca001', 'acai-joy.png', '../assets/catalogo/acai-300ml.webp'),
  ('p-agu001', 'water.jpg', '../assets/catalogo/agua-sem-gas.webp'),
  ('p-agu002', 'water.jpg', '../assets/catalogo/agua-com-gas.webp'),
  ('p-ene002', 'energy-drink.jpg', '../assets/catalogo/monster-energy.webp'),
  ('p-ref001', 'soda.jpg', '../assets/catalogo/refrigerante-lata.webp')
) AS photos (id, old_file, new_url)
WHERE p.id = photos.id
  AND (NULLIF(BTRIM(p.photo_url), '') IS NULL
    OR p.photo_url IN ('../assets/products/' || photos.old_file, './assets/products/' || photos.old_file,
                       '/assets/products/' || photos.old_file, 'assets/products/' || photos.old_file));

UPDATE products AS p
SET name = names.new_name, updated_at = NOW()
FROM (VALUES
  ('p-pet005', 'Isca de Carne', 'Porção de Iscas de Carne'),
  ('p-1791993044967-fl6uf', 'Batata de Iscas de Carne', 'Batata Recheada de Iscas de Carne'),
  ('p-1791993003813-xnkj7', 'Batata de Iscas aos Quatro Queijos', 'Batata Recheada de Iscas aos Quatro Queijos')
) AS names (id, old_name, new_name)
WHERE p.id = names.id AND p.name = names.old_name;
