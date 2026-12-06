import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateDeliveryRoutes, canTransitionDeliveryRoute, normalizeArea, orderNumberFromBarcode } from '../src/domain/delivery-routing.js';

test('normaliza bairro como área canônica e remove acentos da chave', () => {
  assert.deepEqual(normalizeArea({ district: 'São Cristóvão', city: 'Rio de Janeiro' }), {
    key: 'sao-cristovao', label: 'São Cristóvão', postalCode: '',
  });
});

test('não envia dois motoboys para a mesma área quando há entregadores suficientes', () => {
  const result = allocateDeliveryRoutes({
    drivers: [
      { id: 'd1', name: 'Ana', active: true, available: true },
      { id: 'd2', name: 'Beto', active: true, available: true },
      { id: 'd3', name: 'Caio', active: true, available: true },
    ],
    orders: [
      { id: 'o1', deliveryAddress: { district: 'Centro', city: 'Niterói', postalCode: '24000-000' } },
      { id: 'o2', deliveryAddress: { district: 'Centro', city: 'Niterói', postalCode: '24010-000' } },
      { id: 'o3', deliveryAddress: { district: 'Icaraí', city: 'Niterói', postalCode: '24200-000' } },
    ],
  });
  assert.equal(result.routes.length, 2);
  assert.deepEqual(result.routes.flatMap(route => route.areaKeys).sort(), ['centro', 'icarai']);
  assert.equal(new Set(result.routes.flatMap(route => route.stops.map(stop => stop.id))).size, 3);
});

test('mantém pedidos pendentes quando não há motoboy disponível', () => {
  const result = allocateDeliveryRoutes({ orders: [{ id: 'o1', deliveryAddress: { district: 'Centro' } }], drivers: [] });
  assert.equal(result.routes.length, 0);
  assert.equal(result.unassigned[0].id, 'o1');
});

test('validates EAN-13 checksum without breaking typed dispatch numbers', () => {
  assert.equal(orderNumberFromBarcode('0000000001236'), 123);
  assert.equal(orderNumberFromBarcode('0000000001237'), null);
  assert.equal(orderNumberFromBarcode('PB-000123'), 123);
  assert.equal(orderNumberFromBarcode(' 123 '), 123);
  assert.equal(orderNumberFromBarcode('7'), 7);
  assert.equal(orderNumberFromBarcode('0000000000000'), null);
  assert.equal(orderNumberFromBarcode('PB-0000000001236'), null);
});

test('drafts must be confirmed before dispatch; active and canceled routes stay terminal', () => {
  assert.equal(canTransitionDeliveryRoute('rascunho', 'em_rota'), false);
  assert.equal(canTransitionDeliveryRoute('rascunho', 'confirmada'), true);
  assert.equal(canTransitionDeliveryRoute('confirmada', 'em_rota'), true);
  assert.equal(canTransitionDeliveryRoute('confirmada', 'cancelada'), true);
  assert.equal(canTransitionDeliveryRoute('em_rota', 'confirmada'), false);
  assert.equal(canTransitionDeliveryRoute('em_rota', 'cancelada'), false);
  assert.equal(canTransitionDeliveryRoute('em_rota', 'em_rota'), true);
  assert.equal(canTransitionDeliveryRoute('cancelada', 'cancelada'), true);
  assert.equal(canTransitionDeliveryRoute('substituida', 'substituida'), false);
});