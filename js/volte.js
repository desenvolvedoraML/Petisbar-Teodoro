(() => {
  const token=location.hash.slice(1);
  const valid=/^[0-9a-f]{32}$/.test(token);
  const demo=token==='demo';
  const canvas=document.getElementById('scratch-canvas'),ctx=canvas.getContext('2d');
  const button=document.getElementById('reveal'),section=document.getElementById('benefit');
  const status=document.getElementById('reward-status'),order=document.getElementById('reward-order');
  let strokes=0,revealed=false;
  if(ctx){
    ctx.fillStyle='#e5b95a';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle='#392511';ctx.font='bold 37px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText('RASPE AQUI',canvas.width/2,canvas.height/2);
    const scratch=event=>{
      if(event.type==='pointermove'&&!event.buttons)return;
      const bounds=canvas.getBoundingClientRect();
      ctx.globalCompositeOperation='destination-out';
      ctx.beginPath();ctx.arc((event.clientX-bounds.left)*canvas.width/bounds.width,(event.clientY-bounds.top)*canvas.height/bounds.height,25,0,Math.PI*2);ctx.fill();
      if(++strokes>=15)void reveal();
    };
    canvas.addEventListener('pointerdown',scratch);canvas.addEventListener('pointermove',scratch);
  }
  async function reveal(){
    if(revealed)return;
    revealed=true;
    document.getElementById('scratch').hidden=true;button.hidden=true;section.hidden=false;
    if(demo){
      status.textContent='Demonstração. Nenhum benefício real será gerado.';
      order.href='/api/v1/storefront-preview/cardapio#batidinha=demo';order.textContent='Abrir cardápio privado de teste (ERP)';order.hidden=false;return;
    }
    if(!valid){status.textContent='Este QR não é válido.';return;}
    status.textContent='Conferindo seu benefício…';
    try{
      const response=await fetch('/api/v1/public/reorder-reward/validate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),cache:'no-store',signal:AbortSignal.timeout(8000)});
      if(!response.ok)throw new Error();
      const {data}=await response.json();
      if(data.story){location.replace('./raspadinha-story.html#'+token);return;}
      const messages={pending:'Seu benefício fica disponível assim que o pedido anterior for concluído.',expired:'O prazo deste benefício terminou.',used:'Este benefício já foi usado.',invalid:'Este QR não é válido.'};
      if(data.state==='ready'){
        const date=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short'}).format(new Date(data.expiresAt));
        status.textContent='Benefício disponível até '+date+'.';
        order.href='./cardapio.html#batidinha='+token;order.hidden=false;
      }else status.textContent=messages[data.state]||messages.invalid;
    }catch{
      status.textContent='Não foi possível consultar agora. Você pode tentar novamente.';
      button.textContent='Tentar novamente';button.hidden=false;revealed=false;
    }
  }
  button.addEventListener('click',reveal);
})();
