import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const file = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const load = (path, name, globals={}) => runInNewContext(file(path) + '\n' + name, globals);
const financePath = 'js/modules/financeiro.js';
const reportsPath = 'js/modules/relatorios.js';

test('finance CMV is net cost over net sales and excludes unrelated income', () => {
  const mod = load(financePath, 'FinanceiroModule', {Utils:{currentMonth:()=> '2026-12'}});
  const record = (category, type, value, date = '2026-12-06') => ({ date, category, type, value });
  const kpi = mod._kpis([
    record('Vendas','Entrada',100), record('Estorno de vendas','Saída',-20),
    record('CMV','Saída',-32), record('Estorno de CMV','Entrada',8),
    record('Outros','Entrada',1000), record('CMV','Saída',-40,'2026-11-30')
  ]);
  assert.equal(kpi.cmvPct, '30.0');
  assert.equal(kpi.rec, 1108);
  assert.equal(kpi.des, 52);
  assert.equal(mod._kpis([record('Outros','Entrada',1000)]).cmvPct, null);
});

test('manual launch submit is single-flight and can retry after failure', async () => {
  let saves=0, reject, resolve;
  const button={disabled:false};
  const els={'lan-tipo':{value:'Saída'},'lan-data':{value:'2026-12-06'},'lan-desc':{value:'Embalagens'},'lan-cat':{value:'Operacional'},'lan-valor':{value:'12.35'},'btn-salvar-lan':button};
  const mod=load(financePath,'FinanceiroModule',{
    document:{getElementById:id=>els[id]}, UI:{toast(){}},
    API:{createServerFinanceEntry:entry=>{saves++; return new Promise((ok,err)=>{resolve=()=>ok(entry);reject=err;});}}
  });
  mod._serverMode=true;mod._render=()=>{};mod._bindEvents=()=>{};
  const first=mod._salvar();
  const duplicate=mod._salvar();
  assert.equal(saves,1);
  await duplicate;
  assert.equal(button.disabled,true);
  reject(new Error('fixture: transient request failed'));
  await first;
  assert.equal(button.disabled,false);
  const second=mod._salvar();
  resolve();await second;
  assert.equal(saves,2);
  assert.equal(mod._entries.length,1);
  assert.equal(mod._entries[0].value,12.35);
});

test('financial form uses the business date and category labels remain literal', () => {
  const mod = load(financePath,'FinanceiroModule',{Utils:{today:()=> '2026-12-06',escapeHtml:s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;')}});
  assert.match(mod._renderForm(), /id="lan-data" value="2026-12-06"/);
  mod._row=()=> 'fixture';
  assert.match(mod._renderExtrato([{category:'Compras "Balcão"'}]), /value="Compras &quot;Balcão&quot;"/);
});

test('reports binds click and date filter once and applies the inclusive 7-day period', () => {
  const handlers={click:[],change:[]};const root={dataset:{},addEventListener:(k,v)=>handlers[k].push(v)};
  const mod=load(reportsPath,'RelatoriosModule',{document:{getElementById:()=>root},Utils:{today:()=> '2026-12-06',currentMonth:()=> '2026-12'}});
  let renders=0;mod._render=()=>{renders++;};
  mod._bindEvents();mod._bindEvents();
  assert.equal(handlers.click.length,1);assert.equal(handlers.change.length,1);
  handlers.change[0]({target:{id:'rel-periodo',value:'semana'}});
  assert.equal(renders,1);
  assert.equal(mod._inPeriod('2026-11-30'),true);
  assert.equal(mod._inPeriod('2026-11-29'),false);
  assert.equal(mod._inPeriod('2026-12-07'),false);
  handlers.click[0]({target:{closest:()=>({dataset:{relTab:'cmv'}})}});
  assert.equal(mod._tab,'cmv');
  assert.equal(handlers.click.length,1);
});

test('Pix reconciliation fixture validates reference and test mode and does not accept partial payment', async () => {
  const src=file('server/src/services/payment-reconciliation.js')
    .replace(/^import[^\n]*\n/gm,'').replaceAll('export ','');
  const calls=[];
  const reconcile=runInNewContext(src+'\napplyPaymentSnapshot',{transitionOrderStatus:async(...args)=>calls.push(['transition',args[1]])});
  const order={id:'order-fixture',status:'Aguardando Pagamento',source:'Cardápio Digital',total:'34.90',order_number:10};
  const payment={id:'pay-fixture',order_id:order.id};
  const client={query:async(sql,args)=>{
    calls.push([sql,args]);
    if(sql.startsWith('SELECT * FROM order_payments')) return {rowCount:1,rows:[payment]};
    if(sql.startsWith('SELECT * FROM orders')) return {rowCount:1,rows:[order]};
    return {rowCount:1,rows:[]};
  }};
  const snapshot={status:'approved',feeAmount:1.2,payload:{external_reference:order.id,total_amount:'34.90',total_paid_amount:'30.00',live_mode:true}};
  await assert.rejects(reconcile(client,payment.id,{...snapshot,payload:{...snapshot.payload,external_reference:'different'}}),{code:'payment_reference_mismatch'});
  await assert.rejects(reconcile(client,payment.id,{...snapshot,payload:{...snapshot.payload,live_mode:false}}),{code:'sandbox_payment_for_live_order'});
  await reconcile(client,payment.id,snapshot);
  assert.equal(calls.filter(c=>c[0]==='transition').length,0);
  await reconcile(client,payment.id,{...snapshot,payload:{...snapshot.payload,total_paid_amount:'34.90'}});
  assert.equal(calls.filter(c=>c[0]==='transition')[0][1].nextStatus,'Pago');
  assert.match(calls.filter(c=>/^\s*INSERT INTO financial_entries/.test(c[0]))[0][0],/ON CONFLICT\(effect_key\)/);
});

test('reports renders product margin, critical stock and customer ticket from offline results', () => {
  const mod=load(reportsPath,'RelatoriosModule',{
    Utils:{escapeHtml:s=>String(s??''), displayCategory:s=>s, currency:n=>Number(n).toFixed(2),formatShortDate:s=>s},
    Stores:{config:{get:()=>({metas:{cmvMeta:35}})}}
  });
  mod._serverMode=true;
  mod._data={productCmv:[
    {nome:'Batata',categoria:'Teste',precoVenda:25,custo:10,custoCompleto:true,cmvPct:40},
    {nome:'Molho',categoria:'Teste',precoVenda:5,custo:null,custoCompleto:false,custoParcial:1,cmvPct:null},
  ],stock:[{nome:'Batata',categoria:'Teste',unidade:'kg',estoqueAtual:2,estoqueMinimo:3,custoUnitario:6}],
  clients:[{nome:'Cliente fixture',pedidos:2,total:60,ticketMedio:30,ultimo:'2026-12-06'}]};
  assert.match(mod._renderCMV(), /40.0%/);
  assert.match(mod._renderCMV(), /60.0%/);
  assert.match(mod._renderCMV(), /Ficha incompleta/);
  assert.match(mod._renderEstoque(), /Crítico/);
  assert.match(mod._renderEstoque(), /12.00/);
  assert.match(mod._renderClientes(), /Cliente fixture/);
  assert.match(mod._renderClientes(), /30.00/);
});

test('finance category summary keeps entry signs and isolates the selected month', () => {
  const mod=load(financePath,'FinanceiroModule',{Utils:{currentMonth:()=> '2026-12',currency:n=>Number(n).toFixed(2),escapeHtml:s=>String(s)}});
  const body=mod._renderDRE([
    {date:'2026-12-01',type:'Entrada',value:100,category:'Vendas'},
    {date:'2026-12-01',type:'Saída',value:-23,category:'Marketing'},
    {date:'2026-11-30',type:'Saída',value:-500,category:'Mês anterior'}
  ]);
  assert.match(body,/77.00/);
  assert.match(body,/\(23.00\)/);
  assert.doesNotMatch(body,/Mês anterior/);
});

test('dashboard route omits financial and stock figures when permissions are absent', async () => {
  const src=file('server/src/routes/dashboard.js').replace(/^import[^\n]*\n/gm,'').replace('export default ','');
  const register=runInNewContext(src+'\ndashboardRoutes',{requirePermission:x=>x});
  let handler;const queries=[];
  const db={query:async sql=>{
    queries.push(sql);
    if(sql.includes('monthly_sales'))return {rows:[{monthly_sales:'90.00',monthly:3,today:2}]};
    if(sql.includes('FROM financial_entries'))return {rows:[{category:'Vendas',entry_type:'Entrada',amount:'90.00'},{category:'CMV',entry_type:'Saída',amount:'-20.00'}]};
    return {rows:[{}]};
  }};
  await register({db, get:(url,options,fn)=>{assert.equal(options.preHandler,'orders.read');handler=fn;}});
  const limited=await handler({user:{permissions:['orders.read']}});
  assert.equal(limited.data.finance,null);
  assert.equal(limited.data.stock.length,0);
  assert.equal(queries.some(sql=>sql.includes('FROM financial_entries')),false);
  const owner=await handler({user:{permissions:['orders.read','stock.read','finance.read']}});
  assert.equal(owner.data.finance.revenue,90);
  assert.equal(owner.data.finance.profit,70);
  assert.equal(owner.data.finance.cmv,20);
});

const code = file("js/modules/operacao-servidor.js");
test('cash UI opens, posts supply/withdrawal and closes through intended routes', async () => {
let modal;const requests=[];let id=0;
const module=runInNewContext(code+'\nOperacaoModule;',{
  OperacaoModule:{},Utils:{escapeHtml:String},crypto:{randomUUID:()=>`fixture-${++id}`},
  UI:{openModal:x=>{modal=x},closeModal(){},toast(){}},
  API:{isServerMode:()=>true,_request:async(path,options)=>{requests.push([path,JSON.parse(options.body)]);return {};}}
});
module._data={cash:[],expected:70};module._load=async()=>{};
const action=(op)=>module._action({dataset:{op}});
await action('cash-open');await modal.onConfirm({amount:'10.00'});
module._data.cash=[{id:'session',closed_at:null}];
await action('cash-entry');await modal.onConfirm({amount:'30.00',reason:'teste'});
await action('cash-exit');await modal.onConfirm({amount:'15.00',reason:'volta'});
await action('cash-close');await modal.onConfirm({amount:'65.00'});
assert.deepEqual(requests,[
['/operations/cash/open',{id:'fixture-1',amount:10}],
['/operations/cash/session/movements',{amount:30,reason:'teste',id:'fixture-2',type:'entrada'}],
['/operations/cash/session/movements',{amount:15,reason:'volta',id:'fixture-3',type:'saida'}],
['/operations/cash/session/close',{amount:65}]
]);
});
test('cash movement retry following ambiguous network response does not change movement id',async()=>{
let modal,id=0;const requests=[];
const module=runInNewContext(code+'\nOperacaoModule;',{
 OperacaoModule:{},Utils:{escapeHtml:String},crypto:{randomUUID:()=>`fixture-${++id}`},
 UI:{openModal:x=>{modal=x},closeModal(){},toast(){}},
 API:{isServerMode:()=>true,_request:async(path,options)=>{requests.push(JSON.parse(options.body));if(requests.length===1)throw new Error('no response');return {};}}
});
module._data={cash:[{id:'session',closed_at:null}]};module._load=async()=>{};
await module._action({dataset:{op:'cash-entry'}});
await modal.onConfirm({amount:'20',reason:'teste'});await modal.onConfirm({amount:'20.00',reason:' teste '});
assert.equal(requests[0].id,requests[1].id);
await module._action({dataset:{op:'cash-entry'}});
await modal.onConfirm({amount:'20.00',reason:'teste'});
assert.notEqual(requests[1].id,requests[2].id);
});
