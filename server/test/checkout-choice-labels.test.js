import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {priceOrderItems} from '../src/services/order-pricing.js';

const acai={id:'p-aca001',name:'Batidinha de Açaí',category:'Bebidas',sale_price:15,current_stock:10,
  option_groups:[{key:'flavor',type:'radio',required:true,options:[
    {value:'natural',label:'Tradicional'},{value:'morango',label:'Creme de Ninho'},
    {value:'opcao4',label:'Creme de Morango'},
  ]}]};
const potato={id:'p-br004',name:'A Coroa',category:'Batatas Recheadas',sale_price:29.5,current_stock:2,
  option_groups:[{key:'gift',type:'radio',options:[{value:'sem-pacoca',label:'Sem paçoca, obrigado'}]}]};
const db=(products)=>({query:async(_sql,[ids])=>({rows:products.filter(p=>ids.includes(p.id))})});
const item=(productId,options)=>({productId,quantity:1,options});
const client=(path,name)=>vm.runInNewContext(fs.readFileSync(new URL('../../'+path,import.meta.url),'utf8')+'\n'+name,
  {document:{addEventListener(){}},Utils:{escapeHtml:String}});

test('os rótulos do ERP chegam a produção e comanda sem trocar os códigos da batidinha',async()=>{
  const quote=await priceOrderItems(db([acai,potato]),[item(acai.id,{flavor:'morango'}),item(acai.id,{flavor:'opcao4'}),item(potato.id,{gift:'sem-pacoca'})]);
  assert.equal(quote.subtotal,59.5);
  const [ninho,morango,coroa]=quote.items.map(x=>x.options);
  assert.equal(ninho.flavor,'morango');
  assert.equal(morango.flavor,'opcao4');
  const print=client('js/order-print.js','OrderPrinter');
  const kitchen=client('js/modules/producao.js','ProducaoModule');
  assert.equal(print.optionSummary(ninho),'Creme de Ninho');
  assert.equal(print.optionSummary(morango),'Creme de Morango');
  assert.match(kitchen._renderItem({qty:1,nome:acai.name,options:ninho}),/Sabor: Creme de Ninho/);
  assert.equal(print.optionSummary(coroa),'Sem paçoca, obrigado');
  assert.equal(print.optionSummary({flavor:'natural'}),'natural','não reinterpreta pedidos antigos');
});
test('cardápio mostra rótulo do ERP nos resumos sem adivinhar pelo código interno',()=>{
  const ui=client('js/cardapio.js','Cardapio');ui.escape=String;
  assert.equal(ui.optionSummary({flavor:'natural'},acai),' · Tradicional');
  assert.equal(ui.optionSummary({flavor:'morango'},acai),' · Creme de Ninho');
  assert.equal(ui.optionSummary({flavor:'opcao4'},acai),' · Creme de Morango');
  assert.equal(ui.optionSummary({gift:'sem-pacoca'},potato),' · Sem paçoca, obrigado');
  assert.equal(ui.optionSummary({flavor:'natural'},{id:'p-drk001'}),' · Limão');
});
test('quatro sabores da batidinha sem grupos têm os mesmos códigos no site e servidor, sem complementos',async()=>{
  const noGroups={...acai,option_groups:[]};
  const ui=client('js/cardapio.js','Cardapio');
  const choices=ui.customizationConfig(noGroups).groups[0].options;
  assert.equal(choices.length,4);
  for(const [key,label] of choices){
    const order=await priceOrderItems(db([noGroups]),[item(acai.id,{flavor:key})]);
    assert.equal(order.items[0].options._labels.flavor,label);
    assert.equal(order.subtotal,15);
  }
  const invalid=await priceOrderItems(db([noGroups]),[item(acai.id,{flavor:'tradicional',complement:['granola']})]);
  assert.equal(invalid.error,'product_options_invalid');
});
