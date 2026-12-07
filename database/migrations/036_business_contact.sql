BEGIN;

-- Rotate only the storefront contact. Do not overwrite a later manual change.
INSERT INTO app_settings (key, value) VALUES
  ('storefront.whatsapp', to_jsonb('5521974956178'::text))
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value, updated_at = now()
WHERE regexp_replace(app_settings.value #>> '{}', '[^0-9]', '', 'g')
      IN ('', '21975816050', '5521975816050');

-- Keep the separate business profile in sync when its phone is blank or is
-- the retired line. Preserve a distinct landline and all other profile data.
INSERT INTO app_settings (key, value)
SELECT 'restaurante', jsonb_build_object('telefone', '(21) 97495-6178'::text)
WHERE EXISTS (
  SELECT 1 FROM app_settings
  WHERE key = 'storefront.whatsapp' AND value = to_jsonb('5521974956178'::text)
)
ON CONFLICT (key) DO UPDATE
SET value = jsonb_set(app_settings.value, '{telefone}', EXCLUDED.value->'telefone'),
    updated_at = now()
WHERE jsonb_typeof(app_settings.value) = 'object'
  AND regexp_replace(coalesce(app_settings.value->>'telefone', ''), '[^0-9]', '', 'g')
      IN ('', '21975816050', '5521975816050');

COMMIT;
