BEGIN;

-- Combos de lançamento aprovados em 12/12/2026.
-- Solo Completo e Pra Dividir: 5% sobre os itens escolhidos.
-- Casal Econômico e Família Petisbar: 8% sobre os itens escolhidos.
-- O preço cobrado continua vindo do ERP (sale_price de cada item);
-- o desconto é aplicado pelo motor de promoções no servidor.
INSERT INTO promotions (code,name,description,rule_type,discount_percent,active,priority) VALUES
  ('SOLO-COMPLETO','Solo Completo','1 pote de batata recheada + 1 batidinha de açaí 300ml, com 5% de desconto sobre os itens escolhidos. Serve 1 pessoa.','combo',5,true,130),
  ('PRA-DIVIDIR','Pra Dividir… ou Não','2 potes de batata recheada + 2 batidinhas de açaí 300ml, com 5% de desconto sobre os itens escolhidos.','combo',5,true,120),
  ('CASAL-ECONOMICO','Casal Econômico','2 potes de batata recheada + 2 refrigerantes lata, com 8% de desconto sobre os itens escolhidos.','combo',8,true,110),
  ('FAMILIA-PETISBAR','Família Petisbar','4 potes de batata recheada + 4 refrigerantes lata, com 8% de desconto sobre os itens escolhidos.','combo',8,true,105)
ON CONFLICT (code) DO UPDATE SET
  name=EXCLUDED.name,
  description=EXCLUDED.description,
  rule_type='combo',
  discount_percent=EXCLUDED.discount_percent,
  discount_amount=NULL,
  combo_price=NULL,
  active=true,
  priority=EXCLUDED.priority,
  updated_at=now();

-- Grupos de escolha de cada combo.
INSERT INTO promotion_groups (promotion_id,code,name,required_quantity,max_quantity,allow_same_product,active)
SELECT p.id,g.code,g.name,g.qty,g.qty,true,true
FROM promotions p
JOIN (VALUES
  ('SOLO-COMPLETO','pote','Pote de batata recheada',1),
  ('SOLO-COMPLETO','batidinha','Batidinha de açaí',1),
  ('PRA-DIVIDIR','potes','Potes de batata recheada',2),
  ('PRA-DIVIDIR','batidinhas','Batidinhas de açaí',2),
  ('CASAL-ECONOMICO','potes','Potes de batata recheada',2),
  ('CASAL-ECONOMICO','refrigerantes','Refrigerantes lata',2),
  ('FAMILIA-PETISBAR','potes','Potes de batata recheada',4),
  ('FAMILIA-PETISBAR','refrigerantes','Refrigerantes lata',4)
) AS g(promo_code,code,name,qty) ON g.promo_code=p.code
ON CONFLICT (promotion_id,code) DO UPDATE SET
  name=EXCLUDED.name,
  required_quantity=EXCLUDED.required_quantity,
  max_quantity=EXCLUDED.max_quantity,
  allow_same_product=true,
  active=true;

-- Potes: todos os sabores ativos da categoria no momento da implantação.
INSERT INTO promotion_group_products (group_id,product_id,surcharge)
SELECT g.id,pr.id,0
FROM promotion_groups g
JOIN promotions p ON p.id=g.promotion_id
JOIN products pr ON pr.active=true AND pr.category='BATATAS RECHEADAS'
WHERE p.code IN ('SOLO-COMPLETO','PRA-DIVIDIR','CASAL-ECONOMICO','FAMILIA-PETISBAR')
  AND g.code IN ('pote','potes')
ON CONFLICT (group_id,product_id) DO NOTHING;

-- Batidinha de açaí 300ml.
INSERT INTO promotion_group_products (group_id,product_id,surcharge)
SELECT g.id,pr.id,0
FROM promotion_groups g
JOIN promotions p ON p.id=g.promotion_id
JOIN products pr ON pr.id='p-aca001'
WHERE p.code IN ('SOLO-COMPLETO','PRA-DIVIDIR')
  AND g.code IN ('batidinha','batidinhas')
ON CONFLICT (group_id,product_id) DO NOTHING;

-- Refrigerantes lata ativos.
INSERT INTO promotion_group_products (group_id,product_id,surcharge)
SELECT g.id,pr.id,0
FROM promotion_groups g
JOIN promotions p ON p.id=g.promotion_id
JOIN products pr ON pr.active=true AND pr.category='Refrigerantes'
WHERE p.code IN ('CASAL-ECONOMICO','FAMILIA-PETISBAR')
  AND g.code='refrigerantes'
ON CONFLICT (group_id,product_id) DO NOTHING;

-- O combo antigo de duas batatas + 1 refrigerante sai da vitrine para não
-- duplicar com o Casal Econômico. Histórico e pedidos são preservados.
UPDATE promotions
SET active=false, updated_at=now()
WHERE code='COMBO-BATATA-RECHEADA' AND active=true;

INSERT INTO audit_logs(action,entity_type,entity_id,metadata)
SELECT 'promotion.launch_combos','promotion',id::text,
  jsonb_build_object('code',code,'name',name,'discountPercent',discount_percent,
    'reason','combos de lançamento aprovados em 12/12/2026','source','migration 040')
FROM promotions
WHERE code IN ('SOLO-COMPLETO','PRA-DIVIDIR','CASAL-ECONOMICO','FAMILIA-PETISBAR');

COMMIT;
