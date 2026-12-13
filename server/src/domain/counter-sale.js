import { z } from 'zod';
const categoryKey = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
const alcohol = new Set(['cervejas','cerveja','drinks','destilados','vinhos','bebidas alcoolicas']);
const drinks = new Set([...alcohol,'bebidas','refrigerantes','aguas','energeticos','acai','batidinha de acai','bebidas nao alcoolicas']);
export const counterDrink = category => drinks.has(categoryKey(category));
export const counterAlcohol = category => alcohol.has(categoryKey(category));

const options = z.record(z.string().regex(/^[a-z][a-zA-Z0-9_-]{0,39}$/),
  z.union([z.string().min(1).max(100),z.array(z.string().min(1).max(100)).max(30)])).default({});
export const counterQuoteSchema = z.object({items:z.array(z.object({
  productId:z.string().min(1).max(100),quantity:z.number().int().min(1).max(100),options,
})).min(1).max(40)}).strict();
export const counterSaleSchema = counterQuoteSchema.extend({
  paymentMethod:z.enum(['Dinheiro','Cartão Débito','Cartão Crédito','PIX']),
  requestKey:z.string().uuid(), expectedTotal:z.number().positive().max(100000),
  paymentConfirmed:z.literal(true), adultConfirmed:z.boolean().default(false),
}).strict();

// The launch menu's Copão stores price-only variant references. Do not
// silently deduct a generic count in place of the selected drink and ice.
export function counterStockConfigurationError(products, lines) {
  for (const line of lines) {
    const product=products.get(line.productId);
    if (!product || !['p-drk010','p-drk011'].includes(product.id)) continue;
    const groupChoice=key=>product.option_groups?.find(g=>g.key===key)?.options?.find(o=>o.value===line.options[key]);
    const beverage=groupChoice('beverage'),ice=groupChoice('iceFlavor');
    if(!beverage?.priceProductId || !['replace','add'].includes(beverage.stockMode) || !ice?.priceProductId || ice.stockMode!=='add' || beverage.priceProductId===ice.priceProductId) return 'counter_stock_unconfigured';
  }
  return null;
}
