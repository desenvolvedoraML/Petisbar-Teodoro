import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const html=readFileSync(new URL('../../pages/pedidos.html',import.meta.url),'utf8');
const js=readFileSync(new URL('../../js/modules/venda-balcao.js',import.meta.url),'utf8');
function fixture(){
  const nodes=new Map(),saved=new Map(),calls=[];
  const node=id=>{
    if(!nodes.has(id))nodes.set(id,{checked:false,value:'',disabled:false,querySelector:()=>({}),addEventListener(){}});
    return nodes.get(id);
  };
  let request=async()=>({data:{orderNumber:9,total:16}});
  const context=vm.createContext({
    document:{getElementById:node},
    API:{_request:async(path,opts)=>{
      calls.push([path,opts?.body?JSON.parse(opts.body):null]);return request(path,opts);
    }},
    AbortSignal,crypto:{randomUUID},Utils:{currency:n=>String(n)},
    sessionStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)},
  });
  vm.runInContext(js,context);
  return {ui:vm.runInContext('VendaBalcao',context),node,calls,saved,setReply:fn=>{request=fn;}};
}
test('venda rápida está ligada à página de pedidos e escapa descrição do catálogo',()=>{
  assert.match(html,/id="btn-venda-balcao"/);assert.match(html,/id="venda-balcao"/);
  const {ui,node}=fixture();
  ui.products=[{id:'x',name:'<script>',category:'Cervejas',sale_price:8}];
  ui.renderProducts();
  assert.match(node('counter-products').innerHTML,/&lt;script&gt;/);
  assert.doesNotMatch(node('counter-products').innerHTML,/<script>/);
});
test('só confirma venda revisada e a repetição após timeout mantém os mesmos dados',async()=>{
  const {ui,node,calls,saved,setReply}=fixture();
  ui.lines=[{productId:'cerveja',quantity:2,options:{}}];
  ui.quote={total:16,alcohol:true};
  node('counter-payment').value='PIX';
  node('counter-paid').checked=true;
  ui.renderState();assert.equal(node('counter-submit').disabled,true);
  node('counter-adult').checked=true;ui.renderState();
  assert.equal(node('counter-submit').disabled,false);
  setReply(async()=>{throw Error('timeout');});
  await ui.finish();
  assert.match(node('counter-info').textContent,/Não|Sem confirmação/);
  assert.equal(saved.size,1);
  setReply(async()=>({data:{orderNumber:9,total:16}}));
  await ui.finish();
  assert.deepEqual(calls[0],calls[1]);
  assert.equal(saved.size,0);assert.match(node('counter-info').textContent,/#9 concluída/);
});
