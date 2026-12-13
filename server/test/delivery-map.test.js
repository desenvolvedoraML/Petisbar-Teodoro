import test from 'node:test';
import assert from 'node:assert/strict';
import {
  annotateMapOrder, formatDeliveryAddress, groupOrdersByArea, routeEmbedUrl,
  routeMapsUrl, suggestDeliveryBatches, whatsappRouteUrl,
} from '../src/domain/delivery-map.js';

const order = (id, district, postalCode, street = 'Rua A') => annotateMapOrder({
  id, orderNumber: Number(id.replace(/\D/g, '')) || 1, clientName: 'Cliente', status: 'Pronto',
  deliveryAddress: { street, number: '10', district, city: 'Niterói', postalCode },
});

test('formata endereço de entrega em uma linha com CEP', () => {
  assert.equal(
    formatDeliveryAddress({ street: 'Rua das Flores', number: '123', complement: 'ap 4', district: 'Icaraí', city: 'Niterói', postalCode: '24220100' }),
    'Rua das Flores, 123 - ap 4 - Icaraí - Niterói - CEP 24220-100',
  );
  assert.equal(formatDeliveryAddress({}), '');
});

test('anota pedido com área, endereço e links de mapa', () => {
  const annotated = order('o1', 'São Francisco', '24360000');
  assert.equal(annotated.areaKey, 'sao-francisco');
  assert.match(annotated.mapsUrl, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
  assert.match(annotated.wazeUrl, /^https:\/\/waze\.com\/ul\?q=/);
});

test('agrupa pedidos abertos por bairro, maior grupo primeiro', () => {
  const groups = groupOrdersByArea([
    order('o1', 'Icaraí', '24220000'), order('o2', 'Centro', '24020000'), order('o3', 'Icaraí', '24220100'),
  ]);
  assert.deepEqual(groups.map(group => [group.areaLabel, group.orders.length]), [['Icaraí', 2], ['Centro', 1]]);
});

test('lote sugerido junta o mesmo bairro e o CEP mais próximo', () => {
  const batches = suggestDeliveryBatches([
    order('o1', 'Icaraí', '24220000'),
    order('o2', 'Charitas', '24370000'),
    order('o3', 'Icaraí', '24220100'),
    order('o4', 'Ingá', '24210500'),
    order('o5', 'Centro', '24020000'),
  ], 3);
  assert.deepEqual(batches[0].orderIds, ['o1', 'o3', 'o4']);
  assert.deepEqual(batches[1].orderIds, ['o2', 'o5']);
});

test('link da rota leva todas as paradas em ordem', () => {
  const url = new URL(routeMapsUrl(['Rua A, 1 - Icaraí', 'Rua B, 2 - Ingá', 'Rua C, 3 - Centro']));
  assert.equal(url.searchParams.get('destination'), 'Rua C, 3 - Centro');
  assert.equal(url.searchParams.get('waypoints'), 'Rua A, 1 - Icaraí|Rua B, 2 - Ingá');
  assert.equal(routeMapsUrl([]), '');
});

test('embed do mapa sai da loja e passa pelas paradas', () => {
  const url = new URL(routeEmbedUrl(['Rua A, 1 - Icaraí', 'Rua B, 2 - Ingá']));
  assert.equal(url.searchParams.get('output'), 'embed');
  assert.equal(url.searchParams.get('saddr'), 'Santa Rosa, Niterói, RJ');
  assert.equal(url.searchParams.get('daddr'), 'Rua A, 1 - Icaraí to:Rua B, 2 - Ingá');
});

test('whatsapp do motoboy leva paradas e link da rota', () => {
  const url = whatsappRouteUrl('(21) 99999-0000', {
    routeNumber: 7,
    stops: [{ orderNumber: 42, clientName: 'Ana', addressText: 'Rua A, 1 - Icaraí', phone: '21988880000' }],
    mapsUrl: 'https://www.google.com/maps/dir/?api=1',
  });
  assert.ok(url.startsWith('https://wa.me/5521999990000?text='));
  const text = decodeURIComponent(url.split('text=')[1]);
  assert.match(text, /Rota #7/);
  assert.match(text, /Pedido #42 — Ana/);
  assert.match(text, /Rota no mapa:/);
  assert.equal(whatsappRouteUrl('', { routeNumber: 1 }), '');
});
