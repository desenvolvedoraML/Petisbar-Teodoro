'use strict';
(() => {
  const $=id=>document.getElementById(id);
  const status=$('status'),input=$('reference'),approve=$('approve'),proof=$('proof');
  let found='',busy=false;
  const states={invalid:'Raspadinha indisponível.',used:'A batidinha já foi resgatada.',expired:'O prazo já acabou.',pending:'O pedido original ainda não foi concluído.',ready:'Story confirmado. Benefício liberado somente para a conta do pedido original.',story_required:'Aguardando conferência.'};
  function reset(){found='';approve.hidden=true;$('proof-wrap').hidden=true;proof.checked=false}
  async function load(confirmed){
    if(busy)return;
    const ref=input.value.trim().toUpperCase();
    if(!/^PB-[A-F0-9]{12}$/.test(ref)){reset();status.textContent='Confira a referência impressa na arte.';return}
    if(confirmed&&(!proof.checked||found!==ref))return;
    else if(!confirmed)reset();
    busy=true;approve.disabled=true;status.textContent='Consultando…';
    try{
      const {data}=await API._request('/orders/story-rewards/review',{method:'POST',body:JSON.stringify({reference:ref,approve:confirmed})});
      status.textContent='Pedido #'+data.orderNumber+'. '+(states[data.state]||states.invalid);
      if(data.state==='story_required'&&input.value.trim().toUpperCase()===ref){
        found=ref;approve.hidden=false;$('proof-wrap').hidden=false;
      }else reset();
    }catch(e){
      reset();
      status.textContent=e.status===404?'Não achei essa referência.':e.status===403?'Sua conta não tem permissão para conferir Stories.':'Não foi possível consultar agora.';
    }finally{busy=false;approve.disabled=false}
  }
  input.oninput=()=>{reset();status.textContent=''};
  $('story-review').onsubmit=e=>{e.preventDefault();void load(false)};
  approve.onclick=()=>void load(true);
})();
