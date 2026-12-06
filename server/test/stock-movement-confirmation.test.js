import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../js/modules/estoque.js', import.meta.url), 'utf8');

function setup(api) {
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
