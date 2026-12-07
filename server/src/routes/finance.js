import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';

const entrySchema = z.object({
  date: z.iso.date(),
  description: z.string().min(1).max(500),
  category: z.string().min(1).max(100),
  type: z.enum(['Entrada', 'Saída', 'Saida']),
  value: z.number().positive(),
});

const indirectCostSchema = z.object({
  name: z.string().trim().min(1).max(160),
  costType: z.enum(['recurring', 'usage_based', 'credit_balance', 'credit_purchase']),
  amount: z.number().min(0).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  cadence: z.enum(['monthly', 'variable', 'once']).nullable(),
  status: z.enum(['verified', 'reported', 'needs_confirmation', 'reconcile', 'not_configured']),
  startsOn: z.iso.date().nullable(),
  expiresOn: z.iso.date().nullable(),
  verifiedOn: z.iso.date().nullable(),
  note: z.string().max(2000),
  isActive: z.boolean(),
}).superRefine((cost, context) => {
  if (cost.status === 'not_configured' && cost.amount !== null) {
    context.addIssue({ code: 'custom', path: ['amount'], message: 'Custos não configurados não podem ter valor.' });
  }
  if (cost.expiresOn && cost.startsOn && cost.expiresOn < cost.startsOn) {
    context.addIssue({ code: 'custom', path: ['expiresOn'], message: 'O vencimento deve ser posterior à data inicial.' });
  }
});

function mapEntry(row) {
  const amount = Number(row.amount);
  return {
    id: row.id,
    date: row.entry_date,
    description: row.description,
    category: row.category,
    type: row.entry_type,
    value: amount,
    referenceType: row.reference_type,
    referenceId: row.reference_id,
    effectKey: row.effect_key || null,
    createdAt: row.created_at,
  };
}

function mapIndirectCost(row) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    costType: row.cost_type,
    amount: row.amount === null ? null : Number(row.amount),
    currency: row.currency?.trim() || null,
    cadence: row.cadence,
    status: row.status,
    startsOn: row.starts_on,
    expiresOn: row.expires_on,
    verifiedOn: row.verified_on,
    note: row.note,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export default async function financeRoutes(app) {
  app.get('/finance/indirect-costs', { preHandler: requirePermission('finance.read') }, async () => {
    const { rows } = await app.db.query(`
      SELECT *
      FROM indirect_costs
      ORDER BY is_active DESC, cost_type, name
    `);
    return { data: rows.map(mapIndirectCost) };
  });

  app.post('/finance/indirect-costs', { preHandler: requirePermission('finance.write') }, async (request, reply) => {
    const parsed = indirectCostSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error', details: parsed.error.flatten() });
    const cost = parsed.data;
    const { rows } = await app.db.query(`
      INSERT INTO indirect_costs
        (code, name, cost_type, amount, currency, cadence, status, starts_on, expires_on, verified_on, note, is_active, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      RETURNING *
    `, [
      `cost-${randomUUID()}`, cost.name, cost.costType, cost.amount, cost.currency, cost.cadence,
      cost.status, cost.startsOn, cost.expiresOn, cost.verifiedOn, cost.note, cost.isActive, request.user.id,
    ]);
    return reply.code(201).send({ data: mapIndirectCost(rows[0]) });
  });

  app.put('/finance/indirect-costs/:id', { preHandler: requirePermission('finance.write') }, async (request, reply) => {
    const id = z.uuid().parse(request.params.id);
    const parsed = indirectCostSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error', details: parsed.error.flatten() });
    const cost = parsed.data;
    const { rows } = await app.db.query(`
      UPDATE indirect_costs
      SET name=$2, cost_type=$3, amount=$4, currency=$5, cadence=$6, status=$7,
          starts_on=$8, expires_on=$9, verified_on=$10, note=$11, is_active=$12, updated_at=now()
      WHERE id=$1
      RETURNING *
    `, [
      id, cost.name, cost.costType, cost.amount, cost.currency, cost.cadence,
      cost.status, cost.startsOn, cost.expiresOn, cost.verifiedOn, cost.note, cost.isActive,
    ]);
    if (!rows.length) return reply.code(404).send({ error: 'indirect_cost_not_found' });
    return { data: mapIndirectCost(rows[0]) };
  });

  app.get('/finance/entries', { preHandler: requirePermission('finance.read') }, async () => {
    const { rows } = await app.db.query(`
      SELECT *
      FROM financial_entries
      ORDER BY entry_date DESC, created_at DESC
    `);
    return { data: rows.map(mapEntry) };
  });

  app.post('/finance/entries', { preHandler: requirePermission('finance.write') }, async (request, reply) => {
    const parsed = entrySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error', details: parsed.error.flatten() });
    const data = parsed.data;
    const type = data.type === 'Saida' ? 'Saída' : data.type;
    const amount = type === 'Entrada' ? data.value : -data.value;
    const { rows } = await app.db.query(`
      INSERT INTO financial_entries (id, entry_date, description, category, entry_type, amount, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
      RETURNING *
    `, [`fin-${randomUUID()}`, data.date, data.description, data.category, type, amount, request.user.id]);
    return reply.code(201).send({ data: mapEntry(rows[0]) });
  });

  app.delete('/finance/entries/:id', { preHandler: requirePermission('finance.write') }, async (request, reply) => {
    const id = z.string().min(1).max(100).parse(request.params.id);
    const existing = await app.db.query('SELECT effect_key FROM financial_entries WHERE id=$1', [id]);
    if (!existing.rowCount) return reply.code(404).send({ error: 'entry_not_found' });
    if (existing.rows[0].effect_key) return reply.code(409).send({ error: 'system_entry_locked' });
    await app.db.query('DELETE FROM financial_entries WHERE id=$1', [id]);
    return reply.code(204).send();
  });
}
