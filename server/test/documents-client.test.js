import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const frontend = readFileSync(new URL('../../js/modules/documentos.js', import.meta.url), 'utf8');

function fixture(documents = []) {
  const list = { innerHTML: '' };
  const listeners = {};
  const search = { addEventListener(type, handler) { listeners[type] = handler; } };
  const category = { addEventListener(type, handler) { listeners[type] = handler; } };
  const root = { innerHTML: '', querySelector(selector) { return selector === '#doc-busca' ? search : category; } };
  const document = { getElementById(id) { return { 'doc-list': list, 'documentos-content': root }[id]; } };
  const context = { document, API: { isServerMode: () => false }, Stores: { documentos: { get: () => documents } }, CATS_DOCUMENTO: ['Fiscal','Manual'], Utils: { escapeHtml: String, formatShortDate: String } };
  const module = vm.runInNewContext(frontend + '\nDocumentosModule;', context);
  return { module, listeners, root, list };
}

test('search and category filter update results without replacing the search toolbar', () => {
  const { module, listeners, root, list } = fixture([
    {id:'doc-1',titulo:'Guia de caixa',categoria:'Manual',data:''},
    {id:'doc-2',titulo:'Nota de caixa',categoria:'Fiscal',data:''},
    {id:'doc-3',titulo:'Contrato',categoria:'Fiscal',data:''},
  ]);
  module._render(); module._bindEvents(); root.innerHTML = 'preserved toolbar';
  listeners.input({target:{value:'cai'}}); listeners.input({target:{value:'caixa'}});
  assert.equal(root.innerHTML, 'preserved toolbar');
  assert.match(list.innerHTML, /Guia de caixa/);
  assert.match(list.innerHTML, /Nota de caixa/);
  assert.doesNotMatch(list.innerHTML, /Contrato/);
  listeners.change({target:{value:'Fiscal'}});
  assert.equal(root.innerHTML, 'preserved toolbar');
  assert.match(list.innerHTML, /Nota de caixa/);
  assert.doesNotMatch(list.innerHTML, /Guia de caixa/);
});

test('expires on the Sao Paulo calendar, including the UTC midnight boundary', () => {
  const { module } = fixture();
  assert.deepEqual({...module._dateWindow(new Date('2026-12-07T01:45:00Z'),7)}, {today:'2026-12-06',end:'2026-12-13'});
  assert.deepEqual({...module._dateWindow(new Date('2026-12-07T03:00:00Z'),30)}, {today:'2026-12-07',end:'2027-01-06'});
  const doc = {id:'doc-9',titulo:'Alvará',categoria:'Fiscal',data:'2026-12-06'};
  assert.doesNotMatch(module._card(doc, '2026-12-06', '2026-12-13'), /VENCIDO/);
  assert.match(module._card(doc, '2026-12-07', '2026-12-14'), /VENCIDO/);
});