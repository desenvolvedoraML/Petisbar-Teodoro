const api=path=>`${location.origin}/api/v1${path}`;const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const login=document.querySelector('#account-login'),content=document.querySelector('#account-content'),message=document.querySelector('#login-message'),requestForm=document.querySelector('#login-request'),verifyForm=document.querySelector('#login-verify'),ordersBox=document.querySelector('#account-orders'),detailBox=document.querySelector('#account-detail');let email='';
const call=async(path,options={})=>{const response=await fetch(api(path),{credentials:'include',headers:{Accept:'application/json','Content-Type':'application/json',...(options.headers||{})},...options});const body=await response.json().catch(()=>({}));if(!response.ok){const error=new Error(body.error||`http_${response.status}`);error.status=response.status;throw error}return body};
const showMessage=text=>{message.textContent=text};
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
  try{
    const result=await call('/customer/orders');const rows=result.data||[];
    ordersBox.innerHTML=`<strong>Meus pedidos</strong>${rows.length?`<div class="account-orders">${rows.map(order=>`<button class="account-order" data-id="${esc(order.id)}" type="button"><span>Pedido #${esc(order.order_number)}</span><span>${esc(order.status)} · R$ ${Number(order.total).toFixed(2).replace('.',',')}</span></button>`).join('')}</div>`:'<span>Você ainda não possui pedidos.</span>'}`;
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
async function loadDetail(id){const status=document.querySelector('#account-message');status.textContent='';try{const result=await call(`/customer/orders/${encodeURIComponent(id)}`);const order=result.data;detailBox.classList.remove('hidden');detailBox.innerHTML=`<strong>Pedido #${esc(order.order_number)}</strong><span>Status: ${esc(order.status)} · Total: R$ ${Number(order.total).toFixed(2).replace('.',',')}</span><ul>${order.items.map(item=>`<li>${esc(Number(item.quantity).toLocaleString('pt-BR'))} × ${esc(item.name)}</li>`).join('')}</ul><button class="account-button" data-reorder type="button">Pedir novamente</button>`;detailBox.querySelector('[data-reorder]').addEventListener('click',()=>{const combos=(order.promotions||[]).filter(p=>p.rule_type==='combo'),comboIds=new Set(combos.map(p=>p.id)),items=order.items.filter(item=>!comboIds.has(item.promotion_application_id)).map(item=>({productId:item.product_id,name:item.name,quantity:item.quantity,options:item.options}));const selections=combos.filter(p=>Array.isArray(p.item_snapshot)).map(p=>({promotionId:p.promotion_id,selections:[...new Map(p.item_snapshot.map(item=>[item.groupId,item.groupId])).keys()].map(groupId=>({groupId,items:p.item_snapshot.filter(item=>item.groupId===groupId).reduce((list,item)=>{const existing=list.find(row=>row.productId===item.productId&&JSON.stringify(row.options||{})===JSON.stringify(item.options||{}));if(existing)existing.quantity++;else list.push({productId:item.productId,quantity:1,options:item.options||{}});return list},[])}))}));localStorage.setItem('petisbar.reorderItems',JSON.stringify(items));localStorage.setItem('petisbar.reorderCombos',JSON.stringify(selections));location.href='../cardapio.html'})}catch{status.textContent='Não foi possível carregar este pedido.'}}
requestForm.addEventListener('submit',async event=>{event.preventDefault();const data=new FormData(requestForm);email=String(data.get('email')).trim().toLowerCase();try{await call('/customer/auth/request-login',{method:'POST',body:JSON.stringify({email,name:String(data.get('name')||'').trim()})});requestForm.classList.add('hidden');verifyForm.classList.remove('hidden');showMessage('Código enviado. Confira seu e-mail.')}catch{showMessage('Não foi possível enviar o código.')}});
verifyForm.addEventListener('submit',async event=>{event.preventDefault();const data=new FormData(verifyForm);try{await call('/customer/auth/verify',{method:'POST',body:JSON.stringify({email,code:String(data.get('code')).trim()})});await loadAccount()}catch{showMessage('Código inválido ou expirado.')}});
document.querySelector('#logout').addEventListener('click',async()=>{
  try{await call('/customer/auth/logout',{method:'POST'});location.reload()}
  catch(error){
    if(error.status===401){location.reload();return}
    document.querySelector('#account-message').textContent='Não foi possível sair agora. Tente novamente.';
  }
});loadAccount();
