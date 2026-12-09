import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';
import { allocateDeliveryRoutes, canTransitionDeliveryRoute, orderNumberFromBarcode } from '../domain/delivery-routing.js';
import { transitionOrderStatus } from '../services/order-effects.js';
import { notifyCustomerWhatsApp } from '../services/order-whatsapp-notifications.js';

const fail = (code, statusCode = 409, details) => Object.assign(new Error(code), { code, statusCode, details });
const scanSchema = z.object({ barcode: z.string().trim().min(1).max(80) });
const routeStatusSchema = z.object({ status: z.enum(['confirmada', 'em_rota', 'cancelada']) });
const routeIdSchema = z.string().uuid();

async function readRoutes(db) {
  const [routes, pending] = await Promise.all([
    db.query(`
      SELECT dr.id,dr.route_number,dr.status,dr.area_keys,dr.area_keys AS areas,dr.algorithm,dr.created_at,dr.updated_at,
        dd.id AS driver_id,dd.name AS driver_name,dd.phone AS driver_phone,dd.vehicle AS driver_vehicle,
        COALESCE(jsonb_agg(jsonb_build_object(
          'id',drs.id,'orderId',drs.order_id,'orderNumber',o.order_number,'clientName',o.client_name,
          'phone',o.customer_phone,'address',o.delivery_address,'areaKey',drs.area_key,'areaLabel',drs.area_label,
          'sequence',drs.sequence_no,'status',drs.status,'scannedAt',drs.scanned_at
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
      WHERE drs.route_id IS NULL AND drs.status='escaneado'
      ORDER BY drs.scanned_at,drs.id
    `),
  ]);
  return {
    routes: routes.rows.map(row => ({
      id: row.id, routeNumber: Number(row.route_number), status: row.status, areaKeys: row.area_keys || [],
      algorithm: row.algorithm, createdAt: row.created_at, updatedAt: row.updated_at,
      driver: row.driver_id ? { id: row.driver_id, name: row.driver_name, phone: row.driver_phone, vehicle: row.driver_vehicle } : null,
      stops: row.stops || [],
    })),
    pending: pending.rows,
  };
}

async function rebuildDraftRoutes(client, userId) {
  // A scan can arrive at the same time as another scanner. Serialize the
  // complete rebuild so two dispatchers cannot create competing drafts.
  await client.query('SELECT pg_advisory_xact_lock(71652203)');
  const drafts = await client.query("SELECT id FROM delivery_routes WHERE status='rascunho' FOR UPDATE");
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
      WHERE drs.route_id IS NULL AND drs.status='escaneado'
      ORDER BY drs.scanned_at,drs.id
      FOR UPDATE OF drs
    `),
    client.query('SELECT id,name,phone,vehicle,available,active FROM delivery_drivers WHERE active=true AND available=true ORDER BY name FOR SHARE'),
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

export default async function deliveryRoutes(app) {
  app.get('/delivery/routes', { preHandler: requirePermission('orders.read') }, async () => ({ data: await readRoutes(app.db) }));

  app.post('/delivery/routes/generate', { preHandler: requirePermission('orders.write') }, async request => {
    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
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
      const result = await client.query('SELECT id,order_number,client_name,customer_phone,status,fulfillment_type,delivery_address FROM orders WHERE order_number=$1 FOR UPDATE', [orderNumber]);
      if (!result.rowCount) throw fail('order_not_found', 404);
      const order = result.rows[0];
      if (order.fulfillment_type !== 'entrega') throw fail('order_is_pickup');
      if (order.status !== 'Pronto') throw fail('order_not_ready', 409, { status: order.status });
      const existing = await client.query('SELECT id,route_id FROM delivery_route_stops WHERE order_id=$1', [order.id]);
      if (!existing.rowCount) {
        await client.query(`INSERT INTO delivery_route_stops(order_id,area_key,area_label,created_by)
          VALUES($1,'pending','Área pendente',$2)`, [order.id, request.user.id]);
      }
      await rebuildDraftRoutes(client, request.user.id);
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
      const dispatched = [];
      if (parsed.data.status === 'em_rota') {
        const stops = await client.query(`SELECT o.id,o.status,o.client_name,o.customer_phone,o.fulfillment_type FROM delivery_route_stops drs JOIN orders o ON o.id=drs.order_id WHERE drs.route_id=$1 AND drs.status='escaneado' FOR UPDATE OF o`, [routeId.data]);
        for (const stop of stops.rows) {
          if (stop.status === 'Pronto') {
            await transitionOrderStatus(client, { orderId: stop.id, nextStatus: 'Saiu para Entrega', userId: request.user.id, ip: request.ip });
            dispatched.push(stop);
          }
        }
        await client.query("UPDATE delivery_route_stops SET status='em_rota' WHERE route_id=$1 AND status='escaneado'", [routeId.data]);
      }
      const updated = await client.query(`UPDATE delivery_routes SET status=$2,updated_at=now()
        WHERE id=$1 RETURNING id,status`, [routeId.data, parsed.data.status]);
      await client.query('COMMIT');
      // Aviso "saiu pra entrega" também quando a saída é pela rota de
      // entrega, não só pela tela de pedidos. Depois do COMMIT, sem travar.
      for (const stop of dispatched) {
        void notifyCustomerWhatsApp({
          phone: stop.customer_phone,
          status: 'Saiu para Entrega',
          fulfillmentType: stop.fulfillment_type,
          clientName: stop.client_name,
        }).catch(error => request.log.error({ event: 'delivery_dispatch_whatsapp_failed', orderId: stop.id, error: error.message }, 'falha ao enviar aviso de saída no WhatsApp'));
      }
      return { data: updated.rows[0] };
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  });
}
