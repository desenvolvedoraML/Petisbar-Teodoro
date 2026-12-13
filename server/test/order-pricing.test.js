import test from 'node:test';
import assert from 'node:assert/strict';
import { priceOrderItems, pricesMatch, roundMoney, stockAllowsOrder } from '../src/services/order-pricing.js';

test('modo de testes permite estoque zero sem alterar a regra normal', () => {
  const items = [{ productId: 'food', currentStock: '0', quantity: 1 }];
  assert.equal(stockAllowsOrder(items), false);
  assert.equal(stockAllowsOrder(items, true), true);
  assert.equal(stockAllowsOrder([{ currentStock: '2', quantity: 3 }]), false);
  assert.equal(stockAllowsOrder([{ currentStock: '2', quantity: 2 }]), true);
});

test('estoque de opções usa a variante quando configurada para substituir e soma adicionais',()=>{
  const item={productId:'base',currentStock:0,quantity:1,options:{_stockEffects:[
    {productId:'variant',mode:'replace',currentStock:2},
    {productId:'soda',mode:'add',currentStock:1},
  ]}};
  assert.equal(stockAllowsOrder([item]),true);
  assert.equal(stockAllowsOrder([{...item,options:{_stockEffects:[...item.options._stockEffects,{productId:'soda2',mode:'add',currentStock:0}]}}]),false);
  assert.equal(stockAllowsOrder([{...item,options:{_stockEffects:[{productId:'variant',mode:'replace',currentStock:null}]}}]),true);
});

test('recalcula preços no servidor e preserva somente opções permitidas', async () => {
  const client = {
    async query(sql, params) {
      assert.match(sql, /FROM products/);
      assert.deepEqual(params, [['drink', 'food']]);
      return { rows: [
        { id: 'drink', name: 'Drink', category: 'Drinks', sale_price: '12.50', current_stock: null },
        { id: 'food', name: 'Petisco', category: 'Petiscos', sale_price: '20.00', current_stock: '5' },
      ] };
    },
  };
  const priced = await priceOrderItems(client, [
    { productId: 'drink', quantity: 2, options: { note: 'sem açúcar' } },
    { productId: 'food', quantity: 1, options: { flavoredIce: true } },
  ]);
  assert.equal(priced.subtotal, 45);
  assert.equal(priced.items[0].subtotal, 25);
  assert.equal(priced.items[0].options.note, 'sem açúcar');
  assert.equal(priced.items[1].options.flavoredIce, false);
});

test('usa o preço cadastrado no ERP tanto na entrega quanto na retirada', async()=>{
  const client={async query(sql){return{rows:sql.includes('active=true')?[{id:'food',name:'Petisco',category:'Petiscos',sale_price:'20.00',current_stock:5}]:[]}}};
  const item=[{productId:'food',quantity:1,options:{}}];
  const pickup=await priceOrderItems(client,item,{fulfillmentType:'retirada'});
  const delivery=await priceOrderItems(client,item,{fulfillmentType:'entrega'});
  assert.equal(pickup.items[0].unitPrice,20);
  assert.equal(delivery.items[0].unitPrice,20);
  assert.equal(delivery.subtotal,20);
});

test('retorna nulo quando algum produto não está disponível', async () => {
  const client = { query: async () => ({ rows: [] }) };
  assert.equal(await priceOrderItems(client, [{ productId: 'missing', quantity: 1 }]), null);
  assert.equal(roundMoney(10.005), 10.01);
});

test('recusa preço antigo e aceita o preço atual do banco', () => {
  const priced = { items: [{ unitPrice: 21.9 }] };
  assert.equal(pricesMatch([{ expectedUnitPrice: 21.9 }], priced), true);
  assert.equal(pricesMatch([{ expectedUnitPrice: 19.9 }], priced), false);
  assert.equal(pricesMatch([{ productId: 'legado' }], priced), false);
});

test('preço da variante e bebida acompanha o cadastro de produtos', async () => {
  const calls = [];
  const client = { async query(sql, params) {
    calls.push({ sql, params });
    if (sql.includes('active=true')) return { rows: [{ id: 'p-pet002', name: 'Batata', category: 'Petiscos', sale_price: '27.90', current_stock: 2 }] };
    if (sql.includes('ORDER BY id FOR UPDATE')) return {rows:[]};
    return { rows: [
      { id: 'p-pet007', sale_price: '42.00' },
      { id: 'p-ref005', sale_price: '7.50' },
    ] };
  } };
  const priced = await priceOrderItems(client, [{ productId: 'p-pet002', quantity: 1, options: { size: 'G', drink: 'coca-cola' } }], { lock: true });
  assert.equal(priced.items[0].unitPrice, 49.5);
  assert.deepEqual(calls[3].params, [['p-pet007', 'p-ref005']]);
  assert.equal(pricesMatch([{ expectedUnitPrice: 45.9 }], priced), false);
  assert.equal(pricesMatch([{ expectedUnitPrice: 49.5 }], priced), true);
});

test('Batata Frita usa preço P do item e preço G do SKU histórico', async () => {
  const calls = [];
  const client = { async query(sql, params) {
    calls.push(params);
    return sql.includes('active=true')
      ? { rows: [{ id: 'p-pet001', name: 'Batata Frita', category: 'Petiscos', sale_price: '17.90', current_stock: 0 }] }
      : sql.includes('ORDER BY id FOR UPDATE') ? {rows:[]}
      : { rows: [{ id: 'p-pet006', sale_price: '26.50' }] };
  } };
  const priced = await priceOrderItems(client, [
    { productId: 'p-pet001', quantity: 1, options: { size: 'P' } },
    { productId: 'p-pet001', quantity: 1, options: { size: 'G' } },
  ], { lock: true });
  assert.deepEqual(priced.items.map(item => item.unitPrice), [17.9, 26.5]);
  assert.deepEqual(calls[3], [['p-pet006']]);
  assert.equal(pricesMatch([{ expectedUnitPrice: 17.9 }, { expectedUnitPrice: 24.9 }], priced), false);
  assert.equal(pricesMatch([{ expectedUnitPrice: 17.9 }, { expectedUnitPrice: 26.5 }], priced), true);
});

test('Batata Frita G falha fechada sem cadastro de preço', async () => {
  const client = { async query(sql) {
    return sql.includes('active=true')
      ? { rows: [{ id: 'p-pet001', name: 'Batata Frita', category: 'Petiscos', sale_price: '17.90', current_stock: 0 }] }
      : { rows: [] };
  } };
  assert.equal(await priceOrderItems(client, [{ productId: 'p-pet001', quantity: 1, options: { size: 'G' } }]), null);
});

test('Caipirinha usa o preço cadastrado de cada sabor', async () => {
  const client = { async query(sql, params) {
    return sql.includes('active=true')
      ? { rows: [{ id: 'p-drk001', name: 'Caipirinha', category: 'Drinks', sale_price: '15.90', current_stock: null }] }
      : { rows: [
        { id: 'p-drk002', sale_price: '16.90' },
        { id: 'p-drk003', sale_price: '18.50' },
      ] };
  } };
  const requested = [
    { productId: 'p-drk001', quantity: 1, options: { flavor: 'natural' } },
    { productId: 'p-drk001', quantity: 1, options: { flavor: 'morango' } },
    { productId: 'p-drk001', quantity: 1, options: { flavor: 'maracuja' } },
  ];
  const priced = await priceOrderItems(client, requested, { lock: true });
  assert.deepEqual(priced.items.map(item => item.unitPrice), [15.9, 16.9, 18.5]);
  assert.deepEqual(priced.items.map(item => item.name), ['Caipirinha Limão', 'Caipirinha Morango', 'Caipirinha Maracujá']);
  assert.equal(pricesMatch(requested.map((item, index) => ({ ...item, expectedUnitPrice: [15.9, 16.9, 17.9][index] })), priced), false);
});

test('opções configuráveis usam preços canônicos e preservam o efeito de estoque no snapshot',async()=>{
  const groups=[{key:'size',label:'Tamanho',type:'radio',required:true,options:[
    {value:'P',label:'Pequena',priceMode:'base',stockMode:'none'},
    {value:'G',label:'Grande',priceMode:'replace',stockMode:'replace',priceProductId:'variant'},
  ]},{key:'drink',label:'Bebida',type:'radio',required:false,options:[
    {value:'none',label:'Sem bebida',priceMode:'base',stockMode:'none'},
    {value:'soda',label:'Refrigerante',priceMode:'add',stockMode:'add',priceProductId:'soda'},
  ]}];
  const client={async query(sql,params){if(sql.includes('active=true'))return {rows:[{id:'base',name:'Produto',category:'Petiscos',sale_price:'10.00',current_stock:null,option_groups:groups}]};return {rows:[{id:'soda',sale_price:'4.00',current_stock:6},{id:'variant',sale_price:'15.00',current_stock:null}].filter(row=>params[0].includes(row.id))}}};
  const priced=await priceOrderItems(client,[{productId:'base',quantity:1,options:{size:'G',drink:'soda'}}]);
  assert.equal(priced.items[0].unitPrice,19);
  assert.deepEqual(priced.items[0].options._stockEffects,[{productId:'variant',mode:'replace',currentStock:null},{productId:'soda',mode:'add',currentStock:6}]);
  assert.equal(pricesMatch([{productId:'base',expectedUnitPrice:19,options:{size:'G',drink:'soda'}}],priced),true);
});

test('whisky do copão só pode ser escolhido para retirada, inclusive com opção configurada no ERP',async()=>{
  const groups=[{key:'beverage',label:'Escolha a bebida',type:'radio',required:true,options:[
    {value:'vodka',label:'Vodka',priceMode:'base',stockMode:'none'},
    {value:'whisky',label:'Whisky',priceMode:'base',stockMode:'none',fulfillmentType:'retirada'},
  ]}];
  const client={async query(sql){return sql.includes('active=true')
    ?{rows:[{id:'p-drk010',name:'Copão',category:'Drinks',sale_price:'30.00',current_stock:5,option_groups:groups}]}
    :{rows:[]};}};
  const item=[{productId:'p-drk010',quantity:1,options:{beverage:'whisky'}}];
  assert.deepEqual(await priceOrderItems(client,item,{fulfillmentType:'entrega'}),{error:'product_unavailable_for_fulfillment'});
  const pickup=await priceOrderItems(client,item,{fulfillmentType:'retirada'});
  assert.equal(pickup.items[0].unitPrice,30);
  const explicitlyAvailable={...groups[0],options:groups[0].options.map(option=>option.value==='whisky'?{...option,fulfillmentType:null}:option)};
  const updatedClient={async query(sql){return sql.includes('active=true')
    ?{rows:[{id:'p-drk010',name:'Copão',category:'Drinks',sale_price:'30.00',current_stock:5,option_groups:[explicitlyAvailable]}]}
    :{rows:[]};}};
  assert.deepEqual(await priceOrderItems(updatedClient,item,{fulfillmentType:'entrega'}),{error:'product_unavailable_for_fulfillment'});
});

test('whisky do copão continua restrito em cadastros antigos sem grupos de opções',async()=>{
  const client={async query(sql,params){return sql.includes('active=true')
    ?{rows:[{id:'p-drk011',name:'Copão 500 ml',category:'Drinks',sale_price:'10.00',current_stock:5,option_groups:[]}]}
    :{rows:[{id:'p-drk014',sale_price:'17.90',current_stock:null}].filter(row=>params[0].includes(row.id))};}};
  const item=[{productId:'p-drk011',quantity:1,options:{beverage:'whisky',iceFlavor:'morango'}}];
  assert.deepEqual(await priceOrderItems(client,item,{fulfillmentType:'entrega'}),{error:'product_unavailable_for_fulfillment'});
  const pickup=await priceOrderItems(client,item,{fulfillmentType:'retirada'});
  assert.equal(pickup.items[0].unitPrice,17.9);
});

test('copão só 500ml: Casa R$ 10, Smirnoff/Gin R$ 14,90 e Whisky R$ 17,90 na retirada, recusado na entrega',async()=>{
  const client={async query(sql,params){return sql.includes('active=true')
    ?{rows:[{id:'p-drk010',name:'Copão',category:'Drinks',sale_price:'19.90',current_stock:5,option_groups:[]}]}
    :{rows:[{id:'p-drk012',sale_price:'10.00',current_stock:null},{id:'p-drk013',sale_price:'14.90',current_stock:null},{id:'p-drk014',sale_price:'17.90',current_stock:null},{id:'p-drk015',sale_price:'14.90',current_stock:null}].filter(row=>params[0].includes(row.id))};}};
  for(const [beverage,iceFlavor,price] of [['casa','coco',10],['smirnoff','maracuja',14.9],['whisky','morango',17.9],['gin','coco',14.9]]){
    const item=[{productId:'p-drk010',quantity:1,options:{beverage,iceFlavor}}];
    assert.deepEqual(await priceOrderItems(client,item,{fulfillmentType:'entrega'}),{error:'product_unavailable_for_fulfillment'});
    const pickup=await priceOrderItems(client,item,{fulfillmentType:'retirada'});
    assert.equal(pickup.items[0].unitPrice,price);
  }
  assert.deepEqual(await priceOrderItems(client,[{productId:'p-drk010',quantity:1,options:{size:'300ml',beverage:'casa',iceFlavor:'coco'}}],{fulfillmentType:'retirada'}),{error:'product_options_invalid'});
});

test('Caipirinha não aceita preço ausente para sabor adicional', async () => {
  const client = { async query(sql) {
    return sql.includes('active=true')
      ? { rows: [{ id: 'p-drk001', name: 'Caipirinha', category: 'Drinks', sale_price: '15.90', current_stock: null }] }
      : { rows: [] };
  } };
  assert.equal(await priceOrderItems(client, [{ productId: 'p-drk001', quantity: 1, options: { flavor: 'morango' } }]), null);
});

test('sabor do refrigerante usa preço de variante cadastrado', async () => {
  const client = { async query(sql) {
    return sql.includes('active=true')
      ? { rows: [{ id: 'p-ref001', name: 'Refrigerante lata', category: 'Refrigerantes', sale_price: '5.00', current_stock: null }] }
      : { rows: [{ id: 'p-ref005', sale_price: '6.50' }] };
  } };
  const priced = await priceOrderItems(client, [{ productId: 'p-ref001', quantity: 2, options: { sodaFlavor: 'coca-cola' } }]);
  assert.equal(priced.items[0].unitPrice, 6.5);
  assert.equal(priced.subtotal, 13);
});

test('soma centavos de adicionais sem criar divergência de ponto flutuante', async () => {
  const client = { async query(sql) {
    return sql.includes('active=true')
      ? { rows: [{ id: 'p-pet002', name: 'Batata', category: 'Petiscos', sale_price: '19.99', current_stock: null }] }
      : { rows: [{ id: 'p-agu001', sale_price: '4.99' }] };
  } };
  const priced = await priceOrderItems(client, [{ productId: 'p-pet002', quantity: 1, options: { size: 'P', drink: 'agua' } }]);
  assert.equal(priced.items[0].unitPrice, 24.98);
  assert.equal(pricesMatch([{ expectedUnitPrice: 24.98 }], priced), true);
});

test('caipirinha somente retirada, recusada na entrega',async()=>{const client={query:async()=>({rows:[{id:'p-drk001',name:'Caipirinha',category:'Drinks',sale_price:'15.90',current_stock:5,option_groups:[]}]})};const item=[{productId:'p-drk001',quantity:1,options:{flavor:'natural'}}];assert.equal((await priceOrderItems(client,item,{fulfillmentType:'retirada'})).items[0].unitPrice,15.9);assert.deepEqual(await priceOrderItems(client,item,{fulfillmentType:'entrega'}),{error:'product_unavailable_for_fulfillment'});});
