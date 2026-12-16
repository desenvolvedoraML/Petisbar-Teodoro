import { z } from 'zod';
import '../../../js/nutrition.js';

const positive = z.number().positive().max(1e9).optional();
const value = z.number().nonnegative().max(1e6).optional();
const base = z.enum(['g','ml']);
export const ingredientNutrition = z.strictObject({
  status: z.enum(['complete','incomplete','na']), base,
  kcal: value, protein: value, carbs: value, fat: value,
  density: positive, unitSize: positive,
  source: z.enum(['TBCA','TACO','Rótulo']).optional(),
  reference: z.string().trim().max(200).optional(),
  state: z.string().trim().max(100).optional(), date: z.iso.date().optional()
}).refine(n => n.status !== 'complete' || (
  Nutrition.keys.every(k => n[k] !== undefined) && n.source && n.reference && n.state && n.date
)).optional();

export const recipeNutrition = z.strictObject({
  output: positive, unit: base, portions: z.int().positive().max(100000).optional(),
  portionSize: positive, density: positive, loss: z.number().min(0).max(100).optional(),
  oilId: z.string().min(1).max(100).optional(), oilGrams: value
}).refine(n => Boolean(n.oilId) === (n.oilGrams !== undefined)).optional();

export const selectionSchema = z.object({
  lines: z.array(z.object({
    productId: z.string().min(1).max(100), quantity: z.int().positive().max(10000).default(1),
    options: z.record(z.string(), z.union([z.string(), z.array(z.string()).max(50)])).optional()
  })).min(1).max(100)
});

export async function previewNutrition(db, lines) {
  // A single snapshot keeps recipes and their ingredient profiles consistent.
  const { rows: [data] } = await db.query(`
    SELECT
    (SELECT json_agg(p) FROM (SELECT id,name AS nome, option_groups AS "optionGroups" FROM products) p) products,
    (SELECT json_agg(i) FROM (SELECT id,name AS nome,category AS categoria,nutrition FROM ingredients) i) ingredients,
    (SELECT json_agg(s) FROM (SELECT product_id AS "produtoId",yield AS rendimento,nutrition,
      (SELECT json_agg(json_build_object('ingredientId',ingredient_id,'preparationId',preparation_id,
        'quantity',quantity,'unit',unit)) FROM technical_sheet_items WHERE sheet_id=t.id) items
      FROM technical_sheets t) s) sheets,
    (SELECT json_agg(c) FROM (SELECT id,name,status,product_id AS "productId",recipe_type AS "recipeType",
      output_yield AS "outputYield",output_unit AS "outputUnit",nutrition,
      (SELECT json_agg(json_build_object('ingredientId',ingredient_id,'preparationId',preparation_id,
        'itemName',item_name,'quantity',quantity,'unit',unit,'isPackaging',is_packaging))
        FROM recipe_card_items WHERE recipe_id=r.id) items FROM recipe_cards r) c) cards
  `);
  return Nutrition.selection(lines, data.products || [], data.sheets || [], data.ingredients || [], data.cards || []);
}
