import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

function loadClient() {
  const elements = new Map();
  const fields = new Map(['city','street','district'].map(name => [name, { value: '', dataset: {} }]));
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      textContent: '', innerHTML: '', style: {}, dataset: {}, attributes: {},
      setAttribute(name, value) { this.attributes[name] = String(value); },
      classList: (()=>{const classes=new Set();return {add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name),toggle(name,force){if(force===false)classes.delete(name);else classes.add(name)}}})(),
      querySelector: selector => element(id+':'+selector),
      scrollIntoView() {}, removeAttribute(name) { delete this[name]; },
    });
    return elements.get(id);
  };
  const context = vm.createContext({
    location: { origin: 'https://petisbar.example', hostname: 'petisbar.example' },
    document: { baseURI: 'https://petisbar.example/cardapio.html', addEventListener() {}, getElementById: element, querySelector(selector) { const name=selector.match(/\[name="([^"]+)"\]/)?.[1]; return fields.get(name)||null; }, querySelectorAll() { return []; } },
    URL, URLSearchParams, Intl, Map, Set, Number, JSON, AbortSignal,
  });
  vm.runInContext(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'js', 'cardapio.js'), 'utf8'), context);
  const client = vm.runInContext('Cardapio', context);
  client.renderStorefront = () => {};
  client.renderCategories = () => {};
  client.renderCheckout = () => {};
  const renderCart=()=>clientRenderCart.call(client),clientRenderCart=client.renderCart;
  client.renderCart = () => {};
  client.openCart = () => {};
  client.toast = () => {};
  client.escape = value => String(value);
  return { client, element, renderCart, fields, context };
}

test('preenche endereço ao consultar CEP sem substituir campos editados manualmente', async () => {
  const { client, element, fields, context } = loadClient();
  client.storefront = { deliveryZones: { zones: [{ prefixo: '24230', nome: 'Niterói', valor: 5 }] } };
  fields.get('city').value = 'Cidade escolhida pelo cliente';
  fields.get('street').value = 'Rua antiga';
  assert.equal(context.document.querySelector('[name="district"]'), fields.get('district'));
  context.fetch = async url => {
    assert.equal(url, 'https://viacep.com.br/ws/24230061/json/');
    return { ok: true, json: async () => ({ localidade: 'Niterói', logradouro: 'Rua das Flores', bairro: 'Centro' }) };
  };
  await client.lookupAddressByPostalCode('24230-061');
  assert.equal(fields.get('city').value, 'Cidade escolhida pelo cliente');
  assert.equal(fields.get('street').value, 'Rua antiga');
  assert.match(element('postal-code-status').textContent, /Endereço encontrado/);
  assert.equal(fields.get('district').value, 'Centro');
  assert.equal(fields.get('district').dataset.cepAutofilled, 'true');
});

test('preços do cardápio seguem o ERP e a entrega cobra R$ 7,90, grátis a partir de R$ 59,90',()=>{
  const {client}=loadClient();
  client.products=[{id:'food',sale_price:20,option_groups:[]}];
  client.storefront={deliveryPriceIncreasePercent:25,deliveryZones:{zones:[{prefixo:'24230',nome:'Centro'}]}};
  client.fulfillmentType='retirada';
  assert.equal(client.productUnitPrice(client.products[0]),20);
  client.fulfillmentType='entrega';
  assert.equal(client.productUnitPrice(client.products[0]),20);
  const delivery=client.deliveryForPostalCode('24230-061');
  assert.deepEqual(JSON.parse(JSON.stringify(delivery)),{fee:7.9,freeAbove:59.9,zone:'Centro'});
  assert.equal(client.deliveryFeeFor(59.89,delivery),7.9);
  assert.equal(client.deliveryFeeFor(59.9,delivery),0);
  assert.equal(client.deliveryFeeFor(120,delivery),0);
  assert.equal(client.deliveryFeeFor(120,null),0);
  assert.equal(client.deliveryForPostalCode('24348-000'),null);
});

test('informa com acolhimento quando o CEP é válido mas fica fora da área de entrega', async () => {
  const { client, element, fields, context } = loadClient();
  client.storefront = { deliveryZones: { zones: [{ prefixo: '24230', nome: 'Niterói', valor: 5 }] } };
  context.fetch = async url => {
    assert.equal(url, 'https://viacep.com.br/ws/01001000/json/');
    return { ok: true, json: async () => ({ localidade: 'São Paulo', logradouro: 'Praça da Sé', bairro: 'Sé' }) };
  };
  await client.lookupAddressByPostalCode('01001-000');
  assert.equal(fields.get('city').value, 'São Paulo');
  assert.equal(fields.get('street').value, 'Praça da Sé');
  assert.equal(fields.get('district').value, 'Sé');
  assert.equal(element('postal-code-status').textContent, client.deliveryAreaUnavailableMessage());
  assert.match(element('postal-code-status').textContent, /ainda não entregamos nessa região/i);
});

test('mantém aviso de CEP não encontrado quando o serviço não reconhece o código', async () => {
  const { client, element, context } = loadClient();
  client.storefront = { deliveryZones: { zones: [{ prefixo: '24230', nome: 'Niterói', valor: 5 }] } };
  context.fetch = async () => ({ ok: true, json: async () => ({ erro: true }) });
  await client.lookupAddressByPostalCode('00000000');
  assert.match(element('postal-code-status').textContent, /CEP não encontrado/);
  assert.doesNotMatch(element('postal-code-status').textContent, /ainda não entregamos/);
});

test('falha de API retira catálogo antigo e bloqueia pedidos', async () => {
  const { client, element } = loadClient();
  client.apiActive = true;
  client.products = [{ id: 'old', name: 'Preço antigo' }];
  client.fetchPublic = async () => { throw new Error('offline'); };
  await client.refresh();
  assert.equal(client.apiActive, false);
  assert.equal(client.products.length, 0);
  assert.match(element('catalog').innerHTML, /temporariamente indisponível/);
  assert.match(element('service-notice').textContent, /Não é possível fazer pedidos/);
});

test('usa cadastro recebido do ERP sem substituir nome, foto ou disponibilidade', async () => {
  const { client, element } = loadClient();
  client.fetchPublic = async path => path.endsWith('storefront')
    ? { isOpen: true, minimumOrder: 20 }
    : [{ id: 'p-br003', name: 'Nome do ERP', category: 'Petiscos', description: 'Descrição do ERP', sale_price: 29.9, photo_url: '/api/v1/public/products/p-br003/photo', current_stock: 0 }];
  await client.refresh();
  assert.equal(client.apiActive, true);
  assert.equal(client.categoryLabel('Petiscos'), 'Petiscos');
  assert.equal(client.categoryMatches(client.products[0], 'Petiscos'), true);
  assert.match(element('catalog').innerHTML, /Nome do ERP/);
  assert.match(element('catalog').innerHTML, />Petiscos<\/span>/);
  assert.doesNotMatch(element('catalog').innerHTML, /BATATAS RECHEADAS/);
  assert.match(element('catalog').innerHTML, /api\/v1\/public\/products\/p-br003\/photo/);
  assert.match(element('catalog').innerHTML, /Indisponível/);
  assert.match(element('catalog').innerHTML, /disabled.*aria-label="Adicionar"/);
});

test('loja fechada mantém os preços com ou sem estoque e impede pedidos', async () => {
  const { client, element } = loadClient();
  client.fetchPublic = async path => {
    if (path.endsWith('storefront')) return { isOpen: false, closedReason: 'manually_closed' };
    if (path.endsWith('catalog')) return [
      { id: 'petisco', name: 'Petisco', category: 'Petiscos', sale_price: 29.9, current_stock: 0 },
      { id: 'suco', name: 'Suco', category: 'Bebidas', sale_price: 15.5, current_stock: 3 },
    ];
    return [];
  };
  await client.refresh();
  const html = element('catalog').innerHTML;
  assert.match(html, /R\$\s*29,90/);
  assert.match(html, /R\$\s*15,50/);
  assert.doesNotMatch(html, /Indisponível|data-action="inc"/);
  assert.match(element('service-notice').textContent, /Estamos fechados/);
  assert.equal(client.validate({}), 'A loja está fechada no momento.');
  client.beginAdd('suco');
  assert.equal(client.cart.size, 0);
});

test('ordena e agrupa as categorias públicas conforme a ordem do cardápio', () => {
  const { client } = loadClient();
  client.products = [
    { category: 'Bebidas' }, { category: 'Cervejas' }, { category: 'Drinks' },
    { category: 'Açaí' }, { category: 'Petiscos' }, { category: 'BATATAS RECHEADAS' },
    { category: 'Águas' }, { category: 'Refrigerantes' }, { category: 'Energéticos' },
  ];
  assert.deepEqual(JSON.parse(JSON.stringify(client.categories())), [
    'Todos', 'Batatas Recheadas', 'Batidinha de Açaí', 'Petiscos',
    'Drinks e Cervejas', 'Bebidas não Alcoólicas',
  ]);
  assert.equal(client.categoryLabel('Açaí'), 'Batidinha de Açaí');
  assert.equal(client.categoryMatches({ category: 'Açaí' }, 'Batidinha de Açaí'), true);
  for (const raw of ['Drinks', 'Cervejas']) {
    assert.equal(client.categoryLabel(raw), 'Drinks e Cervejas');
    assert.equal(client.categoryMatches({ category: raw }, 'Drinks e Cervejas'), true);
  }
  for (const raw of ['Águas', 'Refrigerantes', 'Energéticos']) {
    assert.equal(client.categoryLabel(raw), 'Bebidas não Alcoólicas');
    assert.equal(client.categoryMatches({ category: raw }, 'Bebidas não Alcoólicas'), true);
  }
  assert.equal(client.categoryMatches({ category: 'Petiscos' }, 'Bebidas não Alcoólicas'), false);
});

test('modo de testes libera item com estoque zero e respeita limite do pedido', async () => {
  const { client, element } = loadClient();
  client.fetchPublic = async path => path.endsWith('storefront')
    ? { isOpen: true, minimumOrder: 20, allowOrdersWithoutStockForTesting: true }
    : [{ id: 'food', name: 'Comida', category: 'Petiscos', description: '', sale_price: 29.9, current_stock: 0 }];
  await client.refresh();
  assert.doesNotMatch(element('catalog').innerHTML, /Indisponível/);
  assert.match(element('catalog').innerHTML, /aria-label="Adicionar">Adicionar/);
  assert.match(element('service-notice').textContent, /MODO DE TESTES/);
  assert.equal(client.stockLimit(client.products[0]), 20);
  client.storefront.allowOrdersWithoutStockForTesting = false;
  assert.equal(client.stockLimit(client.products[0]), 0);
});

test('preço de opção usa valor retornado pelo ERP', async () => {
  const { client } = loadClient();
  const batata = { id: 'p-pet002', sale_price: '27.90', option_prices: { G: 42, drinks: { 'coca-cola': 7.5 } } };
  assert.equal(client.productUnitPrice(batata, { size: 'G', drink: 'coca-cola' }), 49.5);
  assert.equal(client.productUnitPrice(batata, { size: 'P' }), 27.9);
  assert.ok(Number.isNaN(client.productUnitPrice(batata, { size: 'G', drink: 'agua' })));
  const soda = { id: 'p-ref001', sale_price: '5.00', option_prices: { soda: { 'coca-cola': 6.5, guarana: 5 } } };
  assert.equal(client.productUnitPrice(soda, { sodaFlavor: 'coca-cola' }), 6.5);
  assert.equal(client.productUnitPrice({ id: 'p-pet002', sale_price: 19.99, option_prices: { drinks: { agua: 4.99 } } }, { size: 'P', drink: 'agua' }), 24.98);
});

test('mostra opções configuradas no ERP e mantém unidades do mesmo produto separadas por escolha',()=>{
  const {client}=loadClient();
  client.apiActive=true;
  const product={id:'custom',name:'Porção',sale_price:20,current_stock:10,option_groups:[
    {key:'size',label:'Escolha o tamanho',type:'radio',required:true,options:[
      {value:'P',label:'Pequena',priceMode:'base'},
      {value:'G',label:'Grande',priceMode:'replace',priceProductId:'custom-g'},
    ]},
    {key:'drink',label:'Bebida adicional',type:'radio',required:false,options:[
      {value:'none',label:'Sem bebida',priceMode:'base'},
      {value:'cola',label:'Cola',priceMode:'add',priceProductId:'cola'},
    ]},
  ]};
  client.products=[product,{id:'custom-g',name:'Porção Grande',sale_price:30},{id:'cola',name:'Cola',sale_price:6}];
  const config=client.customizationConfig(product);
  assert.equal(config.groups[0].label,'Escolha o tamanho');
  assert.match(config.groups[0].options[1][1],/R\$\s?30/);
  assert.equal(client.productUnitPrice(product,{size:'G',drink:'cola'}),36);
  client.change('custom',1,{size:'P',drink:'none'});
  client.change('custom',1,{size:'G',drink:'cola'});
  assert.equal(client.cartData().length,2);
  assert.equal(client.subtotal(),56);
});

test('modalidade inicial filtra promoções e opções de retirada sem depender do checkout',()=>{
  const {client}=loadClient();
  const copao={id:'p-drk010',option_groups:[{key:'beverage',options:[
    {value:'vodka',label:'Vodka'},
    {value:'whisky',label:'Whisky',fulfillmentType:'retirada'},
  ]}]};
  assert.equal(client.productAvailableForMode(copao,{beverage:'whisky'},'retirada'),true);
  assert.equal(client.productAvailableForMode(copao,{beverage:'whisky'},'entrega'),false);
  assert.equal(client.productAvailableForMode(copao,{beverage:'vodka'},'entrega'),false);
  assert.equal(client.productAvailableForMode(copao,{beverage:'vodka'},'retirada'),true);
  assert.equal(client.productAvailableForMode({...copao,option_groups:[{key:'beverage',options:[{value:'whisky',fulfillmentType:null}]}]},{beverage:'whisky'},'entrega'),false);
  client.fulfillmentType='entrega';
  client.promotions=[{code:'TODOS',active:true},{code:'RETIRADA',fulfillment_type:'retirada'},{code:'ENTREGA',fulfillment_type:'entrega'}];
  assert.deepEqual([...client.promotionsForMode()].map(promotion=>promotion.code),['TODOS','ENTREGA']);
});

test('copão anuncia a partir de R$ 10 somente na retirada e some da entrega',()=>{
  const {client,element}=loadClient();
  const copao={id:'p-drk010',name:'Copão',category:'Drinks',description:'Copão',sale_price:19.9,current_stock:5,option_prices:{'500ml':10,montagem:{casa:10,smirnoff:14.9,whisky:17.9,gin:14.9}}};
  client.products=[copao];
  client.apiActive=true;
  client.storefront={isOpen:true};
  client.fulfillmentType='retirada';
  assert.match(client.catalogPrice(copao),/A partir de R\$\s?10/);
  assert.equal(client.productUnitPrice(copao,{beverage:'casa'}),10);
  assert.equal(client.productUnitPrice(copao,{beverage:'smirnoff'}),14.9);
  assert.equal(client.productUnitPrice(copao,{beverage:'whisky'}),17.9);
  assert.equal(client.productUnitPrice(copao,{beverage:'gin'}),14.9);
  const config=client.customizationConfig(copao);
  assert.deepEqual([...config.groups.map(group=>group.key)],['beverage','iceFlavor']);
  assert.deepEqual([...config.groups[1].options.map(option=>option[0])],['coco','maracuja','morango']);
  client.renderCatalog();
  assert.match(element('catalog').innerHTML,/Copão/);
  client.fulfillmentType='entrega';
  assert.doesNotMatch(client.catalogPrice(copao),/A partir de/);
  client.renderCatalog();
  assert.doesNotMatch(element('catalog').innerHTML,/Copão/);
});

test('Batata Frita aparece uma vez e oferece P 300g e G 500g', async () => {
  const { client, element } = loadClient();
  client.fetchPublic = async path => path.endsWith('storefront')
    ? { isOpen: true, minimumOrder: 20, allowOrdersWithoutStockForTesting: true }
    : [{ id: 'p-pet001', name: 'Batata Frita', category: 'Petiscos', description: 'Escolha P ou G', sale_price: 17.9, current_stock: 0, option_prices: { G: 24.9 } }];
  await client.refresh();
  assert.equal((element('catalog').innerHTML.match(/<h2>Batata Frita<\/h2>/g) || []).length, 1);
  assert.equal(client.products.length, 1);
  const fries = client.products[0];
  assert.deepEqual([...client.customizationConfig(fries).groups[0].options].map(option => option[0]), ['P', 'G']);
  assert.match(client.customizationConfig(fries).groups[0].options[1][1], /500g/);
  assert.equal(client.productUnitPrice(fries, { size: 'P' }), 17.9);
  assert.equal(client.productUnitPrice(fries, { size: 'G' }), 24.9);
  assert.ok(Number.isNaN(client.productUnitPrice({ ...fries, option_prices: {} }, { size: 'G' })));
  assert.equal(client.stockLimit(fries), 20);
});

test('compara os tamanhos da frita e da turbinada pelo preço real por 100 g', () => {
  const {client,element}=loadClient();
  const plain={id:'p-pet001',name:'Batata Frita',sale_price:17.9,option_prices:{G:24.9}};
  const loaded={id:'p-pet002',name:'Batata com Cheddar e Bacon',sale_price:27.9,
    option_groups:[{key:'size',type:'radio',label:'Escolha o tamanho',required:true,options:[
      {value:'P',label:'P — 300 g',priceMode:'base'},
      {value:'G',label:'G — 500 g',priceMode:'replace',priceProductPrice:39.9},
    ]}]};
  for (const [product, extraWeight, extraPrice, pricePer100g] of [[plain,200,7,4.98],[loaded,200,12,7.98]]) {
    const config=client.customizationConfig(product);
    client.pendingCustomization={product,config};
    client.renderCustomization();
    const html=element('customization-content').innerHTML;
    const comparison=client.friesSizeComparison(product,config.groups[0],config.groups[0].options);
    assert.equal(comparison.extraWeight,extraWeight);
    assert.equal(comparison.extraPrice,extraPrice);
    assert.equal(comparison.sizes.get('G').unitPrice,pricePer100g);
    assert.match(html,/value="P" checked/);
    assert.match(html,/Menor preço por 100 g/);
  }
  const moreExpensive={...plain,option_prices:{G:35}};
  const config=client.customizationConfig(moreExpensive);
  client.pendingCustomization={product:moreExpensive,config};
  client.renderCustomization();
  assert.doesNotMatch(element('customization-content').innerHTML,/Menor preço por 100 g/);
});

test('Caipirinha aparece uma vez e aceita sabores diferentes no mesmo carrinho', async () => {
  const { client, element } = loadClient();
  client.fetchPublic = async path => path.endsWith('storefront')
    ? { isOpen: true, minimumOrder: 20, allowOrdersWithoutStockForTesting: true }
    : [{ id: 'p-drk001', name: 'Caipirinha', category: 'Drinks', description: 'Escolha o sabor', sale_price: 15.9, current_stock: null, option_prices: { flavors: { morango: 16.9, maracuja: 17.9 } } }];
  await client.refresh();
  const drink = client.products[0];
  client.fulfillmentType = 'entrega';
  client.renderCatalog();
  assert.doesNotMatch(element('catalog').innerHTML, /<h2>Caipirinha<\/h2>/);
  client.fulfillmentType = 'retirada';
  client.renderCatalog();
  assert.equal((element('catalog').innerHTML.match(/<h2>Caipirinha<\/h2>/g) || []).length, 1);
  assert.deepEqual([...client.customizationConfig(drink).groups[0].options].map(option => option[0]), ['natural', 'morango', 'maracuja']);
  assert.equal(client.productUnitPrice(drink, { flavor: 'natural' }), 15.9);
  assert.equal(client.productUnitPrice(drink, { flavor: 'morango' }), 16.9);
  assert.equal(client.productUnitPrice(drink, { flavor: 'maracuja' }), 17.9);
  client.change('p-drk001', 1, { flavor: 'natural' });
  client.change('p-drk001', 1, { flavor: 'morango' });
  assert.equal(client.qty('p-drk001'), 2);
  assert.equal(client.cartData().length, 2);
  assert.equal(client.subtotal(), 32.8);
  client.change('p-drk001::morango', -1);
  assert.equal(client.cartData().length, 1);
  assert.equal(client.subtotal(), 15.9);
});

test('combos exibem foto cadastrada de um item e omitem imagem provisória', () => {
  const { client, element } = loadClient();
  client.products = [
    { id: 'batata', photo_url: '/api/v1/public/products/batata/photo' },
    { id: 'bebida', photo_url: '../assets/products/soda.jpg' },
  ];
  client.promotions = ['batata','bebida'].map(id => ({
    id: 'combo-' + id, rule_type: 'combo', name: 'Combo ' + id, combo_price: 20,
    groups: [{ name: 'Escolha', requiredQuantity: 1, products: [{ id }] }],
  }));
  client.renderPromotions();
  const html = element('combo-catalog').innerHTML;
  assert.equal((html.match(/class="combo-image"/g) || []).length, 1);
  assert.match(html, /public\/products\/batata\/photo/);
  assert.doesNotMatch(html, /soda.jpg/);
  assert.match(html, /Combo bebida/);
});

test('combo de escolhas exibe preço antigo riscado sem percentual e calcula os mesmos centavos sem acréscimos duplicados',()=>{
  const {client,element,renderCart}=loadClient();
  client.products=[{id:'potato',sale_price:29.9},{id:'p-ref001',sale_price:5,option_prices:{soda:{'coca-cola':6}}}];
  const promotion={id:'combo',name:'Combo',rule_type:'combo',combo_price:null,discount_percent:5,groups:[{id:'potatoes',name:'Batatas',requiredQuantity:2,products:[{id:'potato',surcharge:7.8}]},{id:'soda',name:'Refrigerante',requiredQuantity:1,products:[{id:'p-ref001',surcharge:0}]}]};
  const combo={promotion,selections:[{groupId:'potatoes',items:[{productId:'potato',quantity:2,options:{}}]},{groupId:'soda',items:[{productId:'p-ref001',quantity:1,options:{sodaFlavor:'coca-cola'}}]}]};
  assert.equal(client.comboAppliedPrice(combo),62.51);
  client.combos.set('one',combo);client.quote={subtotalNormal:65.8,promotionDiscount:3.29};client.renderCheckout=()=>{};
  renderCart();assert.equal(element('cart-fab-total').textContent,client.money(62.51));
  client.promotions=[promotion];client.renderPromotions();
  assert.match(element('combo-catalog').innerHTML,/<del>R\$\s?64,80<\/del> A partir de R\$\s?61,56/);
  assert.doesNotMatch(element('combo-catalog').innerHTML,/% OFF|% de desconto/);
  assert.doesNotMatch(element('combo-catalog').innerHTML,/A partir de R\$.*0,00/);
});

test('Pedir novamente respects stock across variants and never inserts a zero or negative cart line', () => {
  const { client } = loadClient();
  const product = {id:'stock-product',current_stock:2,sale_price:25};
  client.products = [product];
  client.addReorderItem({productId:product.id,quantity:2,options:{flavor:'banana'}});
  client.addReorderItem({productId:product.id,quantity:1,options:{flavor:'morango'}});
  assert.deepEqual([...client.cart.values()], [2]);
  product.current_stock = 1;
  client.addReorderItem({productId:product.id,quantity:1,options:{flavor:'morango'}});
  assert.deepEqual([...client.cart.values()], [2]);
  product.current_stock = 4;
  client.addReorderItem({productId:product.id,quantity:8,options:{flavor:'morango'}});
  assert.deepEqual([...client.cart.values()], [2,2]);
});

test('a late coupon response does not update a changed phone or cart', async () => {
  for (const mutation of ['phone','cart','fulfillment','code']) {
    const { client, context, element } = loadClient();
    const fields = element('checkout-form').elements = {couponCode:{value:'INICIAL'},phone:{value:'21999999999'}};
    const actions = {};
    client.apiActive=true;
    client.endpoint = url=>url;
    client.fulfillmentType='entrega';
    let quantity=1;
    client.cartPayloadItems=()=>[{productId:'batata',quantity}];
    context.fetch=()=>new Promise(resolve=>{actions.resolve=resolve});
    const pending=client.applyCoupon();
    if(mutation==='phone')fields.phone.value='21988888888';
    if(mutation==='cart')quantity=2;
    if(mutation==='fulfillment')client.fulfillmentType='retirada';
    if(mutation==='code')fields.couponCode.value='OUTRO';
    actions.resolve({ok:true,json:async()=>({data:{code:'INICIAL',discount:4,description:'R$ 4',subtotalNormal:20,promotionDiscount:0}})});
    await pending;
    assert.equal(client.coupon,null);
    assert.equal(client.quote,null);
    assert.match(element('coupon-status').textContent,/Pedido alterado/);
    assert.equal(element('coupon-apply').disabled,false);
  }
});

test('an unchanged checkout still accepts a valid coupon', async () => {
  const { client, context, element } = loadClient();
  element('checkout-form').elements={couponCode:{value:'inicial'},phone:{value:'21999999999'}};
  client.apiActive=true;
  client.endpoint=url=>url;
  client.fulfillmentType='retirada';
  client.cartPayloadItems=()=>[{productId:'batata',quantity:1}];
  context.fetch=async (url,request)=>{
    assert.equal(url,'/public/coupons/validate');
    assert.equal(JSON.parse(request.body).code,'INICIAL');
    return {ok:true,json:async()=>({data:{code:'INICIAL',discount:4,description:'R$ 4',subtotalNormal:20,promotionDiscount:0}})};
  };
  await client.applyCoupon();
  assert.equal(client.coupon.code,'INICIAL');
  assert.equal(client.coupon.discount,4);
});

function checkoutReplies(responses,payment='Pix'){
  const {client,context,element}=loadClient(),requests=[],tokens=new Map(),toasts=[];
  const productionEndpoint=client.endpoint;
  client.endpoint=path=>path;
  client.refresh=async()=>{};
  client.refreshQuote=async()=>{};
  client.payload=()=>({paymentMethod:payment});
  client.validate=()=>null;
  client.idempotencyKeyFor=async()=> 'fixture-key';
  client.renderPromotions=()=>{};client.renderCatalog=()=>{};
  client.toast=message=>toasts.push(message);
  client.cart.set('p-1',1);
  client.storefront={};
  context.sessionStorage={removeItem(){}};
  context.localStorage={setItem:(key,val)=>tokens.set(key,val)};
  context.fetch=async(path,input)=>{requests.push([path,JSON.parse(input.body)]);const r=responses.shift();if(!r)throw new Error('Unexpected fetch');return {ok:r[0]<400,json:async()=>r[1]}};
  const submit=()=>client.submit({preventDefault(){},currentTarget:{reset(){}}});
  return {client,context,productionEndpoint,element,tokens,requests,toasts,submit};
}
const recorded=['abc123',123,'a'.repeat(40)];
const recordedResponse=[201,{data:{id:recorded[0],orderNumber:recorded[1],trackingToken:recorded[2],paymentMethod:'Pix'}}];

test('checkout obtains Pix only for the recorded order and displays safe payment options',async()=>{
  const {element,tokens,requests,submit}=checkoutReplies([recordedResponse,[200,{data:{qrCode:'000201xyz',qrCodeBase64:'YWJj',ticketUrl:'https://payment.example.test/pix'}}]]);
  await submit();
  assert.deepEqual(requests.map(([path])=>path),['/public/orders','/public/orders/abc123/pix']);
  assert.deepEqual(requests[1][1],{trackingToken:recorded[2]});
  assert.match(element('order-confirmation-number').textContent,/Pedido #123/);
  assert.equal(element('pix-copy').value,'000201xyz');
  assert.equal(element('pix-qr').src,'data:image/png;base64,YWJj');
  assert.equal(element('pix-ticket').href,'https://payment.example.test/pix');
  assert.equal(tokens.get('petisbar.lastTrackingToken'),recorded[2]);
});

test('eligible guest checkout uses a private stamp claim link while simulated checkout hides it',async()=>{
  const token='a42d'.repeat(16);
  const data={...recordedResponse[1].data,paymentMethod:'Dinheiro',stampEligible:true,stampClaimToken:token};
  const guest=checkoutReplies([[201,{data}]],'Dinheiro');
  await guest.submit();
  assert.equal(guest.element('stamp-invite').classList.contains('hidden'),false);
  assert.equal(guest.element('stamp-invite-link').href,'./pages/minha-conta.html#selo='+token);
  assert.match(guest.element('stamp-invite-link').textContent,/guardar seu selo/);
  const preview=checkoutReplies([[200,{data:{simulated:true,stampEligible:true,stampClaimToken:token,total:60}}]],'Dinheiro');
  await preview.submit();
  assert.equal(preview.element('stamp-invite').classList.contains('hidden'),true);
  assert.equal(preview.element('stamp-invite-link').href,undefined);
});

test('Pix failure preserves an accepted order and retry never submits a second order',async()=>{
  const {client,element,tokens,requests,submit}=checkoutReplies([recordedResponse,[503,{error:'temporarily_unavailable'}],[200,{data:{qrCode:'000201xyz'}}]]);
  await submit();
  assert.match(element('order-confirmation-number').textContent,/Pedido #123/);
  assert.match(element('pix-payment-help').textContent,/pedido foi registrado/);
  assert.equal(tokens.get('petisbar.lastTrackingToken'),recorded[2]);
  assert.equal(client.cart.size,0);
  await element('pix-retry').onclick();
  assert.deepEqual(requests.map(([path])=>path),['/public/orders','/public/orders/abc123/pix','/public/orders/abc123/pix']);
  assert.equal(element('pix-copy').value,'000201xyz');
});

test('simulated checkout never calls the Pix endpoint or stores a tracking token',async()=>{
  const {element,tokens,requests,submit}=checkoutReplies([[200,{data:{simulated:true}}]]);
  await submit();
  assert.equal(requests.length,1);
  assert.match(element('order-confirmation-number').textContent,/Simulação concluída/);
  assert.equal(element('pix-payment').classList.contains('hidden'),true);
  assert.equal(tokens.size,0);
});

test('redemption is offered only to a signed-in, eligible customer',async()=>{
  for(const [status,data,expected] of [[401,null,false],[200,{active:false,balance:20},false],[200,{active:true,balance:0},false],[200,{active:true,balance:20},true]]){
    const {client,element,context}=loadClient();
    client.apiActive=true;client.endpoint=url=>url;
    element('use-loyalty').checked=true;
    context.fetch=async (url,options)=>{
      assert.equal(url,'/customer/loyalty');assert.equal(options.credentials,'include');
      return {ok:status===200,json:async()=>({data})};
    };
    await client.loadLoyalty();
    assert.equal(client.loyaltyAvailable,expected);
    assert.equal(element('loyalty-row').classList.contains('hidden'),!expected);
    assert.equal(element('use-loyalty').disabled,!expected);
    if(!expected)assert.equal(element('use-loyalty').checked,false);
  }
});

test('checkout removes stale loyalty rather than resubmitting without consent',async()=>{
  const {client,element,requests,toasts,submit}=checkoutReplies([[409,{error:'loyalty_unavailable'}]],'Dinheiro');
  client.loyaltyAvailable=true;
  element('use-loyalty').checked=true;
  await submit();
  assert.equal(requests.length,1);
  assert.equal(client.cart.size,1);
  assert.equal(client.loyaltyAvailable,false);
  assert.equal(element('use-loyalty').checked,false);
  assert.match(toasts.join(' '),/confirme o pedido sem o desconto/i);
});

test('checkout não exibe código já pago mesmo se a resposta contiver um QR antigo',async()=>{
  const {element,submit}=checkoutReplies([recordedResponse,[200,{data:{state:'paid',qrCode:'NAO-PAGAR',qrCodeBase64:'YWJj'}}]]);
  await submit();
  assert.match(element('pix-payment-help').textContent,/Pagamento confirmado/);
  assert.equal(element('pix-qr').classList.contains('hidden'),true);
  assert.equal(element('pix-copy').value,'');
});

test('preview route never sends checkout to the real order endpoint', async () => {
  const {client,context,productionEndpoint,requests,element,submit}=checkoutReplies([[200,{data:{simulated:true,paymentMethod:'Pix',total:37}}]]);
  client.endpoint=productionEndpoint;
  context.location={hostname:'petisbar.example',href:'https://petisbar.example/api/v1/storefront-preview/cardapio'};
  context.crypto={randomUUID:()=> 'synthetic-preview-key'};
  client.privatePreview=true;
  client.storefront.allowOrdersWithoutStockForTesting=true;
  assert.equal(client.endpoint('/public/storefront'),'https://petisbar.example/api/v1/storefront-preview/storefront');
  assert.equal(client.endpoint('/public/catalog'),'https://petisbar.example/api/v1/public/catalog');
  await submit();
  assert.deepEqual(requests.map(([path])=>path),['https://petisbar.example/api/v1/storefront-preview/orders']);
  assert.match(element('order-confirmation-number').textContent,/Simulação concluída/);
});

test('private preview denies expired sessions without fetching or showing the public catalog', async()=>{
  const {client,element}=loadClient();
  const calls=[];
  client.privatePreview=true;
  client.fetchPublic=async path=>{calls.push(path);throw new Error('http_401')};
  client.renderPromotions=()=>{};client.renderFeatured=()=>{};client.renderCatalog=()=>{};client.decoratePromotionPrices=()=>{};
  await client.refresh();
  assert.deepEqual(calls,['/public/storefront']);
  assert.equal(client.apiActive,false);
  assert.equal(client.products.length,0);
  assert.match(element('service-notice').textContent,/Acesso restrito/);
});

test('cardápio de lançamento: nomes Joias, campeões e descrição do fricassê', () => {
  const { client } = loadClient();
  client.products = [
    { id: 'p-1791993051969-f6ivs', name: 'Batata de Calabresa com Cheddar', category: 'BATATAS RECHEADAS', sale_price: 29.5, current_stock: 5 },
    { id: 'p-br004', name: 'Batata Strogonoff de Frango', category: 'BATATAS RECHEADAS', sale_price: 29.9, current_stock: 5 },
    { id: 'p-br005', name: 'Batata de Carne Seca Cremosa', category: 'BATATAS RECHEADAS', sale_price: 29.5, current_stock: 5 },
    { id: 'p-1791993030826-jfj9a', name: 'Batata de Fricassê', category: 'BATATAS RECHEADAS', sale_price: 27.9, current_stock: 5 },
    { id: 'p-aca001', name: 'Batidinha de Açaí 300ml', category: 'Açaí', sale_price: 15, current_stock: 5 },
    { id: 'p-1791993003813-xnkj7', name: 'Batata Iscas Quatro Queijos', category: 'BATATAS RECHEADAS', sale_price: 32.9, current_stock: 5 },
    { id: 'p-1791993015540-7arr9', name: 'Batata Strogonoff de Carne', category: 'BATATAS RECHEADAS', sale_price: 32.9, current_stock: 5 },
  ];
  // Ancoragem: premium (Ouro/Tesouro) em destaque no topo, assinatura em seguida.
  assert.deepEqual(JSON.parse(JSON.stringify(client.featuredProducts().map(p => client.displayName(p)))),
    ['Ouro 18 Quilates', 'O Tesouro do Teodoro', 'O Diamante da Temporada']);
  assert.equal(client.editorialLabel(client.products[5]), 'Premium da casa');
  assert.equal(client.displaySubtitle(client.products[3]), 'Fricassê de frango');
  assert.match(client.displayDescription(client.products[3]), /Fricassê de frango/);
  assert.doesNotMatch(client.displayDescription(client.products[3]), /strogonoff/i);
  assert.match(client.displayDescription(client.products[2]), /450\/500g.*Serve 1 pessoa/);
  assert.equal(client.displayName(client.products[4]), 'Batidinha de Açaí');
  assert.equal(client.editorialLabel(client.products[2]), 'Assinatura da casa');
});

test('promoção de estreia: de/por riscado sem alterar o preço do ERP', () => {
  const { client } = loadClient();
  const cases = [
    ['p-br005', 29.5, 'R$ 34,90', 'R$ 29,50'],
    ['p-br004', 29.5, 'R$ 34,90', 'R$ 29,50'],
    ['p-1791993030826-jfj9a', 27.9, 'R$ 32,90', 'R$ 27,90'],
    ['p-1791993051969-f6ivs', 29.5, 'R$ 34,90', 'R$ 29,50'],
    ['p-1791993003813-xnkj7', 32.9, 'R$ 37,90', 'R$ 32,90'],
    ['p-1791993015540-7arr9', 32.9, 'R$ 37,90', 'R$ 32,90'],
    ['p-aca001', 15, 'R$ 17,90', 'R$ 15,00'],
  ];
  for (const [id, sale_price, regular, promo] of cases) {
    const product = { id, name: 'Item', category: 'BATATAS RECHEADAS', sale_price, current_stock: 5 };
    const html = client.catalogPrice(product);
    assert.ok(html.includes(`<del>${regular}</del><strong>${promo}</strong>`), `${id}: ${html}`);
    assert.match(client.launchPromoBadge(product), /Promoção de estreia/, id);
    // Preço cobrado continua o do ERP.
    assert.equal(client.productUnitPrice(product), sale_price, id);
  }
  // Sem promoção quando o ERP já cobra o preço normal ou item fora do lançamento.
  assert.doesNotMatch(client.catalogPrice({ id: 'p-br005', sale_price: 34.9 }), /<del>/);
  assert.equal(client.launchPromoBadge({ id: 'p-outro', sale_price: 10 }), '');
});

test('foto completa do combo tem prioridade e é identificada como ilustrativa', () => {
  const { client, element } = loadClient();
  client.products = [{ id: 'batata', photo_url: '/api/v1/public/products/batata/photo' }];
  client.promotions = [{
    id: 'solo', name: 'Solo Completo', rule_type: 'combo', discount_percent: 5,
    photo_url: './assets/combos/solo-completo.webp',
    groups: [{ name: 'Batatas', requiredQuantity: 1, products: [{ id: 'batata', salePrice: 30 }] }],
  }];
  client.renderPromotions();
  const html = element('combo-catalog').innerHTML;
  assert.match(html, /combo-image-full.*assets\/combos\/solo-completo.webp/);
  assert.match(html, /Foto ilustrativa/);
  assert.doesNotMatch(html, /products\/batata\/photo/);
});

test('ancoragem: combos Pra Dividir, Casal, Solo e Família por último', () => {
  const { client, element } = loadClient();
  client.products = [{ id: 'batata', sale_price: 29.5 }];
  const combo = (id, name, combo_price) => ({ id, name, rule_type: 'combo', combo_price, groups: [{ name: 'Batatas', requiredQuantity: 1, products: [{ id: 'batata' }] }] });
  client.promotions = [combo('solo', 'Solo Completo', 40.75), combo('familia', 'Família Petisbar', 121.07), combo('casal', 'Casal Econômico', 60.54), combo('dividir', 'Pra Dividir… ou Não', 81.51)];
  client.renderPromotions();
  const html = element('combo-catalog').innerHTML;
  assert.ok(html.indexOf('Pra Dividir') < html.indexOf('Casal Econômico'));
  assert.ok(html.indexOf('Casal Econômico') < html.indexOf('Solo Completo'));
  assert.ok(html.indexOf('Solo Completo') < html.indexOf('Família Petisbar'));
});

test('caipirinha somente retirada e some da entrega', () => {
  const { client } = loadClient();
  const caipirinha = { id: 'p-drk001', name: 'Caipirinha', category: 'Drinks', sale_price: 15.9, current_stock: 5 };
  assert.equal(client.productAvailableForMode(caipirinha, { flavor: 'natural' }, 'retirada'), true);
  assert.equal(client.productAvailableForMode(caipirinha, { flavor: 'natural' }, 'entrega'), false);
  assert.match(client.displayDescription(caipirinha), /somente para retirada/);
});

test('cardápio em perguntas: turbina +R$ 5 e paçoca de presente sem custo', () => {
  const { client, element } = loadClient();
  const pote = { id: 'p-1791993030826-jfj9a', name: 'O Cofre da Casa — Fricassê de frango', sale_price: 27.9, current_stock: 10, option_groups: [
    { key: 'toppings', type: 'checkbox', label: '1ª pergunta — Quer turbinar seu pote?', required: false, options: [
      { value: 'bacon', label: 'Bacon', priceMode: 'add', priceProductId: 'addon-bacon', priceProductPrice: 5 },
      { value: 'batata-palha', label: 'Batata palha extra — enviada separadamente', priceMode: 'add', priceProductId: 'addon-batata-palha', priceProductPrice: 3 },
    ] },
    { key: 'gift', type: 'radio', label: '2ª pergunta — Um presente pra você 🎁', required: false, options: [
      { value: 'pacoca', label: 'Paçoca de presente', priceMode: 'base' },
      { value: 'sem-pacoca', label: 'Sem paçoca, obrigado', priceMode: 'base' },
    ] },
  ] };
  client.products = [pote];
  const config = client.customizationConfig(pote);
  assert.deepEqual([...config.groups.map(group => group.key)], ['toppings', 'gift']);
  assert.match(config.groups[0].options[0][1], /\+ R\$\s?5/);
  assert.equal(client.productUnitPrice(pote, { gift: 'pacoca' }), 27.9);
  assert.equal(client.productUnitPrice(pote, { toppings: ['bacon'], gift: 'pacoca' }), 32.9);
  client.pendingCustomization = { product: pote, config };
  client.renderCustomization();
  const html = element('customization-content').innerHTML;
  assert.match(html, /Quer turbinar seu pote/);
  assert.match(html, /Paçoca de presente/);
  assert.match(html, /value="pacoca" checked/);
  assert.match(html, /paçoca é presente, sem custo/);
  assert.doesNotMatch(html, /palha de presente/i);
});


test('combo: batatas primeiro, batidinhas depois, sem complementos nem percentual', () => {
  const { client, element } = loadClient();
  const batidinha = { id: 'p-aca001', name: 'Batidinha de Açaí 300ml', sale_price: 15, current_stock: 10, option_groups: [
    { key: 'flavor', type: 'radio', label: 'Escolha o sabor', required: true, options: [
      { value: 'tradicional', label: 'Tradicional' }, { value: 'creme-de-ninho', label: 'Creme de Ninho' } ] },
    { key: 'complement', type: 'checkbox', label: 'Escolha os complementos', required: false, options: [
      { value: 'leite-condensado', label: 'Leite condensado' } ] },
  ] };
  const pote = { id: 'pote', name: 'Pote', sale_price: 29.5, current_stock: 10 };
  client.products = [batidinha, pote];
  assert.deepEqual(client.customizationConfig(batidinha).groups.map(g => g.key), ['flavor']);
  assert.doesNotMatch(client.displayDescription(batidinha), /complemento/i);
  client.pendingCombo = { id: 'dividir', name: 'Pra Dividir… ou Não', rule_type: 'combo', discount_percent: 5,
    description: '2 potes de batata recheada + 2 batidinhas de açaí 300ml, com 5% de desconto sobre os itens escolhidos.',
    groups: [
      { id: 'g-batidinhas', code: 'batidinhas', name: 'Batidinhas de açaí', requiredQuantity: 2, maxQuantity: 2, products: [{ id: 'p-aca001', name: batidinha.name, active: true }] },
      { id: 'g-potes', code: 'potes', name: 'Potes de batata recheada', requiredQuantity: 2, maxQuantity: 2, products: [{ id: 'pote', name: 'Pote', active: true }] },
    ] };
  client.pendingComboCounts = new Map([['g-batidinhas', 2], ['g-potes', 2]]);
  client.comboDraft = new Map();
  client.renderComboCustomization();
  const html = element('customization-content').innerHTML;
  assert.ok(html.indexOf('Potes de batata recheada') < html.indexOf('Batidinhas de açaí'));
  assert.doesNotMatch(html, /complemento|5%|ERP/i);
  assert.match(html, /De R\$\s?89,00 por a partir de R\$\s?84,55/);
  assert.doesNotMatch(html, /Pote · R\$|Batidinha de Açaí 300ml · R\$/);
  assert.match(html, />Batidinha de Açaí 300ml<\/option>/);
  const refri = { id: 'p-ref001', name: 'Refrigerante lata', sale_price: 5, option_groups: [
    { key: 'sodaFlavor', type: 'radio', label: 'Escolha o refrigerante', required: true, options: [
      { value: 'coca-cola', label: 'Coca-Cola 350ml', priceMode: 'replace', priceProductId: 'p-ref005', priceProductPrice: 6 } ] } ] };
  const refriHtml = client.comboOptionMarkup(refri, { id: 'g-refri' }, 0, {});
  assert.match(refriHtml, /Coca-Cola 350ml/);
  assert.doesNotMatch(refriHtml, /R\$/);
});

test('cupom PETIS10 visível no topo e barra na sacola de quanto falta', () => {
  const { client, element } = loadClient();
  const html = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'cardapio.html'), 'utf8');
  assert.match(html, /10% OFF em pedidos a partir de R\$ 69,90/);
  assert.match(html, /PETIS10/);
  assert.ok(html.indexOf('coupon-banner') < html.indexOf('prelaunch-banner'));
  assert.match(html, /id="coupon-progress"/);
  assert.match(html, /id="coupon-progress-bar"/);
  assert.match(html, /role="progressbar"/);
  assert.equal(client.couponProgressMessage(0), '');
  assert.equal(client.couponProgressPercent(0), 0);
  assert.equal(client.couponProgressPercent(34.9), 49.9);
  assert.equal(client.couponProgressPercent(69.9), 100);
  assert.equal(client.couponProgressPercent(120), 100);
  assert.match(client.couponProgressMessage(52), /Faltam R\$\s?17,90 pra ganhar 10% OFF com o cupom PETIS10/);
  assert.match(client.couponProgressMessage(69.89), /Faltam R\$\s?0,01/);
  assert.match(client.couponProgressMessage(69.9), /aplique o cupom PETIS10 e ganhe 10% OFF/);
  client.coupon = { code: 'PETIS10', discount: 8.15 };
  assert.match(client.couponProgressMessage(81.51), /Cupom PETIS10 aplicado/);
  assert.match(client.couponError('coupon_minimum_not_met'), /a partir de R\$ 69,90/);
  client.apiActive = true;
  client.coupon = null;
  client.quote = { subtotalNormal: 52, promotionDiscount: 0 };
  client.renderCouponProgress();
  assert.match(element('coupon-progress-message').textContent, /Faltam R\$\s?17,90/);
  assert.equal(element('coupon-progress').classList.contains('hidden'), false);
  assert.equal(element('coupon-progress').classList.contains('is-complete'), false);
  assert.equal(element('coupon-progress-bar').style.width, '74.4%');
  assert.equal(element('coupon-progress-track').attributes['aria-valuenow'], '74');
  assert.match(element('coupon-progress-current').textContent, /R\$\s?52,00/);
  client.quote = { subtotalNormal: 81.51, promotionDiscount: 4.29 };
  element('coupon-code').value = '';
  client.renderCouponProgress();
  assert.match(element('coupon-progress-message').textContent, /ganhe 10% OFF/);
  assert.equal(element('coupon-progress-bar').style.width, '100%');
  assert.equal(element('coupon-progress-track').attributes['aria-valuenow'], '100');
  assert.equal(element('coupon-progress').classList.contains('is-complete'), true);
  assert.match(element('coupon-progress-current').textContent, /R\$\s?69,90/);
  assert.equal(element('coupon-code').value, 'PETIS10');
});
