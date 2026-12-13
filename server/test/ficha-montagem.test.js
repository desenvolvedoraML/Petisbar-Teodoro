import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const read=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
const feature=vm.runInNewContext(read('js/modules/ficha-montagem.js')+'\nFichaMontagem');
test('montagem da batata mantém a quantidade e a unidade da ficha e detecta dados faltantes',()=>{
  assert.equal(feature.potatoes('Batatas Recheadas'),true);
  assert.equal(feature.potatoes('Bebidas'),false);
  const ingredients=[{id:'pot',nome:'Pote kraft 500 ml'},{id:'q',nome:'Queijo'}];
  const recipes=[{id:'b',name:'Batata amassada'}];
  const rows=feature.resolve([
    {preparacaoId:'b',quantidade:225.5,unidade:'g'}, {ingredienteId:'pot',quantidade:1,unidade:'un'},
    {ingredienteId:'q',quantidade:0,unidade:'g'}, {ingredienteId:'desconhecido',quantidade:3,unidade:'g'},
  ],ingredients,recipes);
  assert.deepEqual(Array.from(rows,r=>[r.type,r.quantity,r.valid]),[
    ['base','225,5 g',true],['kit','1 un',true],['layer','Quantidade não informada',false],['layer','3 g',false],
  ]);
});
test('PNG honra a ordem selecionada, sem custos, e mantém o rodapé fora da última camada',()=>{
  const labels=[];
  const c=new Proxy({fillText:(...args)=>labels.push(args)},{get:(obj,prop)=>obj[prop]??(()=>{}),set:(obj,prop,v)=>(obj[prop]=v,true)});
  const canvas={getContext:()=>c};
  const rows=Array.from({length:8},(_,i)=>({name:'Camada '+i,quantity:i+' g',type:i===0?'base':'layer'}));
  feature.render(canvas,'Exemplo',rows,'Pote kraft 500 ml');
  assert.equal(canvas.width,1240);
  assert.deepEqual(labels.map(a=>a[0]).filter(s=>/^Camada /.test(s)),rows.map(r=>r.name));
  assert.equal(labels.some(a=>a[0].includes('R$')),false);
  assert.ok(labels.find(a=>a[0].startsWith('Uso interno'))[2]>236+102*7+94);
});
test('página inclui o módulo antes da ficha e exportação abre sem chamada de salvamento',()=>{
  const html=read('pages/produtos.html'), page=read('js/modules/fichas.js');
  assert.ok(html.indexOf('ficha-montagem.js')>=0 && html.indexOf('ficha-montagem.js')<html.indexOf('modules/fichas.js'));
  assert.match(page,/FichaMontagem\.open\(produto, FichaMontagem\.resolve\(ficha\.itens/);
  assert.match(read('js/modules/ficha-montagem.js'),/\},'image\/png'\)/);
  assert.doesNotMatch(read('js/modules/ficha-montagem.js'),/\b(fetch|localStorage|API)\b/);
});
