import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const testDatabase = process.env.ERP_REVIEW_DATABASE_URL;
test('pedidos manuais: entrega grátis, retirada e despacho em PostgreSQL isolado', { skip: !testDatabase }, async () => {
  const databaseName = decodeURIComponent(new URL(testDatabase).pathname.slice(1));
  assert.match(databaseName, /^petisbar_review_/, 'Use somente banco de homologação petisbar_review_');
  process.env.DATABASE_URL = testDatabase;
  process.env.NODE_ENV = 'test';
  process.env.APP_ORIGIN = 'http://localhost';
  process.env.COOKIE_SECRET = randomUUID() + randomUUID();
  process.env.IFOOD_ENABLED = 'false';
  process.env.MERCADOPAGO_ENABLED = 'false';
  process.env.AI_ENABLED = 'false';

  const { default: argon2 } = await import('argon2');
  const { buildApp } = await import('../src/app.js');
  const { db } = await import('../src/db.js');
  const app = await buildApp();
  await app.ready();
  const tag = `delivery-review-${randomUUID()}`;
  try {
    const role = await db.query("SELECT id FROM roles WHERE name='admin'");
    const email = `${tag}@example.invalid`;
    await db.query('INSERT INTO users(role_id,name,email,password_hash) VALUES($1,$2,$3,$4)',
      [role.rows[0].id, tag, email, await argon2.hash(tag)]);
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: tag } });
    assert.equal(login.statusCode, 200, login.body);
    const cookie = login.headers['set-cookie'].split(';')[0];
    const call = async (method, path, payload, expected = 200) => {
      const response = await app.inject({ method, url: `/api/v1${path}`, payload, headers: { cookie } });
      assert.equal(response.statusCode, expected, `${method} ${path}: ${response.body}`);
      return response.json();
    };

    const productId = `p-${tag}`;
    const ingredientId = `i-${tag}`;
    await call('POST', '/ingredients', { id: ingredientId, nome: tag, categoria: 'Teste', unidade: 'kg', estoqueAtual: 3, estoqueMinimo: 0, custoUnitario: 10 }, 201);
    await call('POST', '/products', { id: productId, nome: tag, categoria: 'Teste', precoVenda: 25, estoqueAtual: null }, 201);
    await call('PUT', `/technical-sheets/${productId}`, { rendimento: 1, itens: [{ ingredienteId: ingredientId, quantidade: 100, unidade: 'g' }] });
    await call('POST', '/operations/drivers', { name: tag, phone: '21999999999', vehicle: 'Teste' });

    const address = {
      street: 'Rua de Homologação', number: '10', district: 'Icaraí', city: 'Niterói',
      postalCode: '24230-000', complement: 'Loja 2', reference: 'Esquina',
    };
    const payload = { source: 'WhatsApp', clientName: tag, paymentMethod: 'Dinheiro', fulfillmentType: 'entrega', deliveryFee: 0,
      customerPhone: '21999999999', items: [{ productId, quantity: 1 }] };
    const invalid = await call('POST', '/orders', payload, 400);
    assert.equal(invalid.error, 'delivery_address_required');
    const pickup = (await call('POST', '/orders', { ...payload, fulfillmentType: 'retirada', deliveryFee: 10, deliveryAddress: address }, 201)).data;
    assert.equal(pickup.fulfillmentType, 'retirada');
    assert.equal(pickup.deliveryFee, 0);
    assert.equal(pickup.total, 25);
    assert.deepEqual(pickup.deliveryAddress, {});
    const rejectedPickup = await call('POST', '/delivery/routes/scan', { barcode: pickup.barcode }, 409);
    assert.equal(rejectedPickup.error, 'order_is_pickup');

    const delivery = (await call('POST', '/orders', { ...payload, deliveryAddress: address }, 201)).data;
    assert.equal(delivery.fulfillmentType, 'entrega');
    assert.equal(delivery.deliveryFee, 0);
    assert.equal(delivery.total, 25);
    assert.equal(delivery.customerPhone, payload.customerPhone);
    assert.deepEqual(delivery.deliveryAddress, address);
    const beforeReady = await call('POST', '/delivery/routes/scan', { barcode: delivery.barcode }, 409);
    assert.equal(beforeReady.error, 'order_not_ready');
    const accepted = await call('PATCH', `/orders/${delivery.id}/status`, { status: 'Em Produção' });
    assert.equal(accepted.printTicket.orderNumber, delivery.orderNumber);
    assert.deepEqual(accepted.printTicket.deliveryAddress, address);
    await call('PATCH', `/orders/${delivery.id}/status`, { status: 'Pronto' });
    const scanned = (await call('POST', '/delivery/routes/scan', { barcode: delivery.barcode })).data;
    const draft = scanned.routes.find(route => route.stops.some(stop => stop.orderId === delivery.id));
    assert.ok(draft, 'a entrega deve fazer parte de uma rota');
    assert.equal(draft.status, 'rascunho');
    assert.deepEqual(draft.stops.find(stop => stop.orderId === delivery.id).address, address);

    const routePath = `/delivery/routes/${draft.id}/status`;
    const noDirectDispatch = await call('PATCH', routePath, { status: 'em_rota' }, 409);
    assert.equal(noDirectDispatch.error, 'invalid_route_transition');
    assert.equal((await call('PATCH', routePath, { status: 'confirmada' })).data.status, 'confirmada');
    assert.equal((await call('PATCH', routePath, { status: 'confirmada' })).data.status, 'confirmada');
    assert.equal((await call('PATCH', routePath, { status: 'em_rota' })).data.status, 'em_rota');
    assert.equal((await call('PATCH', routePath, { status: 'em_rota' })).data.status, 'em_rota');
    const noDowngrade = await call('PATCH', routePath, { status: 'confirmada' }, 409);
    assert.equal(noDowngrade.error, 'invalid_route_transition');
    assert.equal((await db.query('SELECT status FROM orders WHERE id=$1', [delivery.id])).rows[0].status, 'Saiu para Entrega');
    assert.equal((await db.query('SELECT status FROM delivery_route_stops WHERE order_id=$1', [delivery.id])).rows[0].status, 'em_rota');
  } finally {
    await app.close();
    await db.end();
  }
});
