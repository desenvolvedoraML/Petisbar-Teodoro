import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const readFrontend = name => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
const source = readFrontend('js/modules/producao.js');
const utils = readFrontend('js/utils.js');
const printer = readFrontend('js/order-print.js');
const loadBoard = (context = {}) => runInNewContext(`${utils}\n${printer}\n${source}\nProducaoModule;`, context);

test('Production Kanban shows fulfillment and preparation details for each order item', () => {
  const boardRoot = { innerHTML: '' };
  const board = loadBoard({
    document: { getElementById: id => id === 'producao-board' ? boardRoot : null, querySelectorAll: () => [] },
    nextStatus: () => 'Em Produção',
  });
  board._serverMode = true;
  board._orders = [board._mapServerOrder({
    id: 'delivery', orderNumber: 42, status: 'Novo', fulfillmentType: 'entrega',
    createdAt: new Date().toISOString(), total: 39.90, notes: 'Embalar separado',
    items: [
      { quantity: 2, name: 'Batata', comboGroupName: 'Principal', options: {
        size: 'G', complement: ['muçarela', 'batata-palha'], note: 'Sem <cebola>',
        flavoredIce: false, _stockEffects: [{ productId: 'id-interno' }], irrelevant: { complex: 'never' },
      } },
      { quantity: 1, name: 'Bebida', options: { flavoredIce: true, sodaFlavor: 'coca-cola' } },
    ],
  })];
  board._render();

  const html = boardRoot.innerHTML;
  assert.match(html, /class="kanban-card__fulfillment">Entrega</);
  assert.match(html, /2× Batata/);
  assert.match(html, /1× Bebida/);
  assert.match(html, /Combo: Principal/);
  assert.match(html, /Tamanho: G/);
  assert.match(html, /Complementos: muçarela, batata palha/);
  assert.match(html, /Obs\. do item: Sem &lt;cebola&gt;/);
  assert.match(html, /Obs\. do pedido: Embalar separado/);
  assert.match(html, /Gelo saborizado: Sim/);
  assert.match(html, /Refrigerante: coca cola/);
  assert.match(html, /Aceitar e imprimir/);
  assert.doesNotMatch(html, /_stockEffects|id-interno|\[object Object\]|<cebola>|Gelo saborizado: false/);
});

test('Production cards identify explicit pickup without assuming fulfillment on legacy orders', () => {
  const board = loadBoard({ nextStatus: () => null });
  const order = { id: 'pickup', numeroPedido: 44, status: 'Pronto', itens: [{ qty: 1, nome: 'Petisco' }], total: 12 };
  assert.match(board._renderCard({ ...order, fulfillmentType: 'retirada' }), /class="kanban-card__fulfillment">Retirada</);
  assert.doesNotMatch(board._renderCard(order), /kanban-card__fulfillment|Obs\. do item/);
});

test('Production page loads the updated styles and module', () => {
  const page = readFrontend('pages/producao.html');
  assert.match(page, /pedidos\.css\?v=20261213-1/);
  assert.match(page, /order-print\.js\?v=20261207-4/);
  assert.match(page, /modules\/producao\.js\?v=20261213-1/);
});


const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const flush = () => new Promise(resolve => setImmediate(resolve));
const order = (id, name, status = 'Novo') => ({
  id, orderNumber: id, clientName: name, status, createdAt: new Date().toISOString(), items: [],
});

async function bootRefresh(getServerOrders, updateServerOrderStatus) {
  const root = { innerHTML: '' };
  let columnRenders = 0;
  const columns = {
    set innerHTML(html) { this.html = html; columnRenders++; },
    get innerHTML() { return this.html; },
    contains: () => false,
    querySelectorAll: () => [],
  };
  const listeners = {};
  const toasts = [];
  const status = { textContent: '' }, alerts = { textContent: '' };
  const refreshButton = { addEventListener: (_name, click) => { listeners.click = click; } };
  const search = { value: '', addEventListener: () => {} };
  const elements = { 'producao-board': root, 'production-columns': columns, 'production-sync': status, 'production-alerts': alerts, 'production-search': search, 'btn-refresh-board': refreshButton };
  const doc = {
    hidden: false, activeElement: search, getElementById: id => elements[id],
    querySelectorAll: () => [], addEventListener: (name, handler) => { listeners[name] = handler; },
  };
  const timers = new Map();
  let seq = 0;
  const board = loadBoard({
    API: { getServerOrders, updateServerOrderStatus, getServerSettings: async () => ({}), isServerMode: () => true, hasPermission: () => true },
    document: doc, nextStatus: () => 'Em Produção', UI: { toast: text => toasts.push(text) },
    setInterval: (tick, period) => { assert.equal(period, 30000); timers.set(++seq, tick); return seq; },
    clearInterval: id => timers.delete(id),
  });
  await board.init();
  return {
    board, root, columns, search, doc, status, alerts, toasts, listeners, timers,
    tick: () => timers.forEach(fn => fn()),
    renders: () => columnRenders,
  };
}

test('Production auto-sync coalesces slow scheduled and manual reads and only redraws Kanban columns', async () => {
  let reads = 0;
  const pending = deferred();
  const ui = await bootRefresh(() => ++reads === 1 ? [order('1', 'Ana')] : pending.promise);
  assert.match(ui.root.innerHTML, /Ana/);
  assert.match(ui.status.textContent, /Sincronizado às/);
  const originalRoot = ui.root.innerHTML;
  ui.search.value = 'Mar';
  ui.board._search = ui.search.value;
  ui.tick();
  ui.tick();
  const manual = ui.listeners.click();
  await flush();
  assert.equal(reads, 2);
  pending.resolve([order('2', 'Maria'), order('3', 'João')]);
  await manual;
  assert.match(ui.columns.innerHTML, /Maria/);
  assert.doesNotMatch(ui.columns.innerHTML, /João/);
  assert.equal(ui.renders(), 1);
  assert.equal(ui.root.innerHTML, originalRoot);
  assert.equal(ui.doc.activeElement, ui.search);
  assert.equal(ui.search.value, 'Mar');
  ui.tick();
  await flush();
  assert.equal(ui.renders(), 1, 'unchanged lists should not replace column content');
});

test('Production auto-sync pauses hidden tabs and skips routing, then resumes on visibility', async () => {
  let reads = 0;
  const orders = [order('1', 'Ana')];
  const ui = await bootRefresh(async () => { reads++; return orders; });
  ui.board._view = 'routing';
  ui.tick();
  await flush();
  assert.equal(reads, 1);
  assert.equal(ui.renders(), 0);
  ui.doc.hidden = true;
  ui.listeners.visibilitychange();
  assert.equal(ui.timers.size, 0);
  ui.board._view = 'kanban';
  ui.doc.hidden = false;
  ui.listeners.visibilitychange();
  await flush();
  assert.equal(reads, 2);
  assert.equal(ui.timers.size, 1);
});

test('Production auto-sync keeps last good cards on failure; only manual failure shows a toast', async () => {
  let fail = false;
  const orders = [order('1', 'Ana')];
  const ui = await bootRefresh(async () => {
    if (fail) throw new Error('offline');
    return orders;
  });
  fail = true;
  ui.tick();
  await flush();
  assert.equal(ui.board._orders[0].clienteNome, 'Ana');
  assert.equal(ui.renders(), 0);
  assert.match(ui.status.textContent, /Sem atualização/);
  assert.deepEqual(ui.toasts, []);
  await ui.listeners.click();
  assert.match(ui.toasts[0], /últimos pedidos exibidos foram mantidos/);
  fail = false;
  ui.tick();
  await flush();
  assert.match(ui.status.textContent, /Sincronizado às/);
});

test('Production auto-sync ignores an older list response after an order status action', async () => {
  let reads = 0;
  const stale = deferred();
  const write = deferred();
  const originalOrder = order('1', 'Ana');
  const ui = await bootRefresh(() => ++reads === 1 ? [originalOrder] : stale.promise, () => write.promise);
  ui.tick();
  await flush();
  assert.equal(reads, 2);
  const advance = ui.board._avancar('1');
  ui.tick();
  await flush();
  assert.equal(reads, 2);
  write.resolve({ ...originalOrder, status: 'Em Produção' });
  await advance;
  stale.resolve([originalOrder]);
  await flush();
  assert.equal(ui.board._orders[0].status, 'Em Produção');
  assert.equal(ui.renders(), 0, 'stale response should not touch the columns');
});


test('new orders alert only after initial load; old active orders and origin/payment remain visible', async () => {
  const createdAt = new Date(Date.now() - 11 * 60000).toISOString();
  const initial = { ...order('1', 'Ana'), createdAt, source: 'WhatsApp', paymentMethod: 'Pix' };
  let orders = [initial];
  const ui = await bootRefresh(async () => orders);
  assert.match(ui.alerts.textContent, /1 pedido precisa de atenção/);
  assert.doesNotMatch(ui.alerts.textContent, /novo pedido/);
  assert.match(ui.root.innerHTML, /Origem: WhatsApp · Pagamento: Pix/);
  assert.match(ui.root.innerHTML, /Atenção · 11min/);
  orders = [...orders, order('2', 'Bia')];
  await ui.listeners.click();
  assert.match(ui.alerts.textContent, /1 novo pedido aguardando análise/);
  orders = [initial, order('2', 'Bia', 'Em Produção')];
  await ui.listeners.click();
  assert.doesNotMatch(ui.alerts.textContent, /novo pedido/);
});

test('future scheduled orders do not get late flags; underway stages count from last update', () => {
  const board = loadBoard();
  const now = Date.parse('2026-12-13T14:00:00Z');
  const timestamp = minutesAgo => new Date(now - minutesAgo * 60000).toISOString();
  const scheduled = board._timing({ status:'Novo', dataCriacao:timestamp(60), agendadoPara:timestamp(-30) }, now);
  assert.equal(scheduled.label, 'Agendado');
  assert.equal(scheduled.urgent, false);
  assert.equal(board._timing({status:'Em Produção',dataCriacao:timestamp(90),dataAtualizacao:timestamp(4)},now).urgent, false);
  assert.equal(board._timing({status:'Em Produção',dataCriacao:timestamp(90),dataAtualizacao:timestamp(30)},now).urgent, true);
});
