import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const js = readFileSync(new URL('../../js/pedido.js', import.meta.url), 'utf8');
function page() {
  const requests=[], listeners={};
  const result = {classList:{add(){},remove(){}},set textContent(value){this.innerHTML=value},get textContent(){return this.innerHTML}};
  const input = {value:'',addEventListener(event,callback){listeners[event]=callback}};
  const form = {addEventListener(event,callback){listeners[event]=callback}};
  const elements = {'#track-result':result,'#track-token':input,'#track-form':form};
  runInNewContext(js,{
    document:{querySelector:id=>elements[id]},
    location:{origin:'https://example.test',pathname:'/pages/pedido.html'},
    localStorage:{getItem:()=>null},AbortController,AbortSignal,
    fetch:(url,options)=>new Promise(resolve=>requests.push({resolve,url,signal:options.signal})),
  });
  return {result,input,requests,submit:()=>listeners.submit({preventDefault(){}}),type:()=>listeners.input()};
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
