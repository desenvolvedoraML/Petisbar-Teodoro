import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';
import { allocateDeliveryRoutes, canTransitionDeliveryRoute, normalizeArea, orderNumberFromBarcode } from '../domain/delivery-routing.js';
import { transitionOrderStatus } from '../services/order-effects.js';

const fail = (code, statusCode = 409, details) => Object.assign(new Error(code), { code, statusCode, details });
const scanSchema = z.object({ barcode: z.string().trim().min(1).max(80), driverId: z.string().uuid().optional() });
const routeStatusSchema = z.object({ status: z.enum(['confirmada', 'em_rota', 'cancelada']) });
const routeIdSchema = z.string().uuid();
const lockRouting = client => client.query('SELECT pg_advisory_xact_lock(71652203)');

async function readRoutes(db) {
  const [routes, pending, drivers] = await Promise.all([
    db.query(`
      SELECT dr.id,dr.route_number,dr.status,dr.area_keys,dr.area_keys AS areas,dr.algorithm,dr.created_at,dr.updated_at,
        dd.id AS driver_id,dd.name AS driver_name,dd.phone AS driver_phone,dd.vehicle AS driver_vehicle,
        COALESCE(jsonb_agg(jsonb_build_object(
          'id',drs.id,'orderId',drs.order_id,'orderNumber',o.order_number,'clientName',o.client_name,
          'phone',o.customer_phone,'address',o.delivery_address,'areaKey',drs.area_key,'areaLabel',drs.area_label,
          'sequence',drs.sequence_no,
          'status',CASE WHEN o.status IN ('Entregue','Concluído') THEN 'entregue' WHEN o.status='Cancelado' THEN 'cancelado' ELSE drs.status END,
          'orderStatusAt',o.updated_at,'scannedAt',drs.scanned_at
        ) ORDER BY drs.sequence_no) FILTER (WHERE drs.id IS NOT NULL),'[]'::jsonb) AS stops
      FROM delivery_routes dr
      LEFT JOIN delivery_drivers dd ON dd.id=dr.driver_id
      LEFT JOIN delivery_route_stops drs ON drs.route_id=dr.id
      LEFT JOIN orders o ON o.id=drs.order_id
      WHERE dr.status NOT IN ('substituida','cancelada')
      GROUP BY dr.id,dd.id
      ORDER BY dr.status,dr.route_number
    `),
    db.query(`
      SELECT drs.id,drs.order_id AS "orderId",o.order_number AS "orderNumber",o.client_name AS "clientName",
        o.customer_phone AS phone,o.delivery_address AS address,drs.area_key AS "areaKey",drs.area_label AS "areaLabel",
        drs.scanned_at AS "scannedAt"
      FROM delivery_route_stops drs JOIN orders o ON o.id=drs.order_id
      WHERE drs.route_id IS NULL AND drs.status='escaneado' AND o.status='Pronto'
      ORDER BY drs.scanned_at,drs.id
    `),
    db.query('SELECT id,name FROM delivery_drivers WHERE active=true AND available=true ORDER BY name,id'),
  ]);
  return {
    routes: routes.rows.map(row => ({
      id: row.id, routeNumber: Number(row.route_number), status: row.status, areaKeys: row.area_keys || [],
      algorithm: row.algorithm, createdAt: row.created_at, updatedAt: row.updated_at,
      driver: row.driver_id ? { id: row.driver_id, name: row.driver_name, phone: row.driver_phone, vehicle: row.driver_vehicle } : null,
      stops: row.stops || [],
    })),
    pending: pending.rows,
    drivers: drivers.rows,
  };
}

async function rebuildDraftRoutes(client, userId) {
  // All routing mutations hold lockRouting before locking rows.
  const drafts = await client.query("SELECT id FROM delivery_routes WHERE status='rascunho' AND algorithm<>'manual' FOR UPDATE");
  if (drafts.rowCount) {
    const ids = drafts.rows.map(row => row.id);
    await client.query('UPDATE delivery_route_stops SET route_id=NULL,sequence_no=NULL WHERE route_id=ANY($1::uuid[])', [ids]);
    await client.query("UPDATE delivery_routes SET status='substituida',updated_at=now() WHERE id=ANY($1::uuid[])", [ids]);
  }

  const [stops, drivers] = await Promise.all([
    client.query(`
      SELECT drs.id,drs.order_id AS "orderId",o.order_number AS "orderNumber",o.client_name AS "clientName",
        o.customer_phone AS phone,o.delivery_address AS "deliveryAddress",o.status,o.fulfillment_type AS "fulfillmentType"
      FROM delivery_route_stops drs JOIN orders o ON o.id=drs.order_id
      WHERE drs.route_id IS NULL AND drs.status='escaneado' AND o.status='Pronto'
      ORDER BY drs.scanned_at,drs.id
      FOR UPDATE OF drs
    `),
    client.query(`SELECT dd.id,dd.name,dd.phone,dd.vehicle,dd.available,dd.active FROM delivery_drivers dd
      WHERE dd.active=true AND dd.available=true
        AND NOT EXISTS (SELECT 1 FROM delivery_routes dr WHERE dr.driver_id=dd.id
          AND dr.algorithm='manual' AND dr.status IN ('rascunho','confirmada'))
      ORDER BY dd.name FOR SHARE OF dd`),
  ]);
  const allocation = allocateDeliveryRoutes({ orders: stops.rows, drivers: drivers.rows });
  for (const route of allocation.routes) {
    const inserted = await client.query(`
      INSERT INTO delivery_routes(driver_id,status,area_keys,algorithm,generated_by)
      VALUES($1,'rascunho',$2,'area_balanceada_v1',$3) RETURNING id
    `, [route.driver.id, route.areaKeys, userId]);
    const routeId = inserted.rows[0].id;
    for (const stop of route.stops) {
      await client.query('UPDATE delivery_route_stops SET route_id=$1,sequence_no=$2,area_key=$3,area_label=$4 WHERE id=$5', [routeId, stop.sequence, stop.key, stop.label, stop.id]);
    }
  }
  return allocation;
}

async function assignDriver(client, order, currentStop, driverId, userId, ip) {
  const driver = await client.query('SELECT id FROM delivery_drivers WHERE id=$1 AND active=true AND available=true FOR SHARE', [driverId]);
  if (!driver.rowCount) throw fail('driver_unavailable', 409);
  if (currentStop?.route_status === 'rascunho' && currentStop.algorithm === 'manual' && currentStop.driver_id === driverId) return false;
  if (currentStop?.route_id && currentStop.route_status !== 'rascunho') throw fail('order_already_assigned', 409);

  const { key, label } = normalizeArea(order.delivery_address);
  const drafts = await client.query(
    "SELECT id FROM delivery_routes WHERE driver_id=$1 AND status='rascunho' AND algorithm='manual' ORDER BY route_number LIMIT 1 FOR UPDATE",
    [driverId]
  );
  const routeId = drafts.rows[0]?.id || (await client.query(
    "INSERT INTO delivery_routes(driver_id,status,algorithm,generated_by) VALUES($1,'rascunho','manual',$2) RETURNING id",
    [driverId, userId]
  )).rows[0].id;
  const seq = (await client.query('SELECT coalesce(max(sequence_no),0)+1 AS next FROM delivery_route_stops WHERE route_id=$1', [routeId])).rows[0].next;

  if (currentStop) {
    await client.query('UPDATE delivery_route_stops SET route_id=$1,sequence_no=$2,area_key=$3,area_label=$4 WHERE id=$5', [routeId, seq, key, label, currentStop.id]);
  } else {
    await client.query(`INSERT INTO delivery_route_stops(order_id,route_id,sequence_no,area_key,area_label,created_by)
      VALUES($1,$2,$3,$4,$5,$6)`, [order.id, routeId, seq, key, label, userId]);
  }
  for (const affected of new Set([routeId, currentStop?.route_id].filter(Boolean))) {
    await client.query(`UPDATE delivery_routes dr SET area_keys=ARRAY(
        SELECT DISTINCT area_key FROM delivery_route_stops WHERE route_id=dr.id ORDER BY area_key),
      status=CASE WHEN NOT EXISTS(SELECT 1 FROM delivery_route_stops WHERE route_id=dr.id) THEN 'substituida' ELSE status END,
      updated_at=now() WHERE id=$1`, [affected]);
  }
  await client.query(
    "INSERT INTO audit_logs (user_id,action,entity_type,entity_id,metadata,ip) VALUES ($1,'delivery.order.assign','order',$2,$3,$4)",
    [userId, order.id, { routeId, driverId }, ip]
  );
  return true;
}

export default async function deliveryRoutes(app) {
  app.get('/delivery/routes', { preHandler: requirePermission('orders.read') }, async () => ({ data: await readRoutes(app.db) }));

  app.post('/delivery/routes/generate', { preHandler: requirePermission('orders.write') }, async request => {
    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
      await lockRouting(client);
      await rebuildDraftRoutes(client, request.user.id);
      await client.query('COMMIT');
      return { data: await readRoutes(app.db) };
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  });

  app.post('/delivery/routes/scan', { preHandler: requirePermission('orders.write') }, async request => {
    const parsed = scanSchema.safeParse(request.body);
    if (!parsed.success) throw fail('invalid_barcode', 400);
    const orderNumber = orderNumberFromBarcode(parsed.data.barcode);
    if (!orderNumber) throw fail('invalid_barcode', 400);
    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
      await lockRouting(client);
      const result = await client.query('SELECT id,order_number,client_name,customer_phone,status,fulfillment_type,delivery_address FROM orders WHERE order_number=$1 FOR UPDATE', [orderNumber]);
      if (!result.rowCount) throw fail('order_not_found', 404);
      const order = result.rows[0];
      if (order.fulfillment_type !== 'entrega') throw fail('order_is_pickup');
      if (order.status !== 'Pronto') throw fail('order_not_ready', 409, { status: order.status });
      const existing = (await client.query(`SELECT s.id,s.route_id,r.status AS route_status,r.driver_id,r.algorithm
        FROM delivery_route_stops s LEFT JOIN delivery_routes r ON r.id=s.route_id
        WHERE s.order_id=$1 FOR UPDATE OF s`, [order.id])).rows[0];
      if (parsed.data.driverId) {
        if (await assignDriver(client, order, existing, parsed.data.driverId, request.user.id, request.ip)) {
          await rebuildDraftRoutes(client, request.user.id);
        }
      } else if (!existing) {
        await client.query(`INSERT INTO delivery_route_stops(order_id,area_key,area_label,created_by)
          VALUES($1,'pending','Área pendente',$2)`, [order.id, request.user.id]);
        await rebuildDraftRoutes(client, request.user.id);
      } else if (!existing.route_id) {
        await rebuildDraftRoutes(client, request.user.id);
      }
      await client.query('COMMIT');
      const data = await readRoutes(app.db);
      return { data: { barcode: `PB-${String(order.order_number).padStart(6, '0')}`, order, ...data } };
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  });

  app.patch('/delivery/routes/:id/status', { preHandler: requirePermission('orders.write') }, async request => {
    const parsed = routeStatusSchema.safeParse(request.body);
    if (!parsed.success) throw fail('invalid_route_status', 400);
    const routeId = routeIdSchema.safeParse(request.params.id);
    if (!routeId.success) throw fail('route_not_found', 404);
    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
      await lockRouting(client);
      const route = await client.query("SELECT id,status FROM delivery_routes WHERE id=$1 FOR UPDATE", [routeId.data]);
      const current = route.rows[0];
      if (!current || !['rascunho', 'confirmada', 'em_rota', 'cancelada'].includes(current.status)) throw fail('route_not_found', 404);
      if (!canTransitionDeliveryRoute(current.status, parsed.data.status)) {
        throw fail('invalid_route_transition', 409, { currentStatus: current.status });
      }
      if (current.status === parsed.data.status) {
        await client.query('COMMIT');
        return { data: current };
      }
      if (parsed.data.status === 'em_rota') {
        const stops = await client.query(`SELECT drs.id AS stop_id,o.id,o.status FROM delivery_route_stops drs
          JOIN orders o ON o.id=drs.order_id WHERE drs.route_id=$1 AND drs.status='escaneado'
          ORDER BY o.id FOR UPDATE OF o,drs`, [routeId.data]);
        const ready = stops.rows.filter(stop => stop.status === 'Pronto');
        if (!ready.length) throw fail('route_has_no_ready_orders');
        for (const stop of ready) {
          await transitionOrderStatus(client, { orderId: stop.id, nextStatus: 'Saiu para Entrega', userId: request.user.id, ip: request.ip });
        }
        await client.query("UPDATE delivery_route_stops SET status='em_rota' WHERE id=ANY($1::uuid[])", [ready.map(stop => stop.stop_id)]);
        const cancelled = stops.rows.filter(stop => stop.status === 'Cancelado');
        if (cancelled.length) await client.query("UPDATE delivery_route_stops SET status='cancelado' WHERE id=ANY($1::uuid[])", [cancelled.map(stop => stop.stop_id)]);
      }
      if (parsed.data.status === 'cancelada') {
        await client.query("UPDATE delivery_route_stops SET route_id=NULL,sequence_no=NULL WHERE route_id=$1 AND status='escaneado'", [routeId.data]);
      }
      const updated = await client.query(`UPDATE delivery_routes SET status=$2,updated_at=now()
        WHERE id=$1 RETURNING id,status`, [routeId.data, parsed.data.status]);
      await client.query(
        "INSERT INTO audit_logs (user_id,action,entity_type,entity_id,metadata,ip) VALUES ($1,'delivery.route.status','delivery_route',$2,$3,$4)",
        [request.user.id, routeId.data, { from: current.status, to: parsed.data.status }, request.ip]
      );
      await client.query('COMMIT');
      return { data: updated.rows[0] };
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  });
}
