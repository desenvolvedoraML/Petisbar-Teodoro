import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const js = readFileSync(new URL('../../js/minha-conta.js', import.meta.url), 'utf8');
function fixture(replies,hash='') {
  const nodes=new Map(), requests=[];
  const node=id=>{
    if(!nodes.has(id)){
      const classes=new Set(id==='#account-content'?['hidden']:[]);
      const handlers={};
      nodes.set(id,{
        classList:{contains:key=>classes.has(key),add:key=>classes.add(key),remove:key=>classes.delete(key),toggle:(key,on)=>on?classes.add(key):classes.delete(key)},
        addEventListener:(event,handle)=>{handlers[event]=handle},handlers,
        innerHTML:'',textContent:'',replaceChildren(){this.innerHTML=''},querySelectorAll:()=>[],querySelector:key=>node(key),
      });
    }
    return nodes.get(id);
  };
  let reloads=0;
  runInNewContext(js,{
    location:{origin:'https://example.test',hash,pathname:'/pages/minha-conta.html',search:'',reload:()=>reloads++},history:{replaceState(){}},document:{querySelector:node},
    fetch:async url=>{
      requests.push(new URL(url).pathname);
      const next=replies.shift();
      if(!next)throw new Error('unexpected request');
      return {ok:next[0]<400,status:next[0],json:async()=>next[1]};
    },
  });
  return {node,requests,reloads:()=>reloads};
}
const me={customer:{name:'Teste',email:'fixture@example.test'}};
const stamps={data:{balance:3,pending:1,target:10,available:0}};
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('customer history error keeps login and allows an isolated retry',async()=>{
  const {node,requests}=fixture([[200,me],[200,stamps],[503,{error:'unavailable'}],[200,me],[200,stamps],[200,{data:[]}]]);
  await settle();
  assert.equal(node('#account-content').classList.contains('hidden'),false);
  assert.equal(node('#account-login').classList.contains('hidden'),true);
  assert.match(node('#account-orders').innerHTML,/Tentar novamente/);
  node('[data-reload-orders]').handlers.click();
  await settle();
  assert.match(node('#account-orders').innerHTML,/ainda não possui pedidos/);
  assert.equal(requests.length,6);
});

test('expired history session returns to login with a reason',async()=>{
  const {node}=fixture([[200,me],[200,stamps],[401,{error:'unauthorized'}]]);
  await settle();
  assert.equal(node('#account-content').classList.contains('hidden'),true);
  assert.match(node('#login-message').textContent,/sessão expirou/);
});

test('failure to log out is visible and does not falsely reload',async()=>{
  const {node,reloads}=fixture([[200,me],[200,stamps],[200,{data:[]}],[503,{error:'unavailable'}]]);
  await settle();
  await node('#logout').handlers.click();
  assert.match(node('#account-message').textContent,/Não foi possível sair/);
  assert.equal(reloads(),0);
});

test('valid guest stamp link claims after login and shows balance privately',async()=>{
  const {node,requests}=fixture([[200,me],[200,{data:{status:'Entregue'}}],[200,stamps],[200,{data:[]}]],'#selo='+'a'.repeat(64));
  await settle();
  assert.deepEqual(requests, ['/api/v1/customer/auth/me','/api/v1/customer/stamps/claim','/api/v1/customer/stamps','/api/v1/customer/orders']);
  assert.match(node('#account-message').textContent,/já está no cartão/);
  assert.match(node('#stamps-summary').textContent,/3 de 10 selos.*1 aguardando/);
  assert.equal((node('#stamps-grid').innerHTML.match(/is-earned/g)||[]).length,3);
});
