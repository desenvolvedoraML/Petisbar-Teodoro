import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const js = readFileSync(new URL('../../js/cardapio.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../cardapio.html', import.meta.url), 'utf8');
function setup() {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) {
      const classes = new Set();
      nodes.set(id, { textContent:'', href:'', removeAttribute(key){ delete this[key]; },
        classList:{ add(name){classes.add(name);}, remove(name){classes.delete(name);}, contains(name){return classes.has(name);} } });
    }
    return nodes.get(id);
  };
  const select = { value:'', innerHTML:'' };
  const context = vm.createContext({ document:{ addEventListener(){}, getElementById:get, querySelector:s=>s==='[name="payment"]'?select:null } });
  vm.runInContext(js, context);
  const client = vm.runInContext('Cardapio', context);
  client.escape = String;
  return {client,get,select};
}

test('FAQ, resumo e checkout seguem o ERP, sem reintroduzir método desativado', () => {
  const {client,get,select} = setup();
  client.storefront = { minimumOrder:34.5, paymentMethods:['Pix','Dinheiro'], deliveryZones:{customerFee:8.5,freeAbove:72}, deliveryTime:'45–70 min' };
  select.value='Dinheiro';
  client.renderOrderingSettings();
  assert.match(get('faq-minimum-order').textContent,/34,50/);
  assert.match(get('faq-delivery-time').textContent,/45–70 min/);
  assert.match(get('faq-delivery-fee').textContent,/8,50.*72,00/);
  assert.match(get('delivery-info').textContent,/8,50.*72,00/);
  assert.match(get('faq-payment-methods').textContent,/Pix, Dinheiro/);
  assert.match(select.innerHTML,/<option>Dinheiro<\/option>/);
  assert.equal(select.value,'Dinheiro');
  client.storefront = { ...client.storefront, minimumOrder:0, paymentMethods:['Pix'], deliveryZones:{customerFee:0,freeAbove:72} };
  client.renderOrderingSettings();
  assert.equal(get('faq-minimum-order').textContent,'Não há pedido mínimo.');
  assert.match(get('faq-delivery-fee').textContent,/sem taxa/);
  assert.doesNotMatch(select.innerHTML,/Dinheiro/);
  assert.equal(select.value,'');
  client.storefront.paymentMethods=[];
  client.renderOrderingSettings();
  assert.match(select.innerHTML,/Nenhuma forma disponível/);
  client.storefront=null;
  client.renderOrderingSettings();
  assert.match(get('faq-minimum-order').textContent,/Não foi possível/);
  assert.match(get('faq-delivery-fee').textContent,/Não foi possível/);
  assert.match(get('faq-payment-methods').textContent,/Não foi possível/);
  assert.doesNotMatch(select.innerHTML,/<option>Pix/);
});

test('não promete mínimo ou pagamento no HTML antes de consultar o ERP', () => {
  for (const id of ['faq-minimum-order','faq-delivery-time','faq-delivery-fee','faq-payment-methods'])
    assert.match(html, new RegExp('<p id="'+id+'">Consultando'));
  assert.match(html,/<select name="payment" required><option value="" disabled selected>Consultando/);
});

test('WhatsApp opcional apenas para pedido aceito e sem dados pessoais, Pix ou token', () => {
  const {client,get} = setup();
  client.storefront={whatsapp:'+55 (21) 97495-6178'};
  const data={id:'demo-id',orderNumber:154,total:49.90,trackingToken:'private-token',customer:{name:'Nome completo'},paymentCode:'private-pix'};
  client.renderWhatsAppOrderSummary(data,'entrega');
  const link=get('order-whatsapp-summary');
  const url=new URL(link.href);
  assert.equal(url.origin+url.pathname,'https://wa.me/5521974956178');
  const message=url.searchParams.get('text');
  assert.match(message,/#154/); assert.match(message,/Modalidade: entrega/); assert.match(message,/49,90/);
  assert.doesNotMatch(message,/private|Nome completo/);
  assert.equal(link.classList.contains('hidden'), false);
  client.renderWhatsAppOrderSummary({...data,simulated:true},'entrega');
  assert.equal(link.href,undefined);
  assert.equal(link.classList.contains('hidden'), true);
  client.tableNumber='3';
  client.renderWhatsAppOrderSummary(data,'retirada');
  assert.equal(link.href,undefined);
  client.tableNumber='';
  client.privatePreview=true;
  client.renderWhatsAppOrderSummary(data,'retirada');
  assert.equal(link.href,undefined);
});

test('sugere uma batidinha no próprio carrinho e nunca repete item avulso ou de combo', () => {
  const {client}=setup();
  client.apiActive=true; client.fulfillmentType='entrega'; client.storefront={isOpen:true};
  const potato={id:'potato',name:'Batata',category:'Batatas Recheadas',sale_price:29,current_stock:4};
  const acai={id:'p-aca001',name:'Batidinha de Açaí',category:'Açaí',sale_price:17,current_stock:4};
  client.products=[potato,acai];
  assert.equal(client.suggestedBatidinha(),null);
  const entry=(productId)=>({promotion:{groups:[{id:'g',name:'Grupo'}]},selections:[{groupId:'g',items:[{productId,quantity:1,options:{}}]}]});
  client.combos.set('tratamento',entry(potato.id));
  assert.equal(client.suggestedBatidinha().id,acai.id);
  let added;
  client.beginAdd=id=>{added=id;};
  client.addSuggestedBatidinha();
  assert.equal(added,acai.id); assert.equal(client.cart.size,0);
  client.combos.set('bebida',entry(acai.id));
  assert.equal(client.suggestedBatidinha(),null);
  client.combos.delete('bebida');
  client.cart.set(client.cartKey(acai.id),1);
  assert.equal(client.suggestedBatidinha(),null);
  client.cart.clear();
  acai.current_stock=0;
  assert.equal(client.suggestedBatidinha(),null);
  acai.current_stock=4;
  client.storefront.isOpen=false;
  assert.equal(client.suggestedBatidinha(),null);
});

test('ticket por canal usa somente quantidade concluída no período', () => {
  const code=readFileSync(new URL('../../js/modules/relatorios.js',import.meta.url),'utf8');
  const report=vm.runInNewContext(code+'\nRelatoriosModule;', {Utils:{escapeHtml:String,currency:v=>v.toFixed(2)}});
  report._inPeriod=date=>date==='d1';
  report._serverMode=true;
  report._data={acquisition:[{date:'d1',channel:'Canal A',orders:6,completedOrders:3,revenue:120},{date:'fora',channel:'Canal A',orders:3,completedOrders:2,revenue:130},{date:'d1',channel:'Canal B',orders:2,completedOrders:0,revenue:0},{date:'d1',channel:'Canal C',orders:9,revenue:45}]};
  const rendered=report._renderAcquisition();
  assert.match(rendered,/<td>Canal A<\/td><td>6<\/td><td>3<\/td><td>120.00<\/td><td>40.00<\/td>/);
  assert.match(rendered,/<td>Canal B<\/td><td>2<\/td><td>0<\/td><td>0.00<\/td><td>—<\/td>/);
  assert.match(rendered,/<td>Canal C<\/td><td>9<\/td><td>—<\/td><td>45.00<\/td><td>—<\/td>/);
});
