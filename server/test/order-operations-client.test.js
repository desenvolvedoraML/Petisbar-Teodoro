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
  let html = '', closed = 0, printed = 0;
  const events = {};
  const popup = {
    document: { write: value => { html = value; }, close: () => {} },
    close: () => { closed++; }, print: () => { printed++; },
    addEventListener: (event, handler) => { events[event] = handler; },
  };
  const printer = loadModule('js/order-print.js', 'OrderPrinter', { UI: { toast: () => {} } });
  assert.equal(printer.print({ orderNumber: 123, fulfillmentType: 'retirada', items: [{ quantity: 1, name: 'Batata', options }] }, popup), true);
  assert.match(html, /morango, Obs\. do item: Sem &lt;cebola&gt;, Gelo saborizado/);
  assert.doesNotMatch(html, /\[object Object\]|internal|<cebola>/);
  assert.match(html, /Retirada no balcão/);
  assert.match(html, /@page\{size:80mm/);
  assert.doesNotMatch(html, /<script/);
  events.load();
  assert.equal(printed, 1);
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

function thermal58Context({ supportsShare = true } = {}) {
  const draws = [], shares = [], revoked = [], handlers = {};
  const createNode = () => ({ addEventListener: (name, fn) => { handlers[name] = fn; }, append() {} });
  const nodes = Object.fromEntries(['h2', '[data-ticket-status]', '[data-ticket-download]', '[data-ticket-canvas]', '[data-ticket-close]', '[data-ticket-print]', '[data-ticket-share]']
    .map(key => [key, { ...createNode(), hidden: true, addEventListener: (name, fn) => { handlers[key + name] = fn; } }]));
  const dialog = {
    ...createNode(), setAttribute() {}, querySelector: key => nodes[key], showModal() { this.open = true; },
    close() { this.open = false; handlers.close(); }, remove() { this.removed = true; },
  };
  const ctx = {
    measureText: value => ({ width: Array.from(value).length * 12 }),
    fillText: (value, x, y) => draws.push({ value, x, y }),
    fillRect: (x, y, width, height) => draws.push({ x, y, width, height }),
  };
  const canvas = {
    getContext: () => ctx, setAttribute() {},
    toBlob: (callback, type) => { assert.equal(type, 'image/png'); callback(new Blob(['fake-raster'], { type })); },
  };
  const context = {
    document: { getElementById: () => null, createElement: tag => tag === 'canvas' ? canvas : dialog, body: { append() {} } },
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', canShare: () => supportsShare, share: async data => shares.push(data) },
    URL: { createObjectURL: () => 'blob:petisbar-local', revokeObjectURL: url => revoked.push(url) },
    File, UI: { toast() {} },
  };
  return { context, nodes, dialog, draws, canvas, handlers, shares, revoked };
}

test('iPhone acceptance renders fulfillment details in the 384-dot PNG and shares only on request', async () => {
  const ui = thermal58Context();
  const printer = loadModule('js/order-print.js', 'OrderPrinter', ui.context);
  assert.equal(printer.prepareAcceptance(), null);
  assert.equal(printer.showAccepted({
    orderNumber: 521, fulfillmentType: 'entrega', clientName: 'Cliente NOME', customerPhone: '21999990000',
    deliveryAddress: { street: 'Rua Exemplo', number: '24', complement: 'Ap 9', district: 'Icaraí',
      city: 'Niterói', postalCode: '24230-061', reference: 'Portão azul' }, paymentMethod: 'Pix', total: 54.80,
    items: [{ quantity: 2, name: 'Batata recheada ' + 'm'.repeat(67), options: { note: 'Sem cebola', _stockEffects: 'interno' } }],
  }), true);
  assert.equal(ui.dialog.open, true);
  assert.equal(ui.canvas.width, 384);
  const text = ui.draws.filter(entry => entry.value);
  assert.match(text.map(entry => entry.value).join(' '), /Pedido #521.*2× Batata.*Sem cebola/);
  const content = text.map(entry => entry.value).join(' ');
  for (const field of ['Cliente: Cliente NOME', 'Telefone: 21999990000', 'Endereço: Rua Exemplo, 24, Ap 9',
    'Icaraí · Niterói', 'CEP: 24230-061', 'Referência: Portão azul', 'Pagamento: Pix', 'Total: R$ 54,80']) {
    assert.ok(content.includes(field), content);
  }
  assert.doesNotMatch(content, /interno/);
  assert.ok(text.every(({ x, value }) => x + Array.from(value).length * 12 <= 384));
  assert.ok(ui.draws.some(rect => rect.height === 54 && rect.width === 3));
  assert.equal(ui.nodes['[data-ticket-download]'].download, 'petisbar-comanda-521-58mm.png');
  assert.equal(ui.nodes['[data-ticket-share]'].hidden, false);
  assert.equal(ui.shares.length, 0);
  await ui.handlers['[data-ticket-share]click']();
  assert.equal(ui.shares[0].files[0].type, 'image/png');
  assert.equal(ui.shares[0].files[0].name, 'petisbar-comanda-521-58mm.png');
  ui.handlers['[data-ticket-close]click']();
  assert.deepEqual(ui.revoked, ['blob:petisbar-local']);
  assert.equal(ui.dialog.removed, true);
});

test('the production sample uses no order API and has a non-operational barcode', () => {
  const ui = thermal58Context({ supportsShare: false });
  const root = { innerHTML: '' };
  const getSample = { addEventListener: (_, fn) => { ui.handlers.sample = fn; } };
  const doc = ui.context.document;
  doc.getElementById = id => ({ 'producao-board': root, 'production-print-sample': getSample })[id] || null;
  doc.querySelectorAll = () => [];
  const board = loadBoard(ui.context);
  board._serverMode = true;
  board._render();
  assert.match(root.innerHTML, /Testar comanda 58 mm/);
  assert.equal(ui.handlers.sample(), true);
  const content = ui.draws.map(entry => entry.value || '').join(' ');
  assert.match(content, /TESTE — SEM VALIDADE/);
  assert.doesNotMatch(content, /Pedido #/);
  assert.match(content, /Cliente Exemplo.*Rua de Teste.*Total: R\$ 64,90.*0000000000000/);
  const sampleEan = ui.draws.find(entry => /^\d{13}$/.test(entry.value || '')).value;
  assert.equal(orderNumberFromBarcode(sampleEan), null);
  assert.ok(content.trim().endsWith('Até aqui nos ajudou o Senhor'));
  assert.equal(ui.draws.some(rect => rect.height === 54 && rect.width === 3), true);
  assert.equal(ui.nodes['[data-ticket-share]'].hidden, true);
  assert.equal(ui.nodes['[data-ticket-download]'].hidden, false);
  assert.equal(ui.nodes['[data-ticket-download]'].download, 'petisbar-comanda-teste-58mm.png');
});

test('pickup ticket keeps the contact and total without printing a stale delivery address', () => {
  const ui = thermal58Context();
  const printer = loadModule('js/order-print.js', 'OrderPrinter', ui.context);
  assert.equal(printer.show58({
    orderNumber: 51, fulfillmentType: 'retirada', clientName: 'Cliente Exemplo',
    deliveryAddress: { street: 'Rua Exemplo' }, paymentMethod: 'Dinheiro', total: 0,
  }), true);
  const content = ui.draws.map(entry => entry.value || '').join(' ');
  assert.match(content, /Retirada no balcão.*Cliente Exemplo.*Total: R\$ 0,00/);
  assert.doesNotMatch(content, /Rua Exemplo/);
});

test('the order card can reopen an accepted 58-mm receipt without updating order status', async () => {
  const ui = thermal58Context();
  const clicked = [];
  const button = { dataset: { id: 'only-accepted' }, addEventListener: (_, fn) => { ui.handlers.reopen = fn; } };
  ui.context.document.querySelectorAll = selector => selector.includes('data-action="comanda"') ? [button] : [];
  ui.context.API = { printServerOrderTicket: async id => { clicked.push(id); return { orderNumber: 4, items: [] }; } };
  ui.context.nextStatus = () => null;
  const board = loadBoard(ui.context);
  board._serverMode = true;
  const ordered = { id: 'only-accepted', numeroPedido: 4, total: 5, itens: [], status: 'Pronto' };
  assert.match(board._renderCard(ordered), /data-action="comanda"/);
  assert.doesNotMatch(board._renderCard({ ...ordered, status: 'Novo' }), /data-action="comanda"/);
  board._bindCardActions();
  await ui.handlers.reopen();
  assert.deepEqual(clicked, ['only-accepted']);
  assert.equal(ui.dialog.open, true);
});
