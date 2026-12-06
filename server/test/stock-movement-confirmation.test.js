import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';

const source = readFileSync(new URL('../../js/modules/estoque.js', import.meta.url), 'utf8');

function setup(api, persisted = new Map()) {
  const input = {
    'mov-tipo': { value: 'entrada' },
    'mov-ing': { value: 'ing-teste' },
    'mov-qty': { value: '2' },
    'mov-un': { value: 'kg' },
    'mov-motivo': { value: '' },
    'mov-data': { value: '2026-12-06' },
  };
  const notices = [];
  let closed = 0;
  const context = vm.createContext({
    API: api,
    crypto: webcrypto,
    TextEncoder,
    sessionStorage: { getItem: key => persisted.get(key), setItem: (key, value) => persisted.set(key, value), removeItem: key => persisted.delete(key) },
    UI: { toast: (message, kind) => notices.push({ message, kind }), closeModal: () => ++closed },
    document: { getElementById: id => input[id] },
  });
  const stock = vm.runInContext(source + '\nEstoqueModule;', context);
  stock._serverMode = true;
  stock._render = () => {};
  stock._bindEvents = () => {};
  return { stock, notices, get closed() { return closed; } };
}

test('movimento salvo continua confirmado se a releitura de estoque falhar', async () => {
  const movement = { id: 'mov-um', unidade: 'kg' };
  const fixture = setup({
    createServerStockMovement: async () => movement,
    getServerIngredients: async () => { throw new Error('offline'); },
    getServerStockMovements: async () => [],
  });
  await fixture.stock._registrarMovimentacao();
  assert.equal(fixture.closed, 1);
  assert.equal(fixture.stock._movimentacoes[0]?.id, movement.id);
  assert.ok(fixture.notices.some(({ kind }) => kind === 'success'));
  assert.ok(fixture.notices.some(({ message }) => message.includes('Atualize a página')));
  assert.ok(!fixture.notices.some(({ kind }) => kind === 'danger'));
});

test('duas confirmações rápidas não repetem a entrada no estoque', async () => {
  let writes = 0;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const fixture = setup({
    createServerStockMovement: async () => { writes += 1; return pending; },
    getServerIngredients: async () => [],
    getServerStockMovements: async () => [],
  });
  const first = fixture.stock._registrarMovimentacao();
  const second = fixture.stock._registrarMovimentacao();
  release({ id: 'mov-um', unidade: 'kg' });
  await Promise.all([first, second]);
  assert.equal(writes, 1);
  assert.equal(fixture.closed, 1);
});

test('rejeição do servidor mantém formulário aberto e explica saldo reservado', async () => {
  const fixture = setup({
    createServerStockMovement: async () => { throw Object.assign(new Error('sem saldo'), { code: 'insufficient_stock' }); },
  });
  await fixture.stock._registrarMovimentacao();
  assert.equal(fixture.closed, 0);
  assert.ok(fixture.notices.some(({ message }) => message.includes('reservadas')));
});

test('resposta perdida reaproveita a mesma chave após recarregar, mas novo lançamento recebe outra', async () => {
  const keys = [], persisted = new Map();
  const api = {
    currentUser: { id: 'usuario-teste' },
    createServerStockMovement: async entry => {
      keys.push(entry.requestKey);
      if (keys.length === 1) throw new TypeError('failed to fetch');
      return { id: 'mov-' + keys.length, unidade: 'kg' };
    },
    getServerIngredients: async () => [],
    getServerStockMovements: async () => [],
  };
  const first = setup(api, persisted);
  await first.stock._registrarMovimentacao();
  assert.equal(first.closed, 0);
  assert.ok(first.notices.some(({ message }) => message.includes('sem alterar os campos')));
  const reloaded = setup(api, persisted);
  await reloaded.stock._registrarMovimentacao();
  assert.equal(reloaded.closed, 1);
  await reloaded.stock._registrarMovimentacao();
  assert.match(keys[0], /^[0-9a-f-]{36}$/);
  assert.equal(keys[1], keys[0]);
  assert.notEqual(keys[2], keys[1]);
  assert.equal(persisted.size,0);
});
