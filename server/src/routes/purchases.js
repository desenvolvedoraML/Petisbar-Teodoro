import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';
import { convertQuantity } from '../domain/orders.js';

const purchaseItemSchema = z.object({
  ingredienteId: z.string().max(100).nullable().optional().transform(value => value || undefined),
  produtoId: z.string().max(100).nullable().optional().transform(value => value || undefined),
  nome: z.string().min(1).max(200).optional(),
  quantidade: z.number().positive(),
  unidade: z.string().min(1).max(20),
  custoUnitario: z.number().nonnegative(),
});

const purchaseSchema = z.object({
  fornecedorId: z.string().max(100).optional().nullable(),
  fornecedorNome: z.string().max(200).default(''),
  tipo: z.enum(['manual', 'automatico']).default('manual'),
  status: z.enum(['Rascunho', 'Aprovado', 'Pedido']).default('Aprovado'),
  observacoes: z.string().max(2000).default(''),
  dataCompra: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  notaFiscal: z.string().max(100).default(''),
  formaPagamento: z.string().max(200).default(''),
  itens: z.array(purchaseItemSchema).min(1),
}).superRefine((purchase, ctx) => {
  for (let index = 0; index < purchase.itens.length; index += 1) {
    const item = purchase.itens[index];
    if (!(item.produtoId || item.ingredienteId) && !item.nome) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Informe um ingrediente ou produto', path: ['itens', index] });
    }
  }
});

const purchaseUpdateSchema = z.object({
  fornecedorId: z.string().max(100).optional().nullable(),
  fornecedorNome: z.string().max(200).default(''),
  observacoes: z.string().max(2000).default(''),
  dataCompra: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  notaFiscal: z.string().max(100).default(''),
  formaPagamento: z.string().max(200).default(''),
  itens: z.array(purchaseItemSchema).min(1),
}).superRefine((purchase, ctx) => {
  for (let index = 0; index < purchase.itens.length; index += 1) {
    const item = purchase.itens[index];
    if (!(item.produtoId || item.ingredienteId) && !item.nome) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Informe um ingrediente ou produto', path: ['itens', index] });
    }
  }
});

const statusSchema = z.object({
  status: z.enum(['Rascunho', 'Aprovado', 'Pedido', 'Recebido', 'Cancelado']),
});

const relinkSchema = z.object({
  ingredienteId: z.string().min(1).max(100),
});

function number(value) {
  return Number(value || 0);
}

function receiptQuantity(item, targetUnit) {
  const quantity = Number(item.quantity);
  if (item.unit === targetUnit) return { quantity, unit: targetUnit };
  try {
    return { quantity: convertQuantity(quantity, item.unit, targetUnit), unit: targetUnit };
  } catch (error) {
    if (error.code !== 'incompatible_units' || item.unit !== 'un' || !['kg', 'L'].includes(targetUnit)) throw error;
    const itemName = String(item.name || '');
    const ocrGrams = itemName.match(/\bPIM REI CHINEZ\s+(\d{1,2})6\b/i);
    const match = itemName.match(/(?:^|[^\d])([0-9]+(?:[.,][0-9]+)?)\s*(kg|k|g|l|lt|ml)\b/i)
      || (ocrGrams && ['', ocrGrams[1], 'g']);
    if (!match) {
      error.message = `Unidade incompatível no item ${item.name}: ${item.unit} → ${targetUnit}`;
      throw error;
    }
    const measure = Number(match[1].replace(',', '.'));
    const sourceUnit = match[2].toLowerCase();
    const normalizedUnit = ['kg', 'k'].includes(sourceUnit) ? 'kg'
      : ['l', 'lt'].includes(sourceUnit) ? 'L'
        : sourceUnit;
    return { quantity: convertQuantity(quantity * measure, normalizedUnit, targetUnit), unit: targetUnit };
  }
}

function dateOnly(value) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
}

function mapPurchase(row) {
  return {
    id: row.id,
    numeroPedidoCompra: Number(row.purchase_number),
    fornecedorId: row.supplier_id || '',
    fornecedorNome: row.supplier_name,
    status: row.status,
    tipo: row.purchase_type || 'manual',
    itens: (row.items || []).map(item => ({
      id: item.id,
      ingredienteId: item.ingredientId,
      produtoId: item.productId,
      nome: item.name,
      quantidade: Number(item.quantity),
      unidade: item.unit,
      custoUnitario: Number(item.unitCost),
      subtotal: Number(item.subtotal),
    })),
    total: number(row.total),
    observacoes: row.notes,
    dataCompra: dateOnly(row.purchased_at),
    dataRecebimento: dateOnly(row.received_at),
    notaFiscal: row.invoice_number,
    formaPagamento: row.payment_method,
    criadoEm: row.created_at,
  };
}

async function fetchPurchase(client, id) {
  const { rows } = await client.query(`
    SELECT p.*,
      COALESCE(json_agg(json_build_object(
        'id', pi.id,
        'ingredientId', pi.ingredient_id,
        'productId', pi.product_id,
        'name', pi.name,
        'quantity', pi.quantity,
        'unit', pi.unit,
        'unitCost', pi.unit_cost,
        'subtotal', pi.subtotal
      ) ORDER BY pi.name) FILTER (WHERE pi.id IS NOT NULL), '[]'::json) AS items
    FROM purchases p
    LEFT JOIN purchase_items pi ON pi.purchase_id = p.id
    WHERE p.id=$1
    GROUP BY p.id
  `, [id]);
  return rows[0] ? mapPurchase(rows[0]) : null;
}

async function resolvePurchaseItemIngredient(client, item, supplierName) {
  if (item.produtoId || item.ingredienteId || !item.nome?.trim()) return { item, created: false };
  const name = item.nome.trim();
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended(lower(btrim($1)),0))', [name]);
  const existing = await client.query(
    'SELECT id,unit FROM ingredients WHERE active=true AND lower(btrim(name))=lower(btrim($1)) ORDER BY id LIMIT 2',
    [name],
  );
  if (existing.rowCount === 1) {
    return { item: { ...item, ingredienteId: existing.rows[0].id, produtoId: undefined, unidade: item.unidade || existing.rows[0].unit }, created: false };
  }
  if (existing.rowCount > 1) return { item, created: false };
  const id = `i-purchase-${randomUUID()}`;
  await client.query(`
    INSERT INTO ingredients (id, sku, name, category, unit, current_stock, minimum_stock, average_daily_use,
      lead_time_days, package_quantity, unit_cost, supplier_name, active)
    VALUES ($1,NULL,$2,'A classificar',$3,0,0,0,0,1,$4,$5,true)
  `, [id, name, item.unidade || 'un', item.custoUnitario || 0, supplierName || '']);
  return { item: { ...item, ingredienteId: id, produtoId: undefined, nome: name }, created: true };
}

async function insertPurchaseItems(client, purchaseId, items, supplierName = '') {
  let autoCreatedCount = 0;
  for (const originalItem of items) {
    const resolved = await resolvePurchaseItemIngredient(client, originalItem, supplierName);
    const item = resolved.item;
    if (resolved.created) autoCreatedCount += 1;
    const source = item.produtoId ? 'products' : item.ingredienteId ? 'ingredients' : null;
    const sourceId = item.produtoId || item.ingredienteId;
    const sourceRow = source
      ? await client.query(`SELECT name, ${source === 'products' ? "'un'" : 'unit'} AS unit FROM ${source} WHERE id=$1`, [sourceId])
      : { rowCount: 0, rows: [] };
    if (source && !sourceRow.rowCount) throw new Error(`Item não encontrado: ${sourceId}`);
    const name = item.nome || sourceRow.rows[0].name;
    const subtotal = item.quantidade * item.custoUnitario;
    await client.query(`
      INSERT INTO purchase_items (purchase_id, ingredient_id, product_id, name, quantity, unit, unit_cost, subtotal)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    `, [purchaseId, item.ingredienteId || null, item.produtoId || null, name, item.quantidade, item.unidade || sourceRow.rows[0]?.unit || 'un', item.custoUnitario, subtotal]);
  }
  return { autoCreatedCount };
}

async function applyReceipt(client, purchase, userId) {
  if (purchase.status === 'Recebido' && purchase.dataRecebimento) return;
  const receivedAt = new Date().toISOString().slice(0, 10);
  const items = await client.query('SELECT * FROM purchase_items WHERE purchase_id=$1', [purchase.id]);

  for (const item of items.rows) {
    if (!item.ingredient_id && !item.product_id) {
      const resolved = await resolvePurchaseItemIngredient(client, {
        nome: item.name,
        quantidade: Number(item.quantity),
        unidade: item.unit,
        custoUnitario: Number(item.unit_cost),
      }, purchase.fornecedorNome);
      if (resolved.item.ingredienteId) {
        item.ingredient_id = resolved.item.ingredienteId;
        item.unit = resolved.item.unidade || item.unit;
        await client.query('UPDATE purchase_items SET ingredient_id=$2, unit=$3 WHERE id=$1', [item.id, item.ingredient_id, item.unit]);
      }
    }
    let receivedQuantity=Number(item.quantity),receivedUnit=item.unit;
    if (item.ingredient_id) {
      const ingredient = await client.query('SELECT * FROM ingredients WHERE id=$1 FOR UPDATE', [item.ingredient_id]);
      if (!ingredient.rowCount) throw Object.assign(new Error('ingredient_not_found'),{code:'ingredient_not_found',statusCode:409});
      const normalized = receiptQuantity(item, ingredient.rows[0].unit);
      receivedUnit=normalized.unit;receivedQuantity=normalized.quantity;
      const nextStock = number(ingredient.rows[0].current_stock) + receivedQuantity;
      const priorHistory = await client.query('SELECT 1 FROM cost_history WHERE ingredient_id=$1 LIMIT 1', [item.ingredient_id]);
      await client.query(`
        INSERT INTO cost_history (id, ingredient_id, purchase_id, purchase_item_id, unit_cost, quantity, unit, is_initial_base)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (purchase_item_id) DO NOTHING
      `, [`cost-${purchase.id}-${item.id}`, item.ingredient_id, purchase.id, item.id, Number(item.subtotal) / receivedQuantity, receivedQuantity, receivedUnit, priorHistory.rowCount === 0]);
      await client.query('UPDATE ingredients SET current_stock=$2, unit_cost=$3, updated_at=now() WHERE id=$1', [item.ingredient_id, nextStock, Number(item.subtotal)/receivedQuantity]);
    } else if (item.product_id) {
      const product = await client.query('SELECT * FROM products WHERE id=$1 FOR UPDATE', [item.product_id]);
      if (!product.rowCount) continue;
      const nextStock = number(product.rows[0].current_stock) + number(item.quantity);
      const priorHistory = await client.query('SELECT 1 FROM cost_history WHERE product_id=$1 LIMIT 1', [item.product_id]);
      await client.query(`
        INSERT INTO cost_history (id, product_id, purchase_id, purchase_item_id, unit_cost, quantity, unit, is_initial_base)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (purchase_item_id) DO NOTHING
      `, [`cost-${purchase.id}-${item.id}`, item.product_id, purchase.id, item.id, item.unit_cost, Number(item.quantity), item.unit, priorHistory.rowCount === 0]);
      await client.query('UPDATE products SET current_stock=$2, purchase_cost=$3, updated_at=now() WHERE id=$1', [item.product_id, nextStock, item.unit_cost]);
    } else continue;
    await client.query(`
      INSERT INTO stock_movements (id, ingredient_id, product_id, movement_type, quantity, unit, reason, reference, movement_date, created_by)
      VALUES ($1,$2,$3,'entrada',$4,$5,'compra',$6,$7,$8)
      ON CONFLICT (id) DO NOTHING
    `, [`mov-purchase-${purchase.id}-${item.id}`, item.ingredient_id || null, item.product_id || null, receivedQuantity, receivedUnit, purchase.id, receivedAt, userId]);
  }

  await client.query(`
    INSERT INTO financial_entries (id, entry_date, description, category, entry_type, amount, reference_type, reference_id, effect_key, created_by)
    VALUES ($1,$2,$3,'Fornecedores','Saída',$4,'purchase',$5,$6,$7)
    ON CONFLICT (effect_key) WHERE effect_key IS NOT NULL DO NOTHING
  `, [
    `fin-purchase-${purchase.id}`,
    receivedAt,
    `Compra #${purchase.numeroPedidoCompra} · ${purchase.fornecedorNome}`,
    -Math.abs(purchase.total),
    purchase.id,
    `purchase:${purchase.id}:expense`,
    userId,
  ]);

  await client.query('UPDATE purchases SET status=$2, received_at=$3 WHERE id=$1', [purchase.id, 'Recebido', receivedAt]);
}

export default async function purchasesRoutes(app) {
  app.post('/purchases/ocr', { preHandler: requirePermission('purchases.manage') }, async (request, reply) => {
    const apiKey = process.env.GOOGLE_VISION_API_KEY || (() => { try { return readFileSync('/etc/petisbar/google-vision-api-key', 'utf8').trim(); } catch { return ''; } })();
    if (!apiKey) return reply.code(503).send({ error: 'ocr_not_configured' });
    const body = request.body || {};
    if (typeof body.imageBase64 !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(body.imageBase64)) {
      return reply.code(400).send({ error: 'invalid_image' });
    }
    if (body.imageBase64.length > 8 * 1024 * 1024) return reply.code(413).send({ error: 'image_too_large' });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    let response;
    try {
      response = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requests: [{ image: { content: body.imageBase64 }, features: [{ type: 'DOCUMENT_TEXT_DETECTION' }] }] }),
        signal: controller.signal,
      });
    } catch (error) {
      request.log.error({ err: error }, 'Cloud Vision request failed');
      return reply.code(502).send({ error: error?.name === 'AbortError' ? 'ocr_provider_timeout' : 'ocr_provider_unavailable' });
    } finally {
      clearTimeout(timeout);
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      request.log.error({ status: response.status, providerError: payload?.error?.status, providerMessage: payload?.error?.message }, 'Cloud Vision returned an error');
      return reply.code(502).send({ error: 'ocr_provider_error' });
    }
    const result = payload.responses?.[0] || {};
    if (result.error) {
      request.log.error({ providerError: result.error }, 'Cloud Vision response contained an error');
      return reply.code(502).send({ error: 'ocr_provider_error' });
    }
    return { data: { text: result.fullTextAnnotation?.text || result.textAnnotations?.[0]?.description || '' } };
  });
  app.get('/purchases', { preHandler: requirePermission('purchases.manage') }, async () => {
    const { rows } = await app.db.query(`
      SELECT p.*,
        COALESCE(json_agg(json_build_object(
          'id', pi.id,
          'ingredientId', pi.ingredient_id,
          'productId', pi.product_id,
          'name', pi.name,
          'quantity', pi.quantity,
          'unit', pi.unit,
          'unitCost', pi.unit_cost,
          'subtotal', pi.subtotal
        ) ORDER BY pi.name) FILTER (WHERE pi.id IS NOT NULL), '[]'::json) AS items
      FROM purchases p
      LEFT JOIN purchase_items pi ON pi.purchase_id = p.id
      GROUP BY p.id
      ORDER BY p.created_at DESC
    `);
    return { data: rows.map(mapPurchase) };
  });

  app.post('/purchases', { preHandler: requirePermission('purchases.manage') }, async (request, reply) => {
    const parsed = purchaseSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error', details: parsed.error.flatten() });
    const data = parsed.data;
    const total = data.itens.reduce((sum, item) => sum + item.quantidade * item.custoUnitario, 0);
    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
      const numberResult = await client.query('SELECT COALESCE(max(purchase_number), 0) + 1 AS next FROM purchases');
      const id = `cmp-${randomUUID()}`;
      await client.query(`
        INSERT INTO purchases (id, purchase_number, supplier_id, supplier_name, status, total, notes, purchased_at,
          invoice_number, payment_method, created_by, purchase_type)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      `, [
        id,
        Number(numberResult.rows[0].next),
        data.fornecedorId || null,
        data.fornecedorNome,
        data.status,
        total,
        data.observacoes,
        data.dataCompra || new Date().toISOString().slice(0, 10),
        data.notaFiscal,
        data.formaPagamento,
        request.user.id,
        data.tipo,
      ]);
      const catalog = await insertPurchaseItems(client, id, data.itens, data.fornecedorNome);
      const purchase = await fetchPurchase(client, id);
      await client.query('COMMIT');
      return reply.code(201).send({ data: purchase, meta: { autoCreatedIngredientCount: catalog.autoCreatedCount } });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });

  app.patch('/purchases/:id', { preHandler: requirePermission('purchases.manage') }, async (request, reply) => {
    const id = z.string().min(1).max(100).safeParse(request.params.id);
    const parsed = purchaseUpdateSchema.safeParse(request.body);
    if (!id.success || !parsed.success) return reply.code(400).send({ error: 'validation_error', details: parsed.success ? undefined : parsed.error.flatten() });
    const data = parsed.data;
    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query('SELECT id,status FROM purchases WHERE id=$1 FOR UPDATE', [id.data]);
      if (!current.rowCount) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'purchase_not_found' });
      }
      if (!['Rascunho', 'Aprovado', 'Pedido'].includes(current.rows[0].status)) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: 'purchase_not_editable' });
      }
      const total = data.itens.reduce((sum, item) => sum + item.quantidade * item.custoUnitario, 0);
      await client.query(`
        UPDATE purchases
        SET supplier_id=$2, supplier_name=$3, total=$4, notes=$5, purchased_at=$6,
            invoice_number=$7, payment_method=$8
        WHERE id=$1
      `, [id.data, data.fornecedorId || null, data.fornecedorNome, total, data.observacoes,
        data.dataCompra || null, data.notaFiscal, data.formaPagamento]);
      await client.query('DELETE FROM purchase_items WHERE purchase_id=$1', [id.data]);
      const catalog = await insertPurchaseItems(client, id.data, data.itens, data.fornecedorNome);
      await client.query(`
        INSERT INTO audit_logs (user_id,action,entity_type,entity_id,metadata,ip)
        VALUES ($1,'purchase.update','purchase',$2,$3,$4)
      `, [request.user.id, id.data, { itemCount: data.itens.length, linkedItemCount: data.itens.filter(item => item.ingredienteId || item.produtoId).length, autoCreatedIngredientCount: catalog.autoCreatedCount }, request.ip]);
      const purchase = await fetchPurchase(client, id.data);
      await client.query('COMMIT');
      return { data: purchase, meta: { autoCreatedIngredientCount: catalog.autoCreatedCount } };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });

  app.patch('/purchases/:id/status', { preHandler: requirePermission('purchases.manage') }, async (request, reply) => {
    const id = z.string().min(1).max(100).parse(request.params.id);
    const parsed = statusSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error', details: parsed.error.flatten() });

    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM purchases WHERE id=$1 FOR UPDATE',[id]);
      const current = await fetchPurchase(client, id);
      if (!current) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'purchase_not_found' });
      }
      if (current.status === 'Recebido' && parsed.data.status !== 'Recebido') {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: 'received_purchase_locked' });
      }
      if(current.status==='Cancelado'&&parsed.data.status!=='Cancelado'){await client.query('ROLLBACK');return reply.code(409).send({error:'cancelled_purchase_locked'});}
      if (parsed.data.status === 'Recebido') await applyReceipt(client, current, request.user.id);
      else await client.query('UPDATE purchases SET status=$2 WHERE id=$1', [id, parsed.data.status]);
      const updated = await fetchPurchase(client, id);
      await client.query('COMMIT');
      return { data: updated };
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === 'incompatible_units') {
        return reply.code(409).send({ error: error.code, message: error.message });
      }
      throw error;
    } finally {
      client.release();
    }
  });

  // Corrige um vínculo depois do recebimento sem apagar o histórico:
  // reverte o movimento original e cria movimentos compensatórios auditáveis.
  app.patch('/purchases/:id/items/:itemId/link', { preHandler: requirePermission('purchases.manage') }, async (request, reply) => {
    const purchaseId = z.string().min(1).max(100).safeParse(request.params.id);
    const itemId = z.string().min(1).max(100).safeParse(request.params.itemId);
    const parsed = relinkSchema.safeParse(request.body);
    if (!purchaseId.success || !itemId.success || !parsed.success) {
      return reply.code(400).send({ error: 'validation_error' });
    }

    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
      const purchase = await client.query('SELECT * FROM purchases WHERE id=$1 FOR UPDATE', [purchaseId.data]);
      if (!purchase.rowCount) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'purchase_not_found' });
      }
      if (purchase.rows[0].status !== 'Recebido') {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: 'purchase_must_be_received' });
      }

      const itemResult = await client.query('SELECT * FROM purchase_items WHERE id=$1 AND purchase_id=$2 FOR UPDATE', [itemId.data, purchaseId.data]);
      if (!itemResult.rowCount) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'purchase_item_not_found' });
      }
      const item = itemResult.rows[0];
      if (!item.ingredient_id) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: 'purchase_item_is_not_ingredient' });
      }
      const oldIngredientId = item.ingredient_id;
      const newIngredientId = parsed.data.ingredienteId;
      if (oldIngredientId === newIngredientId) {
        const current = await fetchPurchase(client, purchaseId.data);
        await client.query('COMMIT');
        return { data: current, meta: { changed: false } };
      }

      const lockedIngredients = await client.query(
        'SELECT * FROM ingredients WHERE id = ANY($1::text[]) AND active=true FOR UPDATE',
        [[oldIngredientId, newIngredientId]],
      );
      if (lockedIngredients.rowCount !== 2) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'ingredient_not_found' });
      }
      const oldIngredient = lockedIngredients.rows.find(row => row.id === oldIngredientId);
      const newIngredient = lockedIngredients.rows.find(row => row.id === newIngredientId);

      // A relink may already have happened. In that case the latest
      // compensating entry is the movement that must be reversed, not the
      // immutable original purchase entry.
      const relinkMovement = await client.query(
        "SELECT * FROM stock_movements WHERE id=$1 AND ingredient_id=$2 AND movement_type='entrada' FOR UPDATE",
        [`mov-relink-${purchaseId.data}-${item.id}-${oldIngredientId}`, oldIngredientId],
      );
      const originalMovement = relinkMovement.rowCount ? relinkMovement : await client.query(
        "SELECT * FROM stock_movements WHERE id=$1 AND ingredient_id=$2 AND movement_type='entrada' FOR UPDATE",
        [`mov-purchase-${purchaseId.data}-${item.id}`, oldIngredientId],
      );
      if (!originalMovement.rowCount) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: 'purchase_receipt_movement_not_found' });
      }
      const movement = originalMovement.rows[0];
      const reserved = await client.query(
        "SELECT COALESCE(sum(quantity),0) AS quantity FROM order_stock_reservations WHERE ingredient_id=$1 AND status='reserved'",
        [oldIngredientId],
      );
      const availableOld = Number(oldIngredient.current_stock) - Number(reserved.rows[0].quantity);
      if (Number(movement.quantity) > availableOld) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: 'old_stock_already_consumed' });
      }

      const normalized = receiptQuantity(item, newIngredient.unit);
      const newUnitCost = Number(item.subtotal) / normalized.quantity;
      const today = new Date().toISOString().slice(0, 10);
      const reversalId = `mov-relink-reversal-${purchaseId.data}-${item.id}`;
      const replacementId = `mov-relink-${purchaseId.data}-${item.id}-${newIngredientId}`;
      await client.query(
        `INSERT INTO stock_movements (id, ingredient_id, movement_type, quantity, unit, reason, reference, movement_date, created_by)
         VALUES ($1,$2,'saída',$3,$4,'correção de vínculo',$5,$6,$7)
         ON CONFLICT (id) DO NOTHING`,
        [reversalId, oldIngredientId, Number(movement.quantity), movement.unit, purchaseId.data, today, request.user.id],
      );
      await client.query('UPDATE ingredients SET current_stock=$2, updated_at=now() WHERE id=$1', [oldIngredientId, Number(oldIngredient.current_stock) - Number(movement.quantity)]);
      await client.query('UPDATE ingredients SET current_stock=$2, unit_cost=$3, updated_at=now() WHERE id=$1', [newIngredientId, Number(newIngredient.current_stock) + normalized.quantity, newUnitCost]);
      await client.query(
        `INSERT INTO stock_movements (id, ingredient_id, movement_type, quantity, unit, reason, reference, movement_date, created_by)
         VALUES ($1,$2,'entrada',$3,$4,'correção de vínculo',$5,$6,$7)
         ON CONFLICT (id) DO NOTHING`,
        [replacementId, newIngredientId, normalized.quantity, normalized.unit, purchaseId.data, today, request.user.id],
      );
      await client.query('UPDATE purchase_items SET ingredient_id=$2 WHERE id=$1', [item.id, newIngredientId]);
      await client.query(
        'UPDATE cost_history SET ingredient_id=$2, quantity=$3, unit=$4, unit_cost=$5 WHERE purchase_item_id=$1',
        [item.id, newIngredientId, normalized.quantity, normalized.unit, newUnitCost],
      );
      await client.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, metadata, ip)
         VALUES ($1,'purchase.item_relink','purchase_item',$2,$3,$4)`,
        [request.user.id, item.id, { purchaseId: purchaseId.data, oldIngredientId, newIngredientId, originalMovementId: movement.id, reversalId, replacementId }, request.ip],
      );
      const updated = await fetchPurchase(client, purchaseId.data);
      await client.query('COMMIT');
      return { data: updated, meta: { changed: true, oldIngredientId, newIngredientId, quantity: normalized.quantity, unit: normalized.unit } };
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === 'incompatible_units') return reply.code(409).send({ error: error.code, message: error.message });
      throw error;
    } finally {
      client.release();
    }
  });
}
