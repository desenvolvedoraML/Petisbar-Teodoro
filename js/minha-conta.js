const api=path=>`${location.origin}/api/v1${path}`;const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const login=document.querySelector('#account-login'),content=document.querySelector('#account-content'),message=document.querySelector('#login-message'),requestForm=document.querySelector('#login-request'),verifyForm=document.querySelector('#login-verify'),ordersBox=document.querySelector('#account-orders'),detailBox=document.querySelector('#account-detail');let email='';
const call=async(path,options={})=>{const response=await fetch(api(path),{credentials:'include',headers:{Accept:'application/json','Content-Type':'application/json',...(options.headers||{})},...options});const body=await response.json().catch(()=>({}));if(!response.ok){const error=new Error(body.error||`http_${response.status}`);error.status=response.status;throw error}return body};
const showMessage=text=>{message.textContent=text};
const claimFromUrl=(location.hash||'').match(/^#selo=([0-9a-f]{64})$/)?.[1];
let pendingStampClaim=claimFromUrl||null;
try{
  if(claimFromUrl)sessionStorage.setItem('petisbar.pendingStampClaim',claimFromUrl);
  const stored=sessionStorage.getItem('petisbar.pendingStampClaim');
  if(!pendingStampClaim&&/^[0-9a-f]{64}$/.test(stored||''))pendingStampClaim=stored;
}catch{}
const clearStampClaim=()=>{pendingStampClaim=null;try{sessionStorage.removeItem('petisbar.pendingStampClaim')}catch{}};
if(claimFromUrl)history.replaceState(null,'',location.pathname+location.search);
if(pendingStampClaim)showMessage('Entre para vincular este pedido à sua conta. O selo será creditado quando o pedido for concluído.');

async function loadStampCard(){
  const message=document.querySelector('#account-message');
  if(pendingStampClaim){
    try{
      const result=await call('/customer/stamps/claim',{method:'POST',body:JSON.stringify({token:pendingStampClaim})});
      clearStampClaim();
      message.textContent=['Entregue','Concluído'].includes(result.data.status)
        ?'Pedido vinculado. Seu selo já está no cartão.':'Pedido vinculado. O selo entra no cartão assim que o pedido for concluído.';
    }catch(error){
      if(error.status===404){clearStampClaim();message.textContent='O link do selo expirou, foi usado por outra conta ou o pedido foi cancelado.';}
      else { message.textContent='Não foi possível guardar seu selo agora. Tente novamente antes de fechar esta página.';const retry=document.createElement('button');retry.type='button';retry.textContent='Tentar guardar o selo';retry.className='account-button';retry.addEventListener('click',()=>loadAccount(),{once:true});message.append(' ',retry);}
    }
  }
  const summary=document.querySelector('#stamps-summary'),grid=document.querySelector('#stamps-grid'),order=document.querySelector('#stamps-order');
  try{
    const {data}=await call('/customer/stamps');
    const count=Math.min(data.target,data.balance);
    summary.textContent=data.available>0
      ?`${data.available} cortesia${data.available===1?' disponível':'s disponíveis'} · ${data.balance} selos`
      :`${count} de ${data.target} selos`;
    if(data.pending)summary.textContent+=` · ${data.pending} aguardando conclusão`;
    grid.innerHTML=Array.from({length:data.target},(_,i)=>`<span class="stamp-dot ${i<count?'is-earned':''}">${i<count?'✓':i+1}</span>`).join('');
    order.classList.toggle('hidden',data.available<1);
  }catch{summary.textContent='Não foi possível carregar seus selos agora.';grid.replaceChildren();order.classList.add('hidden');}
}

async function loadAccount(){
  let me;
  try{
    me=await call('/customer/auth/me');
  }catch(error){
    login.classList.remove('hidden');content.classList.add('hidden');
    if(error.status!==401)showMessage('Não foi possível consultar sua conta agora. Tente novamente em instantes.');
    return;
  }
  login.classList.add('hidden');content.classList.remove('hidden');
  document.querySelector('#account-name').textContent=me.customer.display_name||me.customer.name||'Cliente';
  document.querySelector('#account-email').textContent=me.customer.email;
  await loadStampCard();
  try{
    const result=await call('/customer/orders');const rows=result.data||[];
    ordersBox.innerHTML=`<strong>Meus pedidos</strong>${rows.length?`<div class="account-orders">${rows.map(order=>`<button class="account-order" data-id="${esc(order.id)}" type="button"><span>Pedido #${esc(order.order_number)}</span><span>${esc(order.status)} · R$ ${Number(order.total).toFixed(2).replace('.',',')}</span></button>`).join('')}</div>`:'<span>Você ainda não possui pedidos.</span>'}`;
    const selectedOrder = location.search && new URLSearchParams(location.search).get('pedido');
    if (selectedOrder && rows.some(order => order.id === selectedOrder)) loadDetail(selectedOrder);
    if (['#account-stamps','#account-orders'].includes(location.hash)) {
      document.querySelector(location.hash)?.scrollIntoView?.();
    }
    ordersBox.querySelectorAll('[data-id]').forEach(button=>button.addEventListener('click',()=>loadDetail(button.dataset.id)));
  }catch(error){
    if(error.status===401){
      login.classList.remove('hidden');content.classList.add('hidden');
      showMessage('Sua sessão expirou. Entre novamente para consultar seus pedidos.');
      return;
    }
    ordersBox.innerHTML='<strong>Meus pedidos</strong><span>Não foi possível carregar o histórico agora.</span><button class="account-button" type="button" data-reload-orders>Tentar novamente</button>';
    ordersBox.querySelector('[data-reload-orders]')?.addEventListener('click',()=>loadAccount());
  }
}
async function loadDetail(id){const status=document.querySelector('#account-message');status.textContent='';try{const result=await call(`/customer/orders/${encodeURIComponent(id)}`);const order=result.data;detailBox.classList.remove('hidden');detailBox.innerHTML=`<h2>Pedido #${esc(order.order_number)}</h2>
<p><strong>${esc(order.status)}</strong></p>
<dl class="vitrine-order-facts">
  <div><dt>Data do pedido</dt><dd>${esc(new Date(order.created_at).toLocaleString('pt-BR'))}</dd></div>
  <div><dt>Total</dt><dd>${esc(Number(order.total).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}))}</dd></div>
  ${order.payment_method ? `<div><dt>Pagamento</dt><dd>${esc(order.payment_method)}</dd></div>` : ''}
  ${order.fulfillment_type ? `<div><dt>Modalidade</dt><dd>${esc(({entrega:'Entrega',retirada:'Retirada',mesa:'Mesa'})[order.fulfillment_type]||order.fulfillment_type)}</dd></div>` : ''}
</dl><ul>${order.items.map(item=>`<li>${esc(Number(item.quantity).toLocaleString('pt-BR'))} × ${esc(item.name)}</li>`).join('')}</ul><h3>Linha do tempo</h3>
${order.history?.length ? `<ol class="vitrine-timeline">${order.history.map(step=>`<li><strong>${esc(step.status)}</strong><time>${esc(new Date(step.created_at).toLocaleString('pt-BR'))}</time></li>`).join('')}</ol>` : '<p>Nenhuma etapa disponível no histórico.</p>'}
<button class="account-button" data-reorder type="button">Pedir novamente</button>`;detailBox.querySelector('[data-reorder]').addEventListener('click',()=>{const combos=(order.promotions||[]).filter(p=>p.rule_type==='combo'),comboIds=new Set(combos.map(p=>p.id)),items=order.items.filter(item=>!comboIds.has(item.promotion_application_id)&&!item.options?._petisbarGift&&!(Number(item.subtotal)===0&&/ — Cortesia da próxima compra$/.test(item.name))).map(item=>({productId:item.product_id,name:item.name,quantity:item.quantity,options:item.options}));const selections=combos.filter(p=>Array.isArray(p.item_snapshot)).map(p=>({promotionId:p.promotion_id,selections:[...new Map(p.item_snapshot.map(item=>[item.groupId,item.groupId])).keys()].map(groupId=>({groupId,items:p.item_snapshot.filter(item=>item.groupId===groupId).reduce((list,item)=>{const existing=list.find(row=>row.productId===item.productId&&JSON.stringify(row.options||{})===JSON.stringify(item.options||{}));if(existing)existing.quantity++;else list.push({productId:item.productId,quantity:1,options:item.options||{}});return list},[])}))}));localStorage.setItem('petisbar.reorderItems',JSON.stringify(items));localStorage.setItem('petisbar.reorderCombos',JSON.stringify(selections));location.href='../cardapio.html'+(location.search && new URLSearchParams(location.search).has('mesa')?'?'+new URLSearchParams({mesa:new URLSearchParams(location.search).get('mesa')}):'')});detailBox.scrollIntoView?.({block:'nearest'})}catch{status.textContent='Não foi possível carregar este pedido.'}}
requestForm.addEventListener('submit',async event=>{event.preventDefault();const data=new FormData(requestForm);email=String(data.get('email')).trim().toLowerCase();try{await call('/customer/auth/request-login',{method:'POST',body:JSON.stringify({email,name:String(data.get('name')||'').trim()})});requestForm.classList.add('hidden');verifyForm.classList.remove('hidden');showMessage('Código enviado. Confira seu e-mail.')}catch{showMessage('Não foi possível enviar o código.')}});
verifyForm.addEventListener('submit',async event=>{event.preventDefault();const data=new FormData(verifyForm);try{await call('/customer/auth/verify',{method:'POST',body:JSON.stringify({email,code:String(data.get('code')).trim()})});await loadAccount()}catch{showMessage('Código inválido ou expirado.')}});
document.querySelector('#logout').addEventListener('click',async()=>{
  try{await call('/customer/auth/logout',{method:'POST'});location.reload()}
  catch(error){
    if(error.status===401){location.reload();return}
    document.querySelector('#account-message').textContent='Não foi possível sair agora. Tente novamente.';
  }
});loadAccount();
