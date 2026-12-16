import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../js/modules/compras.js', import.meta.url), 'utf8');

function fixture(suppliers = []) {
  let modal;
  const notices = [];
  const submitted = [];
  let input;
  let results;
  const container = {
    set innerHTML(value) {
      input = { dataset: { cmpItItem: '0' }, value: '', handlers: {}, setAttribute() {}, addEventListener(type, fn) { this.handlers[type] = fn; } };
      results = { hidden: true, handlers: {}, set innerHTML(value) { this.html = value; }, querySelectorAll() { return [{ dataset: { cmpResultado: '0' }, addEventListener(type, fn) { results.handlers[type] = fn; } }]; } };
    },
    querySelectorAll(selector) { return selector === '[data-cmp-it-item]' ? [input] : []; },
    querySelector() { return null; },
  };
  const fields = {
    'cmp-forn': { value: '' },
    'cmp-data': { value: '2026-12-16' },
    'cmp-pgto': { value: '' },
    'cmp-obs': { value: '' },
    'cmp-itens': container,
  };
  const context = vm.createContext({
    console,
    document: { getElementById: id => id === 'cmp-resultados-0' ? results : fields[id] },
    setTimeout: callback => callback(),
    Utils: { escapeHtml: String },
    API: { createServerPurchase: async purchase => { submitted.push(purchase); return { id: 'created' }; } },
    UI: { openModal: options => { modal = options; }, closeModal: () => {}, toast: (message, type) => notices.push({ message, type }) },
  });
  const module = vm.runInContext(`${source}\nComprasModule`, context);
  module._serverMode = true;
  module._fornecedores = suppliers;
  module._ingredientes = [{ id: 'rice', nome: 'Arroz', unidade: 'un', custoUnitario: 4.89, ativo: true }];
  module._produtos = [];
  module._compras = [];
  module._render = () => {};
  module._bindEvents = () => {};
  module._abrirModalNovaCompra();
  input.value = 'arroz';
  input.handlers.input();
  results.handlers.click();
  return { modal, fields, submitted, notices };
}

test('cria compra sem fornecedor cadastrado com item e preço', async () => {
  const f = fixture();
  await f.modal.onConfirm();
  assert.equal(f.submitted.length, 1);
  assert.equal(f.submitted[0].fornecedorId, null);
  assert.equal(f.submitted[0].fornecedorNome, 'Fornecedor não informado');
  assert.equal(f.submitted[0].itens[0].ingredienteId, 'rice');
  assert.equal(f.submitted[0].itens[0].custoUnitario, 4.89);
});

test('aceita fornecedor digitado e vincula fornecedor existente', async () => {
  const f = fixture([{ id: 'supplier-1', nome: 'Mercado', ativo: true }]);
  f.fields['cmp-forn'].value = 'mercado';
  await f.modal.onConfirm();
  assert.equal(f.submitted[0].fornecedorId, 'supplier-1');
  assert.equal(f.submitted[0].fornecedorNome, 'Mercado');
  f.fields['cmp-forn'].value = 'Outro fornecedor';
  await f.modal.onConfirm();
  assert.equal(f.submitted[1].fornecedorId, null);
  assert.equal(f.submitted[1].fornecedorNome, 'Outro fornecedor');
});
