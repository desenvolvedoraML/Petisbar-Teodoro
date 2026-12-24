import { ingredientNutrition, recipeNutrition, selectionSchema, previewNutrition } from '../domain/nutrition.js';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { config } from '../config.js';
import { resolveIfoodPrice } from '../domain/ifood-pricing.js';
import { requirePermission } from '../middleware/auth.js';
import { withSellableProductStock } from '../services/product-stock.js';

const uploadedPhotoUrl = (productId, version = '') => `/api/v1/public/products/${encodeURIComponent(productId)}/photo${version?`?v=${version}`:''}`;

export function parseProductPhoto(value) {
  if (typeof value !== 'string' || !value.startsWith('data:')) return { photoUrl: value || null };
  const match = /^data:image\/jpeg;base64,([a-z0-9+/]+={0,2})$/i.exec(value);
  if (!match) return { error: 'product_photo_invalid' };
  const bytes = Buffer.from(match[1], 'base64');
  if (bytes.length > 1_000_000 || bytes.toString('base64') !== match[1]
    || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff
    || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) return { error: 'product_photo_invalid' };
  return { bytes };
}

const productSchema = z.object({
  id: z.string().min(1).max(100),
  sku: z.string().max(50).nullable().optional(),
  nome: z.string().min(1).max(200),
  categoria: z.string().min(1).max(100),
  descricao: z.string().max(2000).default(''),
  precoVenda: z.number().nonnegative(),
  precoIfood: z.number().nonnegative().nullable().optional(),
  ativoIfood: z.boolean().default(false),
  custoCompra: z.number().nonnegative().nullable().optional(),
  ativo: z.boolean().default(true),
  tempoPreparo: z.number().int().nonnegative().default(0),
  peso:z.number().nonnegative().max(1000000).optional(),
  estoqueAtual: z.number().nonnegative().nullable().optional(),
  estoqueMinimo: z.number().nonnegative().nullable().optional(),
  foto: z.string().max(1_400_000).nullable().optional(),
  optionGroups: z.array(z.object({
    key: z.string().regex(/^[a-z][a-zA-Z0-9_-]{0,39}$/),
    label: z.string().trim().min(1).max(100),
    type: z.enum(['radio','checkbox']).default('radio'),
    required: z.boolean().default(false),
    options: z.array(z.object({
      value: z.string().trim().min(1).max(60), label: z.string().trim().min(1).max(120),
      priceMode: z.enum(['base','replace','add']).default('base'),
      stockMode: z.enum(['none','replace','add']).default('none'),
      priceProductId: z.string().min(1).max(100).nullable().optional(),
      fulfillmentType: z.enum(['retirada','entrega']).nullable().optional(),
    })).min(1).max(40),
  })).max(20).default([]),
});

const ingredientSchema = z.object({
  nutrition: ingredientNutrition,
  id: z.string().min(1).max(100),
  sku: z.string().max(50).nullable().optional(),
  nome: z.string().min(1).max(200),
  categoria: z.string().min(1).max(100),
  unidade: z.string().min(1).max(20),
  estoqueAtual: z.number().nonnegative(),
  estoqueMinimo: z.number().nonnegative(),
  consumoMedioDiario: z.number().nonnegative().default(0),
  prazoReposicaoDias: z.number().int().nonnegative().default(0),
  quantidadePacote: z.number().positive().default(1),
  custoUnitario: z.number().nonnegative(),
  fornecedor: z.string().max(200).default(''),
  ativo: z.boolean().default(true),
});

const technicalSheetSchema = z.object({
  nutrition: recipeNutrition,
  id: z.string().min(1).max(100).optional(),
  rendimento: z.number().positive().default(1),
  modoPreparo: z.string().max(10000).optional(),
  itens: z.array(z.object({
    ingredienteId: z.string().min(1).max(100).nullable().optional(),
    preparacaoId: z.string().min(1).max(100).nullable().optional(),
    quantidade: z.number().positive(),
    unidade: z.string().min(1).max(20),
  }).refine(item => Boolean(item.ingredienteId) !== Boolean(item.preparacaoId), { message: 'exactly_one_component_required' })).default([]),
});

function sheetRows(rows) {
  return rows.map(row => ({
    id: row.id,
    productId: row.product_id,
    nutrition: row.nutrition,
    rendimento: Number(row.yield),
    modoPreparo: row.preparation_method,
    updatedAt: row.updated_at,
    items: row.items || [],
  }));
}

export default async function catalogRoutes(app) {
  app.get('/public/products/:id/photo', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    const id = z.string().min(1).max(100).parse(request.params.id);
    const { rows } = await app.db.query('SELECT image_bytes,sha256 FROM product_photo_assets WHERE product_id=$1',[id]);
    if(!rows[0])return reply.code(404).send({error:'product_photo_not_found'});
    const etag=`"${rows[0].sha256}"`;
    reply.header('Cache-Control','public, max-age=300, must-revalidate')
      .header('ETag',etag)
      .header('X-Content-Type-Options','nosniff')
      .type('image/jpeg');
    if(request.headers['if-none-match']===etag)return reply.code(304).send();
    return reply.send(rows[0].image_bytes);
  });

  app.get('/products', { preHandler: requirePermission('catalog.read') }, async () => {
    const { rows } = await app.db.query('SELECT * FROM products ORDER BY category, name');
    return { data: await withSellableProductStock(app.db, rows) };
  });

  app.get('/products/:id/usage', {preHandler:requirePermission('catalog.read')},async(request,reply)=>{
    const id=z.string().min(1).max(100).parse(request.params.id);
    const exists=await app.db.query('SELECT id FROM products WHERE id=$1',[id]);
    if(!exists.rowCount)return reply.code(404).send({error:'product_not_found'});
    const [products,promotions]=await Promise.all([
      app.db.query(`SELECT DISTINCT owner.id,owner.name,owner.active,grp->>'label' AS "groupLabel",opt->>'label' AS "optionLabel"
        FROM products owner CROSS JOIN LATERAL jsonb_array_elements(owner.option_groups) grp
        CROSS JOIN LATERAL jsonb_array_elements(grp->'options') opt WHERE opt->>'priceProductId'=$1 ORDER BY owner.name`,[id]),
      app.db.query(`SELECT pr.id,pr.name,pr.active FROM promotions pr WHERE
        EXISTS(SELECT 1 FROM promotion_products pp WHERE pp.promotion_id=pr.id AND pp.product_id=$1)
        OR EXISTS(SELECT 1 FROM promotion_groups g JOIN promotion_group_products gp ON gp.group_id=g.id WHERE g.promotion_id=pr.id AND gp.product_id=$1)
        ORDER BY pr.name`,[id]),
    ]);
    return {data:{products:products.rows,promotions:promotions.rows}};
  });

  app.post('/products', { bodyLimit: 2 * 1024 * 1024, preHandler: requirePermission('catalog.write') }, async (request, reply) => {
    const parsed = productSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error', details: parsed.error.flatten() });
    const p = parsed.data;
    if (new Set(p.optionGroups.map(group=>group.key)).size !== p.optionGroups.length || p.optionGroups.some(group=>new Set(group.options.map(option=>option.value)).size!==group.options.length))
      return reply.code(400).send({error:'product_options_ambiguous'});
    for(const group of p.optionGroups){
      if(group.options.some(option=>option.priceMode==='replace')&&(group.type!=='radio'||group.options.some(option=>option.priceMode==='replace'&&!option.priceProductId)))return reply.code(400).send({error:'product_options_invalid'});
      if(group.options.some(option=>(option.priceMode==='base')===Boolean(option.priceProductId)))return reply.code(400).send({error:'product_options_invalid'});
      if(group.options.some(option=>option.stockMode!=='none'&&!option.priceProductId))return reply.code(400).send({error:'product_options_invalid'});
    }
    if(p.optionGroups.filter(group=>group.options.some(option=>option.priceMode==='replace')).length>1)return reply.code(400).send({error:'product_options_ambiguous'});
    const photoInput=parseProductPhoto(p.foto);
    if(photoInput.error)return reply.code(400).send({error:photoInput.error});
    const client=await app.db.connect();
    try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[p.id]);
    const priceProductIds=[...new Set(p.optionGroups.flatMap(group=>group.options.map(option=>option.priceProductId).filter(Boolean)))];
    const lockedIds=[...new Set([p.id,...priceProductIds])].sort();
    await client.query('SELECT id FROM products WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE',[lockedIds]);
    const existingPrice = await client.query('SELECT sale_price,ifood_price FROM products WHERE id=$1',[p.id]);
    const existing = existingPrice.rows[0];
    const ifoodPrice = resolveIfoodPrice({
      newSalePrice: p.precoVenda,
      submittedIfoodPrice: p.precoIfood,
      currentSalePrice: existing?.sale_price,
      currentIfoodPrice: existing?.ifood_price,
    }, config.IFOOD_TOTAL_FEE_PERCENT);
    if(priceProductIds.length){const referenced=await client.query('SELECT id FROM products WHERE id=ANY($1::text[]) ORDER BY id',[priceProductIds]);if(referenced.rowCount!==priceProductIds.length){await client.query('ROLLBACK');return reply.code(409).send({error:'product_option_price_product_missing'});}}
    if (!p.ativo) {
      const referenced = await client.query(`SELECT 1 FROM promotions pr WHERE pr.active=true AND (
        EXISTS (SELECT 1 FROM promotion_products pp WHERE pp.promotion_id=pr.id AND pp.product_id=$1)
        OR EXISTS (SELECT 1 FROM promotion_groups g JOIN promotion_group_products gp ON gp.group_id=g.id WHERE g.promotion_id=pr.id AND g.active=true AND gp.product_id=$1)
      ) LIMIT 1`, [p.id]);
      const configured=await client.query(`SELECT 1 FROM products owner CROSS JOIN LATERAL jsonb_array_elements(owner.option_groups) grp
        CROSS JOIN LATERAL jsonb_array_elements(grp->'options') opt WHERE opt->>'priceProductId'=$1 LIMIT 1`,[p.id]);
    if (referenced.rowCount) {await client.query('ROLLBACK');return reply.code(409).send({ error: 'product_used_by_active_promotion', details: { promotions: (await app.db.query(`SELECT pr.name FROM promotions pr WHERE pr.active=true AND (EXISTS (SELECT 1 FROM promotion_products pp WHERE pp.promotion_id=pr.id AND pp.product_id=$1) OR EXISTS (SELECT 1 FROM promotion_groups g JOIN promotion_group_products gp ON gp.group_id=g.id WHERE g.promotion_id=pr.id AND g.active=true AND gp.product_id=$1)) ORDER BY pr.name`, [p.id])).rows.map(row=>row.name) } });}
    if (configured.rowCount) {await client.query('ROLLBACK');return reply.code(409).send({error:'product_used_by_product_options',details:{products:(await app.db.query(`SELECT DISTINCT owner.name FROM products owner CROSS JOIN LATERAL jsonb_array_elements(owner.option_groups) grp CROSS JOIN LATERAL jsonb_array_elements(grp->'options') opt WHERE opt->>'priceProductId'=$1 ORDER BY owner.name`,[p.id])).rows.map(row=>row.name)}});}
    }
    let photoUrl=photoInput.photoUrl;
    let photoSha256=null;
    if(photoInput.bytes){
      photoSha256=createHash('sha256').update(photoInput.bytes).digest('hex');
      photoUrl=uploadedPhotoUrl(p.id,photoSha256);
    }
    const { rows } = await client.query(`
      INSERT INTO products (id, sku, name, category, description, sale_price, purchase_cost, active,
        preparation_minutes, current_stock, minimum_stock, photo_url, ifood_price, ifood_active, option_groups,weight_grams)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      ON CONFLICT (id) DO UPDATE SET sku=EXCLUDED.sku, name=EXCLUDED.name, category=EXCLUDED.category,
        description=EXCLUDED.description, sale_price=EXCLUDED.sale_price, purchase_cost=EXCLUDED.purchase_cost,
        active=EXCLUDED.active, preparation_minutes=EXCLUDED.preparation_minutes,
        current_stock=EXCLUDED.current_stock, minimum_stock=EXCLUDED.minimum_stock,
        photo_url=EXCLUDED.photo_url, ifood_price=EXCLUDED.ifood_price, ifood_active=EXCLUDED.ifood_active,
        option_groups=EXCLUDED.option_groups,weight_grams=coalesce($16,products.weight_grams), updated_at=now()
      RETURNING *
    `, [p.id,p.sku||null,p.nome,p.categoria,p.descricao,p.precoVenda,p.custoCompra??null,p.ativo,
      p.tempoPreparo,p.estoqueAtual??null,p.estoqueMinimo??null,photoUrl,ifoodPrice,p.ativoIfood,JSON.stringify(p.optionGroups),p.peso??null]);
    if(photoInput.bytes){
      await client.query(`INSERT INTO product_photo_assets(product_id,image_bytes,sha256)
        VALUES($1,$2,$3) ON CONFLICT(product_id) DO UPDATE SET image_bytes=EXCLUDED.image_bytes,
        sha256=EXCLUDED.sha256,updated_at=now()`,[p.id,photoInput.bytes,photoSha256]);
    } else if(!photoUrl?.startsWith(uploadedPhotoUrl(p.id))) {
      await client.query('DELETE FROM product_photo_assets WHERE product_id=$1',[p.id]);
    }
    await client.query('COMMIT');
    return reply.code(201).send({ data: rows[0] });
    } catch(error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  });

  app.delete('/products/:id', { preHandler: requirePermission('catalog.write') }, async (request, reply) => {
    const id = z.string().min(1).max(100).parse(request.params.id);
    const client=await app.db.connect();
    try {
    await client.query('BEGIN');
    const product=await client.query('SELECT id FROM products WHERE id=$1 FOR UPDATE',[id]);
    if(!product.rowCount){await client.query('ROLLBACK');return reply.code(404).send({error:'product_not_found'});}
    const referenced = await client.query(`SELECT 1 FROM promotions pr WHERE pr.active=true AND (
      EXISTS (SELECT 1 FROM promotion_products pp WHERE pp.promotion_id=pr.id AND pp.product_id=$1)
      OR EXISTS (SELECT 1 FROM promotion_groups g JOIN promotion_group_products gp ON gp.group_id=g.id WHERE g.promotion_id=pr.id AND g.active=true AND gp.product_id=$1)
    ) LIMIT 1`, [id]);
    if (referenced.rowCount) {await client.query('ROLLBACK');return reply.code(409).send({ error: 'product_used_by_active_promotion', details: { promotions: (await app.db.query(`SELECT pr.name FROM promotions pr WHERE pr.active=true AND (EXISTS (SELECT 1 FROM promotion_products pp WHERE pp.promotion_id=pr.id AND pp.product_id=$1) OR EXISTS (SELECT 1 FROM promotion_groups g JOIN promotion_group_products gp ON gp.group_id=g.id WHERE g.promotion_id=pr.id AND g.active=true AND gp.product_id=$1)) ORDER BY pr.name`, [id])).rows.map(row=>row.name) } });}
    const configured=await client.query(`SELECT 1 FROM products owner CROSS JOIN LATERAL jsonb_array_elements(owner.option_groups) grp
      CROSS JOIN LATERAL jsonb_array_elements(grp->'options') opt WHERE opt->>'priceProductId'=$1 LIMIT 1`,[id]);
    if(configured.rowCount){await client.query('ROLLBACK');return reply.code(409).send({error:'product_used_by_product_options',details:{products:(await app.db.query(`SELECT DISTINCT owner.name FROM products owner CROSS JOIN LATERAL jsonb_array_elements(owner.option_groups) grp CROSS JOIN LATERAL jsonb_array_elements(grp->'options') opt WHERE opt->>'priceProductId'=$1 ORDER BY owner.name`,[id])).rows.map(row=>row.name)}});}
    const { rows } = await client.query('UPDATE products SET active=false, updated_at=now() WHERE id=$1 RETURNING *', [id]);
    await client.query('COMMIT');
    return { data: rows[0] };
    } catch(error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  });

  app.post('/nutrition/preview', { preHandler: requirePermission('catalog.read') }, async (request, reply) => {
    const parsed = selectionSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error' });
    return { data: await previewNutrition(app.db, parsed.data.lines) };
  });

  app.get('/ingredients', { preHandler: requirePermission('stock.read') }, async () => {
    const { rows } = await app.db.query(`
      SELECT *, GREATEST(minimum_stock, average_daily_use * lead_time_days) AS reorder_point
      FROM ingredients ORDER BY category, name
    `);
    return { data: rows };
  });

  app.post('/ingredients', { preHandler: requirePermission('stock.write') }, async (request, reply) => {
    const parsed = ingredientSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error', details: parsed.error.flatten() });
    const i = parsed.data;
    const { rows } = await app.db.query(`
      INSERT INTO ingredients (id, sku, name, category, unit, current_stock, minimum_stock, average_daily_use,
        lead_time_days, package_quantity, unit_cost, supplier_name, active, nutrition)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      ON CONFLICT (id) DO UPDATE SET nutrition=COALESCE(EXCLUDED.nutrition,ingredients.nutrition), sku=EXCLUDED.sku, name=EXCLUDED.name, category=EXCLUDED.category,
        unit=EXCLUDED.unit, current_stock=EXCLUDED.current_stock, minimum_stock=EXCLUDED.minimum_stock,
        average_daily_use=EXCLUDED.average_daily_use, lead_time_days=EXCLUDED.lead_time_days,
        package_quantity=EXCLUDED.package_quantity, unit_cost=EXCLUDED.unit_cost,
        supplier_name=EXCLUDED.supplier_name, active=EXCLUDED.active, updated_at=now()
      RETURNING *, GREATEST(minimum_stock, average_daily_use * lead_time_days) AS reorder_point
    `, [
      i.id, i.sku || null, i.nome, i.categoria, i.unidade, i.estoqueAtual, i.estoqueMinimo,
      i.consumoMedioDiario, i.prazoReposicaoDias, i.quantidadePacote, i.custoUnitario,
      i.fornecedor, i.ativo, i.nutrition,
    ]);
    return reply.code(201).send({ data: rows[0] });
  });

  app.delete('/ingredients/:id', { preHandler: requirePermission('stock.write') }, async (request, reply) => {
    const id = z.string().min(1).max(100).parse(request.params.id);
    const { rows } = await app.db.query(`
      UPDATE ingredients SET active=false, updated_at=now()
      WHERE id=$1
      RETURNING *, GREATEST(minimum_stock, average_daily_use * lead_time_days) AS reorder_point
    `, [id]);
    if (!rows[0]) return reply.code(404).send({ error: 'ingredient_not_found' });
    return { data: rows[0] };
  });

  app.get('/technical-sheets', { preHandler: requirePermission('catalog.read') }, async () => {
    const { rows } = await app.db.query(`
      SELECT ts.id, ts.product_id, ts.yield, ts.nutrition, ts.preparation_method, ts.updated_at,
        COALESCE(json_agg(json_build_object(
          'ingredientId', tsi.ingredient_id,
          'preparationId', tsi.preparation_id,
          'quantity', tsi.quantity,
          'unit', tsi.unit
        ) ORDER BY COALESCE(i.name,rc.code)) FILTER (WHERE tsi.ingredient_id IS NOT NULL OR tsi.preparation_id IS NOT NULL), '[]'::json) AS items
      FROM technical_sheets ts
      LEFT JOIN technical_sheet_items tsi ON tsi.sheet_id = ts.id
      LEFT JOIN ingredients i ON i.id = tsi.ingredient_id
      LEFT JOIN recipe_cards rc ON rc.id = tsi.preparation_id
      GROUP BY ts.id
      ORDER BY ts.product_id
    `);
    return { data: sheetRows(rows) };
  });

  app.put('/technical-sheets/:productId', { preHandler: requirePermission('catalog.write') }, async (request, reply) => {
    const productId = z.string().min(1).max(100).parse(request.params.productId);
    const parsed = technicalSheetSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error', details: parsed.error.flatten() });

    const uniqueComponentIds = new Set();
    for (const item of parsed.data.itens) {
      const componentId = item.ingredienteId ? `ingredient:${item.ingredienteId}` : `preparation:${item.preparacaoId}`;
      if (uniqueComponentIds.has(componentId)) {
        return reply.code(400).send({ error: 'duplicate_component' });
      }
      uniqueComponentIds.add(componentId);
    }

    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
      const product = await client.query('SELECT id FROM products WHERE id=$1', [productId]);
      if (!product.rowCount) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'product_not_found' });
      }

      const ingredientIds = [...new Set(parsed.data.itens.map(item => item.ingredienteId).filter(Boolean))];
      if (ingredientIds.length) {
        const ingredients = await client.query('SELECT id FROM ingredients WHERE id = ANY($1::text[])', [ingredientIds]);
        if (ingredients.rowCount !== ingredientIds.length) {
          await client.query('ROLLBACK');
          return reply.code(400).send({ error: 'ingredient_not_found' });
        }
      }

      const preparationIds = [...new Set(parsed.data.itens.map(item => item.preparacaoId).filter(Boolean))];
      if (preparationIds.length) {
        const preparations = await client.query("SELECT id FROM recipe_cards WHERE id=ANY($1::text[]) AND recipe_type='preparation'", [preparationIds]);
        if (preparations.rowCount !== preparationIds.length) {
          await client.query('ROLLBACK');
          return reply.code(400).send({ error: 'preparation_not_found' });
        }
      }

      const sheetId = parsed.data.id || `ts-${productId}`;
      const sheet = await client.query(`
        INSERT INTO technical_sheets (id, product_id, yield, preparation_method, updated_at, nutrition)
        VALUES ($1,$2,$3,COALESCE($4::text,''),now(),$5)
        ON CONFLICT (product_id) DO UPDATE SET yield=EXCLUDED.yield, nutrition=COALESCE(EXCLUDED.nutrition,technical_sheets.nutrition),
          preparation_method=COALESCE($4::text,technical_sheets.preparation_method), updated_at=now()
        RETURNING id
      `, [sheetId, productId, parsed.data.rendimento, parsed.data.modoPreparo, parsed.data.nutrition]);

      await client.query('DELETE FROM technical_sheet_items WHERE sheet_id=$1', [sheet.rows[0].id]);
      for (const item of parsed.data.itens) {
        await client.query(`
          INSERT INTO technical_sheet_items (sheet_id, ingredient_id, preparation_id, quantity, unit)
          VALUES ($1,$2,$3,$4,$5)
        `, [sheet.rows[0].id, item.ingredienteId || null, item.preparacaoId || null, item.quantidade, item.unidade]);
      }

      const { rows } = await client.query(`
        SELECT ts.id, ts.product_id, ts.yield, ts.nutrition, ts.preparation_method, ts.updated_at,
          COALESCE(json_agg(json_build_object(
            'ingredientId', tsi.ingredient_id,
            'preparationId', tsi.preparation_id,
            'quantity', tsi.quantity,
            'unit', tsi.unit
          ) ORDER BY COALESCE(i.name,rc.code)) FILTER (WHERE tsi.ingredient_id IS NOT NULL OR tsi.preparation_id IS NOT NULL), '[]'::json) AS items
        FROM technical_sheets ts
        LEFT JOIN technical_sheet_items tsi ON tsi.sheet_id = ts.id
        LEFT JOIN ingredients i ON i.id = tsi.ingredient_id
        LEFT JOIN recipe_cards rc ON rc.id = tsi.preparation_id
        WHERE ts.product_id=$1
        GROUP BY ts.id
      `, [productId]);
      await client.query('COMMIT');
      return { data: sheetRows(rows)[0] };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });
}
