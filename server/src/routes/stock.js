import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';
import { convertQuantity } from '../domain/orders.js';

const movementSchema = z.object({
  requestKey: z.uuid().optional(),
  tipo: z.enum(['entrada', 'saída', 'saida', 'ajuste', 'perda']),
  ingredienteId: z.string().min(1).max(100),
  quantidade: z.number().positive(),
  unidade: z.string().min(1).max(20).optional(),
  motivo: z.string().max(500).default(''),
  referencia: z.string().max(200).default(''),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

function mapMovement(row) {
  return {
    id: row.id,
    tipo: row.movement_type,
    ingredienteId: row.ingredient_id,
    ingredienteNome: row.ingredient_name || '',
    quantidade: Number(row.quantity),
    unidade: row.unit,
    motivo: row.reason,
    referencia: row.reference,
    data: row.movement_date,
    usuario: row.user_name || 'sistema',
    criadoEm: row.created_at,
  };
}

async function fetchMovement(client, id) {
  const { rows } = await client.query(`
    SELECT sm.*, i.name AS ingredient_name, u.name AS user_name
    FROM stock_movements sm
    LEFT JOIN ingredients i ON i.id = sm.ingredient_id
    LEFT JOIN users u ON u.id = sm.created_by
    WHERE sm.id=$1
  `, [id]);
  return rows[0] ? mapMovement(rows[0]) : null;
}

export default async function stockRoutes(app) {
  app.get('/stock/movements', { preHandler: requirePermission('stock.read') }, async () => {
    const { rows } = await app.db.query(`
      SELECT sm.*, i.name AS ingredient_name, u.name AS user_name
      FROM stock_movements sm
      LEFT JOIN ingredients i ON i.id = sm.ingredient_id
      LEFT JOIN users u ON u.id = sm.created_by
      ORDER BY sm.movement_date DESC, sm.created_at DESC
      LIMIT 500
    `);
    return { data: rows.map(mapMovement) };
  });

  app.post('/stock/movements', { preHandler: requirePermission('stock.write') }, async (request, reply) => {
    const parsed = movementSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error', details: parsed.error.flatten() });
    const data = parsed.data;
    const tipo = data.tipo === 'saida' ? 'saída' : data.tipo;
    const { requestKey, ...movementInput } = data;
    const actor = request.user.id;
    const requestHash = requestKey
      ? createHash('sha256').update(JSON.stringify({ ...movementInput, tipo })).digest('hex')
      : null;

    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
      if (requestKey) {
        const claim = await client.query(`
          INSERT INTO stock_movement_requests(user_id, request_key, request_hash)
          VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING request_key
        `, [actor, requestKey, requestHash]);
        if (!claim.rowCount) {
          const { rows: [previous] } = await client.query(`
            SELECT request_hash,movement_id FROM stock_movement_requests
            WHERE user_id=$1 AND request_key=$2
          `, [actor, requestKey]);
          const existing = previous?.request_hash === requestHash && previous.movement_id
            ? await fetchMovement(client, previous.movement_id)
            : null;
          await client.query('COMMIT');
          if (!existing) return reply.code(409).send({ error: 'stock_request_conflict' });
          return reply.code(200).send({ data: existing });
        }
      }
      const ingredient = await client.query('SELECT * FROM ingredients WHERE id=$1 AND active=true FOR UPDATE', [data.ingredienteId]);
      if (!ingredient.rowCount) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'ingredient_not_found' });
      }

      const currentStock = Number(ingredient.rows[0].current_stock);
      const quantity=convertQuantity(data.quantidade,data.unidade||ingredient.rows[0].unit,ingredient.rows[0].unit);
      const reserved=await client.query("SELECT coalesce(sum(quantity),0) quantity FROM order_stock_reservations WHERE ingredient_id=$1 AND status='reserved'",[data.ingredienteId]);
      if(['saída','perda'].includes(tipo)&&quantity>currentStock-Number(reserved.rows[0].quantity)){
        await client.query('ROLLBACK');return reply.code(409).send({error:'insufficient_stock'});
      }
      const nextStock = ['saída', 'perda'].includes(tipo)
        ? currentStock - quantity
        : currentStock + quantity;

      await client.query('UPDATE ingredients SET current_stock=$2, updated_at=now() WHERE id=$1', [data.ingredienteId, nextStock]);
      const id = `mov-${randomUUID()}`;
      await client.query(`
        INSERT INTO stock_movements (id, ingredient_id, movement_type, quantity, unit, reason, reference, movement_date, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      `, [
        id,
        data.ingredienteId,
        tipo,
        quantity,
        ingredient.rows[0].unit,
        data.motivo || tipo,
        data.referencia || '',
        data.data,
        actor,
      ]);
      if (requestKey) {
        await client.query('UPDATE stock_movement_requests SET movement_id=$3 WHERE user_id=$1 AND request_key=$2',
          [actor, requestKey, id]);
      }
      const movement = await fetchMovement(client, id);
      await client.query('COMMIT');
      return reply.code(201).send({ data: movement });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });
}
