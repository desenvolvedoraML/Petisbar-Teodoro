import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const readFrontend = name => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
const source = readFrontend('js/modules/producao.js');
const utils = readFrontend('js/utils.js');
const loadBoard = (context = {}) => runInNewContext(`${utils}\n${source}\nProducaoModule;`, context);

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
  assert.match(page, /pedidos\.css\?v=20261206-1/);
  assert.match(page, /modules\/producao\.js\?v=20261206-1/);
});
