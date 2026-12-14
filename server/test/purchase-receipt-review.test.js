import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../js/modules/compras.js', import.meta.url), 'utf8');
const sample = [
  { nome:'Batata inglesa', quantidade:2.5, unidade:'kg', custoUnitario:4, ingredienteId:'batata' },
  { nome:'Item pessoal', quantidade:1, unidade:'un', custoUnitario:3, ingredienteId:'' },
  { nome:'Muçarela', quantidade:0.5, unidade:'kg', custoUnitario:40, ingredienteId:'queijo' },
];

function prepare(server = false) {
  let modal, onClick, payload, saved = [];
  const notices=[];
  const rows=sample.map((item, idx)=>{
    const fields={nome:item.nome,qty:item.quantidade,un:item.unidade,cu:item.custoUnitario,ing:item.ingredienteId};
    const row={
      fields,
      remove:()=>rows.splice(rows.indexOf(row),1),
      querySelector(selector) {
        const match=selector.match(/^\[data-ocr-(\w+)(?:="(\d+)")?\]$/);
        assert.ok(match,selector);
        return (match[2]===undefined || +match[2]===idx) ? {value:String(fields[match[1]])} : null;
      },
    };
    return row;
  });
  const tbody={querySelectorAll:()=>rows,addEventListener:(event,listener)=>{assert.equal(event,'click');onClick=listener;}};
  const ctx=vm.createContext({
    document:{getElementById:id=>id==='ocr-tbody'?tbody:null},
    setTimeout:run=>run(),
    Utils:{escapeHtml:s=>s,currency:String},
    UI:{openModal:m=>modal=m,toast:(...a)=>notices.push(a)},
    Stores:{compras:{get:()=>saved,set:next=>saved=next},ingredientes:{get:()=>[]},fornecedores:{get:()=>[]}},
    API:{createServerPurchase:async p=>{payload=p;return p;}},
  });
  const compras=vm.runInContext(source+'\nComprasModule;',ctx);
  compras._serverMode=server;
  compras._render=()=>{}; compras._bindEvents=()=>{};
  compras._mostrarRevisaoCupom(sample,33);
  const remove=i=>{const row=rows[i];onClick({target:{closest:s=>s==='[data-ocr-del]'?{closest:()=>row}:null}});};
  return {rows,remove,notices,save:()=>modal.onConfirm(),draft:()=>saved[0],payload:()=>payload};
}
for (const [name,index] of [['primeira',0],['do meio',1],['última',2]]) {
  test(`excluir a linha ${name} mantém os itens visíveis e seu total no rascunho`,()=>{
    const f=prepare();
    f.remove(index);
    f.save();
    const expected=sample.filter((_,i)=>i!==index).map(x=>({...x,subtotal:x.quantidade*x.custoUnitario}));
    const draft=f.draft();
    assert.equal(draft?.status,'Rascunho');
    assert.deepEqual(Array.from(draft.itens,x=>({...x})),expected);
    assert.equal(draft.total,expected.reduce((s,x)=>s+x.subtotal,0));
  });
}
test('payload de servidor mantém mudanças manuais da linha restante após excluir a do meio',()=>{
  const f=prepare(true);
  f.remove(1);
  Object.assign(f.rows[1].fields,{nome:'Muçarela revisada',qty:.75,cu:44,ing:'queijo-novo'});
  f.save();
  assert.equal(f.payload().status,'Rascunho');
  assert.deepEqual(Array.from(f.payload().itens,x=>({...x})),[
    {...sample[0],subtotal:10},
    {nome:'Muçarela revisada',quantidade:.75,unidade:'kg',custoUnitario:44,ingredienteId:'queijo-novo',subtotal:33},
  ]);
});
test('excluir todas as linhas não gera rascunho vazio',()=>{
  const f=prepare();
  while(f.rows.length) f.remove(0);
  f.save();
  assert.equal(f.draft(),undefined);
  assert.match(f.notices[0][0],/Nenhum item válido/);
});
