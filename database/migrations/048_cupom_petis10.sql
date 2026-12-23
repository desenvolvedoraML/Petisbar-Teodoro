BEGIN;

-- Cupom sempre visível no topo do cardápio: 10% OFF a partir de R$ 69,90
-- (acima do frete grátis de R$ 59,90, para empurrar o ticket sem empilhar
-- os dois benefícios no mesmo piso). Uso repetido pelo mesmo cliente e
-- acúmulo com combos liberados só para este cupom.
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS min_subtotal numeric(12,2)
  CHECK (min_subtotal IS NULL OR min_subtotal > 0);
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS repeatable boolean NOT NULL DEFAULT false;
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS stack_with_promotions boolean NOT NULL DEFAULT false;

-- A trava de uso único por telefone passa a ser regra da aplicação
-- (couponEligibility, com a linha do cupom travada no fechamento do pedido),
-- para o cupom repetível poder ser resgatado mais de uma vez.
ALTER TABLE coupon_redemptions
  DROP CONSTRAINT IF EXISTS coupon_redemptions_coupon_id_phone_normalized_key;

INSERT INTO coupons (code, discount_percent, max_discount, first_order_only, active,
                     min_subtotal, repeatable, stack_with_promotions, description)
VALUES ('PETIS10', 10, NULL, false, true, 69.90, true, true,
        '10% OFF em pedidos a partir de R$ 69,90')
ON CONFLICT (code) DO UPDATE SET discount_percent = EXCLUDED.discount_percent,
  max_discount = EXCLUDED.max_discount,
  first_order_only = EXCLUDED.first_order_only,
  active = EXCLUDED.active,
  min_subtotal = EXCLUDED.min_subtotal,
  repeatable = EXCLUDED.repeatable,
  stack_with_promotions = EXCLUDED.stack_with_promotions,
  description = EXCLUDED.description,
  updated_at = now();

COMMIT;
