import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const js = readFileSync(new URL('../../js/pedido.js', import.meta.url), 'utf8');
function page(stored = null) {
  const requests=[], listeners={};
  const element = () => {
    const classes = new Set(['hidden']);
    return { classList:{add: item => classes.add(item),remove: item => classes.delete(item),contains: item => classes.has(item)},
      removeAttribute(name){delete this[name]},set textContent(value){this.innerHTML=value},get textContent(){return this.innerHTML}};
  };
  const result = element();
  const input = {value:'',addEventListener(event,callback){listeners[event]=callback}};
  const form = {addEventListener(event,callback){listeners[event]=callback}};
  const elements = {'#track-result':result,'#track-token':input,'#track-form':form};
  const pix = Object.fromEntries(['panel','message','qr','code','code-label','copy','ticket','load'].map(key => [key,element()]));
  for (const [key,value] of Object.entries(pix)) elements[key === 'panel' ? '#track-pix' : '#track-pix-' + key] = value;
  runInNewContext(js,{
    document:{querySelector:id=>elements[id]},
    location:{origin:'https://example.test',pathname:'/pages/pedido.html'},
    localStorage:{getItem:()=>stored},AbortController,AbortSignal, URL,
    fetch:(url,options)=>new Promise(resolve=>requests.push({resolve,url,options,signal:options.signal})),
  });
  return {result,input,requests,pix,submit:()=>listeners.submit({preventDefault(){}}),type:()=>listeners.input()};
}
const order = number => ({data:{order_number:number,status:'Pronto',total:30,items:[],history:[]}});
const respond = (request,body,status=200) => request.resolve({ok:status===200,status,json:async()=>body});
const settle = () => new Promise(resolve => setImmediate(resolve));

test('newer tracking result cannot be overwritten by older in-flight response', async () => {
  const {result,input,requests,submit} = page();
  input.value='a'.repeat(32);submit();
  input.value='b'.repeat(32);submit();
  assert.equal(requests[0].signal.aborted,true);
  assert.equal(requests[1].url,'https://example.test/api/v1/public/orders/track/'+'b'.repeat(32));
  respond(requests[1],order(222)); await settle();
  respond(requests[0],order(111)); await settle();
  assert.match(result.innerHTML,/#222/);
  assert.doesNotMatch(result.innerHTML,/#111/);
});

test('distinguishes missing order from temporary tracking outage and aborts on edit', async () => {
  const {result,input,requests,submit,type} = page();
  input.value='bad';submit();
  assert.equal(requests.length,0);
  input.value='a'.repeat(32);submit();
  respond(requests[0],{error:'order_not_found'},404); await settle();
  assert.match(result.textContent,/localizar este pedido/);
  input.value='b'.repeat(32);submit();
  respond(requests[1],{error:'server_error'},500); await settle();
  assert.match(result.textContent,/consultar agora/);
  input.value='c'.repeat(32);submit();
  input.value='changed';type();
  assert.equal(requests[2].signal.aborted,true);
});

const pixOrder = pixState => ({data:{...order(333).data,id:'order-333',status:'Aguardando Pagamento',pixState}});

test('reabertura do pedido permite recuperar Pix somente após o clique e repete no mesmo pedido', async () => {
  const token = 'a'.repeat(64);
  const {pix,requests} = page(token);
  assert.equal(requests.length,1);
  respond(requests[0],pixOrder('action'));await settle();
  assert.equal(pix.load.classList.contains('hidden'),false);
  assert.equal(requests.length,1);
  const first = pix.load.onclick();
  respond(requests[1],{error:'provider_error'},503);await first;
  assert.match(pix.message.textContent,/continua registrado/);
  const retry = pix.load.onclick();
  assert.equal(requests[2].url,'https://example.test/api/v1/public/orders/order-333/pix');
  assert.equal(requests[2].options.method,'POST');
  assert.deepEqual(JSON.parse(requests[2].options.body),{trackingToken:token});
  assert.equal(requests[2].url,requests[1].url);
  respond(requests[2],{data:{state:'action',qrCode:'pix-teste',qrCodeBase64:'YWJj',ticketUrl:'javascript:alert(1)'}});await retry;
  assert.equal(pix.code.value,'pix-teste');
  assert.equal(pix.qr.src,'data:image/png;base64,YWJj');
  assert.equal(pix.ticket.classList.contains('hidden'),true);
});

test('trocar pedido cancela a recuperação em andamento e não mostra código de outro pedido', async () => {
  const {pix,input,requests,submit,type} = page('a'.repeat(64));
  respond(requests[0],pixOrder('action'));await settle();
  const loading = pix.load.onclick();
  input.value = 'b'.repeat(64);type();submit();
  assert.equal(requests[1].signal.aborted,true);
  respond(requests[2],pixOrder('paid'));await settle();
  respond(requests[1],{data:{state:'action',qrCode:'NAO EXIBIR'}});await loading;
  assert.match(pix.message.textContent,/confirmado/);
  assert.equal(pix.load.classList.contains('hidden'),true);
  assert.equal(pix.code.value,'');
});

test('Pix que expira antes do clique não exibe código armazenado nem permite pagar', async () => {
  const {pix,requests} = page('a'.repeat(64));
  respond(requests[0],pixOrder('action'));await settle();
  const loading = pix.load.onclick();
  respond(requests[1],{data:{state:'unavailable',qrCode:'NAO EXIBIR'}});await loading;
  assert.match(pix.message.textContent,/não está mais disponível/);
  assert.equal(pix.load.classList.contains('hidden'),true);
  assert.equal(pix.code.value,'');
});
