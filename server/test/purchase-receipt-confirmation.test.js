import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../js/modules/compras.js', import.meta.url), 'utf8');

function fixture(purchase, api) {
  const notices=[];
  const context=vm.createContext({API: api, UI: {toast:(message,kind)=>notices.push({message,kind})}});
  const compras=vm.runInContext(source+'\nComprasModule;', context);
  compras._serverMode=true;
  compras._compras=[purchase];
  let rendered=0;
  compras._render=()=>{rendered+=1;};
  compras._bindEvents=()=>{};
  return { compras, notices, get rendered(){return rendered;} };
}

test('recebimento confirmado continua visível se a consulta de insumos falhar', async()=>{
  const purchase={id:'compra',status:'Pedido',tipo:'manual'};
  const state=fixture(purchase,{
    updateServerPurchaseStatus:async (id,status)=>{assert.equal(id,purchase.id);return {...purchase,status};},
    getServerIngredients:async()=>{throw new Error('offline');},
    getServerFinanceEntries:async()=>[],
  });
  await state.compras._executarAcao('compra','receber');
  assert.equal(state.compras._compras[0].status,'Recebido');
  assert.ok(state.rendered > 0);
  assert.ok(state.notices.some(x=>x.kind==='success'));
  assert.ok(state.notices.some(x=>x.kind==='warning'));
  assert.ok(!state.notices.some(x=>x.kind==='danger'));
});

test('aprovação de NF importada mantém fluxo de recebimento e feedback de unidade', async()=>{
  const purchase={id:'nf',status:'Rascunho',tipo:'automatico',notaFiscal:'TESTE'};
  const state=fixture(purchase,{
    updateServerPurchaseStatus:async (id,status)=>{
      assert.equal(id,purchase.id);
      assert.equal(status,'Recebido');
      throw Object.assign(new Error('Revise o peso da embalagem.'),{code:'incompatible_units'});
    },
  });
  await state.compras._executarAcao('nf','aprovar');
  assert.equal(state.compras._compras[0].status,'Rascunho');
  assert.deepEqual(state.notices,[{message:'Revise o peso da embalagem.',kind:'danger'}]);
});
