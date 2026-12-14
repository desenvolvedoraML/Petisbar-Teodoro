-- Cardápio em perguntas nos 6 potes de lançamento:
-- 1ª pergunta: quer turbinar? (bacon/muçarela/Catupiry +R$ 5, como já estava)
-- 2ª pergunta: um presente — paçoca grátis (a palha faz parte do prato,
-- não é presente; a palha extra separada continua como adicional pago).
UPDATE products AS product
SET option_groups = (
  SELECT COALESCE(jsonb_agg(
    CASE WHEN option_group->>'key'='toppings' THEN
      jsonb_set(
        jsonb_set(option_group,'{label}','"1ª pergunta — Quer turbinar seu pote?"'::jsonb,true),
        '{options}',
        (
          SELECT jsonb_agg(
            CASE WHEN option->>'value'='batata-palha'
              THEN jsonb_set(option,'{label}','"Batata palha extra — enviada separadamente"'::jsonb,true)
              ELSE option END
            ORDER BY option_index
          )
          FROM jsonb_array_elements(option_group->'options') WITH ORDINALITY AS options(option,option_index)
        ),
        true
      )
    ELSE option_group END
    ORDER BY group_index
  ), '[]'::jsonb)
  FROM jsonb_array_elements(product.option_groups) WITH ORDINALITY AS groups(option_group,group_index)
) || CASE WHEN EXISTS (
    SELECT 1 FROM jsonb_array_elements(product.option_groups) AS group_data(option_group)
    WHERE group_data.option_group->>'key'='gift'
  ) THEN '[]'::jsonb ELSE '[{
    "key":"gift","type":"radio","required":false,
    "label":"2ª pergunta — Um presente pra você 🎁",
    "options":[
      {"label":"Paçoca de presente","value":"pacoca","priceMode":"base","stockMode":"none","priceProductId":null,"fulfillmentType":null},
      {"label":"Sem paçoca, obrigado","value":"sem-pacoca","priceMode":"base","stockMode":"none","priceProductId":null,"fulfillmentType":null}
    ]
  }]'::jsonb END,
    updated_at = now()
WHERE product.id IN ('p-br004','p-br005','p-1791993030826-jfj9a','p-1791993051969-f6ivs','p-1791993003813-xnkj7','p-1791993015540-7arr9')
  AND jsonb_typeof(product.option_groups)='array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(product.option_groups) AS group_data(option_group)
    WHERE group_data.option_group->>'key'='toppings'
  );
