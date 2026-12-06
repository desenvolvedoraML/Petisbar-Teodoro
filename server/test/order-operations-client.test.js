import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import { orderNumberFromBarcode } from '../src/domain/delivery-routing.js';

const readFrontend = name => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
const loadModule = (file, module, context = {}) => runInNewContext(`
  ${readFrontend('js/utils.js')}\n
  ${readFrontend('js/order-print.js')}\n
  ${file === 'js/order-print.js' ? '' : readFrontend(file)}\n
  ${module};`, context);
const loadBoard = context => loadModule('js/modules/producao.js', 'ProducaoModule', context);

test('Production search preserves input and finds confirmed orders by phone or unaccented name', () => {
  const root = { innerHTML: '' };
  const columns = { innerHTML: '', contains: () => false };
  let onInput;
  const search = { value: '', addEventListener: (_, callback) => { onInput = callback; } };
  const elements = { 'producao-board': root, 'production-columns': columns, 'production-search': search };
  const board = loadBoard({
    nextStatus: () => 'Em Produção',
    document: { activeElement: search, getElementById: id => elements[id], querySelectorAll: () => [] },
  });
  board._serverMode = true;
  board._orders = [{ id: '1', status: 'Confirmado', numeroPedido: 3, clienteNome: 'Ana Cássia', customerPhone: '+55 (21) 98888-1234', itens: [], total: 0 }];
  board._render();
  assert.match(root.innerHTML, /Ana Cássia/);
  assert.match(root.innerHTML, /Aceitar e imprimir/);
  const original = root.innerHTML;
  for (const value of ['(21) 98888-1234', 'cassia']) {
    search.value = value; onInput();
    assert.match(columns.innerHTML, /Ana Cássia/);
    assert.equal(root.innerHTML, original);
    assert.equal(search.value, value);
  }
  search.value = 'João'; onInput();
  assert.doesNotMatch(columns.innerHTML, /Ana Cássia/);
  board._canWrite = false;
  assert.doesNotMatch(board._renderCard(board._orders[0]), /data-action=|Concluído/);
});

test('Late routing data cannot overwrite the Kanban; read-only routing hides write controls', async () => {
  const root = { innerHTML: '' };
  let complete;
  const board = loadBoard({
    API: { getServerDeliveryRoutes: () => new Promise(resolve => { complete = resolve; }) },
    document: { getElementById: id => id === 'producao-board' ? root : null, querySelectorAll: () => [] },
  });
  board._serverMode = true;
  board._view = 'routing';
  const pending = board._renderRouting(root);
  assert.match(root.innerHTML, /data-production-view="kanban"/);
  board._view = 'kanban';
  board._render();
  complete({ routes: [], pending: [] });
  await pending;
  assert.match(root.innerHTML, /id="production-columns"/);

  board._canWrite = false;
  board._view = 'routing';
  const readonly = board._renderRouting(root);
  complete({ routes: [{ id: '1', status: 'rascunho', routeNumber: 1 }], pending: [] });
  await readonly;
  assert.match(root.innerHTML, /Rota #1/);
  assert.doesNotMatch(root.innerHTML, /delivery-scan-form|delivery-generate|data-route-action/);
});

test('Print ticket and order list show kitchen choices without internal stock data', () => {
  const options = { flavor: 'morango', note: 'Sem <cebola>', flavoredIce: true, _stockEffects: [{ productId: 'internal' }] };
  let html = '', closed = 0;
  const popup = { document: { write: value => { html = value; }, close: () => {} }, close: () => { closed++; } };
  const printer = loadModule('js/order-print.js', 'OrderPrinter', { UI: { toast: () => {} } });
  assert.equal(printer.print({ orderNumber: 123, fulfillmentType: 'retirada', items: [{ quantity: 1, name: 'Batata', options }] }, popup), true);
  assert.match(html, /morango, Obs\. do item: Sem &lt;cebola&gt;, Gelo saborizado/);
  assert.doesNotMatch(html, /\[object Object\]|internal|<cebola>/);
  assert.match(html, /Retirada no balcão/);
  assert.equal(orderNumberFromBarcode(printer._ean13(123)), 123);
  assert.equal(printer.print({ orderNumber: 'inválido', items: [] }, popup), false);
  assert.equal(closed, 1);
  const orderList = loadModule('js/modules/pedidos.js', 'PedidosModule', { nextStatus: () => null });
  const row = orderList._renderRow({ id: '1', status: 'Novo', numeroPedido: 123, itens: [{ nome: 'Batata', qty: 1, options }], total: 20 });
  assert.match(row, /title="Batata \(morango, Obs\. do item: Sem &lt;cebola&gt;, Gelo saborizado\) ×1"/);
  assert.doesNotMatch(row, /\[object Object\]|internal/);
});

test('Administrative order status uses the API and closes the reserved window when no ticket is returned', async () => {
  let closed = 0, sent;
  const modified = { id: 'order-1', orderNumber: 51, status: 'Em Produção', items: [], total: 10 };
  const orders = loadModule('js/modules/pedidos.js', 'PedidosModule', {
    API: { updateServerOrderStatus: async (...args) => { sent = args; return modified; } },
    document: { getElementById: () => null },
    UI: { toast: () => {} },
  });
  orders._serverMode = true;
  orders._serverOrders = [orders._mapServerOrder({ ...modified, status: 'Novo' })];
  await orders._mudarStatus('order-1', 'Em Produção', { close: () => { closed++; } });
  assert.deepEqual(sent, ['order-1', 'Em Produção']);
  assert.equal(orders._serverOrders[0].status, 'Em Produção');
  assert.equal(closed, 1);
});


function bootManualOrder(fields = {}, mode = 'entrega') {
  const input = Object.fromEntries(Object.entries(fields).map(([id, value]) => [id, { value }]));
  input['pedido-atendimento'] = { value: mode };
  const payloads = [], toasts = [];
  const cart = {
    isEmpty: () => false, limpar: () => {}, setTaxaEntrega: () => cart, setDesconto: () => cart,
    getItens: () => [{ produtoId: 'batata', qty: 1 }],
  };
  const orders = loadModule('js/modules/pedidos.js', 'PedidosModule', {
    ORIGENS: ['WhatsApp'], FORMAS_PAGAMENTO: ['Dinheiro'],
    API: { createServerOrder: async payload => { payloads.push(payload); return { id: '1', orderNumber: 5, ...payload }; } },
    document: { getElementById: id => input[id] || null },
    Carrinho: cart, UI: { toast: message => toasts.push(message), closeModal: () => {} },
  });
  orders._serverMode = true;
  return { input, orders, payloads, toasts };
}

test('Manual orders form exposes delivery and sends a complete address even with free delivery', async () => {
  const { orders, payloads } = bootManualOrder({
    'pedido-origem': 'WhatsApp', 'pedido-taxa': '0',
    'pedido-entrega-nome': 'Cliente Teste', 'pedido-entrega-phone': '(21) 99900-0000', 'pedido-entrega-street': ' Rua Teste ',
    'pedido-entrega-number': '5', 'pedido-entrega-district': 'Icaraí', 'pedido-entrega-city': 'Niterói',
    'pedido-entrega-postalCode': '24230-000', 'pedido-entrega-complement': 'Loja 2', 'pedido-entrega-reference': 'Esquina',
  });
  const html = orders._buildModalBody([], []);
  assert.match(html, /id="pedido-atendimento"/);
  assert.match(html, /for="pedido-entrega-street"/);
  assert.match(html, /id="pedido-taxa"[^>]+disabled/);
  await orders._criarPedido();
  const payload = JSON.parse(JSON.stringify(payloads[0]));
  assert.equal(payload.source, 'WhatsApp');
  assert.equal(payload.fulfillmentType, 'entrega');
  assert.equal(payload.deliveryFee, 0);
  assert.equal(payload.customerPhone, '(21) 99900-0000');
  assert.equal(payload.clientName, 'Cliente Teste');
  assert.deepEqual(payload.deliveryAddress, { street: 'Rua Teste', number: '5', district: 'Icaraí', city: 'Niterói', postalCode: '24230-000', complement: 'Loja 2', reference: 'Esquina' });
});

test('Manual order prevents saving a delivery with missing destination; pickup ignores stale address and fee', async () => {
  const fields = { 'pedido-entrega-nome': 'Cliente Teste', 'pedido-entrega-street': 'Rua Teste', 'pedido-taxa': '13.50' };
  const delivery = bootManualOrder(fields);
  await delivery.orders._criarPedido();
  assert.equal(delivery.payloads.length, 0);
  assert.match(delivery.toasts[0], /rua, número, bairro e cidade/);

  const pickup = bootManualOrder(fields, 'retirada');
  await pickup.orders._criarPedido();
  assert.equal(pickup.payloads[0].fulfillmentType, 'retirada');
  assert.equal(pickup.payloads[0].deliveryFee, 0);
  assert.equal(pickup.payloads[0].customerPhone, '');
  assert.equal(Object.keys(pickup.payloads[0].deliveryAddress).length, 0);
});
