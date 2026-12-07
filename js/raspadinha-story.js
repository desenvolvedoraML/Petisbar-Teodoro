'use strict';
const $=id=>document.getElementById(id);
const token=location.hash.slice(1);
let state='scratch',reference='',progress=0,W=0,H=0;
function write(next){
 state=next;
 const stage=state==='scratch'?0:state==='revealed'?1:2;
 $('initial').hidden=stage!==0;$('prize').hidden=stage!==1;$('statusView').hidden=stage!==2;
 document.querySelectorAll('.steps i').forEach((e,i)=>e.classList.toggle('on',i<=stage));
}
async function check(){
 write('checking');
 for(const id of ['enter','refresh','order','retry'])$(id).hidden=true;
 $('statusTitle').textContent='Conferindo…';$('statusText').textContent='';
 if(!/^[a-f0-9]{32}$/.test(token)){write('invalid');$('statusTitle').textContent='QR inválido';return}
 try{
  const r=await fetch('/api/v1/public/reorder-reward/validate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),cache:'no-store',signal:AbortSignal.timeout(8000)});
  if(!r.ok)throw new Error();
  const {data}=await r.json();
  const [{state:kind},messages]=[data,{
   login_required:['Entre pra continuar','Use a mesma conta do pedido que recebeu a comanda. Depois, volte aqui e toque em Conferir meu benefício.'],
   pending:['Seu pedido ainda está a caminho','Volte depois que o pedido anterior for concluído.'],
   expired:['Prazo encerrado','Os 14 dias dessa raspadinha terminaram.'],
   used:['Benefício já usado','Essa batidinha já foi resgatada.'],
   invalid:['Raspadinha indisponível','Confirme o QR da sua comanda e a conta usada no pedido original.']
  }];
  if(!data.story&&kind!=='invalid'){location.replace('/volte.html#'+token);return}
  if(kind==='story_required'&&/^PB-[A-F0-9]{12}$/.test(data.reference||'')){
   reference=data.reference;write('revealed');$('prize').classList.add('pop');$('prizeTitle').focus({preventScroll:true});burst();return;
  }
  if(kind==='ready'&&data.story){
   write('ready');$('statusTitle').textContent='Batidinha liberada!';
   const expires=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short'}).format(new Date(data.expiresAt));
   $('statusText').textContent='Resgate até '+expires+' em um pedido a partir de R$ 59.';
   $('order').href='/cardapio.html#batidinha='+token;$('order').hidden=false;return;
  }
  write(kind);const [title,msg]=messages[kind]||messages.invalid;
  $('statusTitle').textContent=title;$('statusText').textContent=msg;
  $('enter').hidden=kind!=='login_required';$('refresh').hidden=!['login_required','pending','invalid'].includes(kind);
 }catch{
  write('error');$('statusTitle').textContent='Tente novamente';$('statusText').textContent='Não conseguimos consultar sua raspadinha agora.';$('refresh').hidden=false;
 }
}
const canvas=$('scratch'), g=canvas.getContext('2d'), area=$('ticket'); let dragging=false,last=null,cells=new Set();
const reduce=matchMedia('(prefers-reduced-motion: reduce)');
function paint(){
 if(state!=='scratch'||!area.clientWidth)return;
 W=area.clientWidth;H=area.clientHeight;const px=Math.min(devicePixelRatio||1,2);canvas.width=W*px;canvas.height=H*px;g.scale(px,px);
 const gold=g.createLinearGradient(0,0,W,H);gold.addColorStop(0,'#896326');gold.addColorStop(.31,'#d4ad4f');gold.addColorStop(.54,'#f0cf77');gold.addColorStop(.75,'#c59b46');gold.addColorStop(1,'#8c6824');g.fillStyle=gold;g.fillRect(0,0,W,H);
 g.strokeStyle='#54370e2e';g.lineWidth=1;for(let i=-H;i<W;i+=13){g.beginPath();g.moveTo(i,0);g.lineTo(i+H,H);g.stroke()}
 g.fillStyle='#1b1409';g.textAlign='center';g.textBaseline='middle';g.font='44px "Bebas Neue", sans-serif';g.fillText('✦  RASPE AQUI  ✦',W/2,H/2-7);g.font='700 14px Montserrat, sans-serif';g.fillText('Passe o dedo para descobrir',W/2,H/2+31);cells.clear();progress=0;$('meter').style.width='0%';
}
function burst(){
 if(reduce.matches)return;
 for(let i=0;i<22;i++){const e=document.createElement('i'),a=2*Math.PI*i/22,r=60+Math.random()*110;e.className='piece';e.style.setProperty('--x',Math.cos(a)*r+'px');e.style.setProperty('--y',Math.sin(a)*r+35+'px');e.style.setProperty('--r',(i%2?1:-1)*(190+i*10)+'deg');e.style.background=i%4===0?'#f7f4ec':i%3===0?'#c18b33':'';$('sparkles').append(e);e.addEventListener('animationend',()=>e.remove(),{once:true})}
}
function reveal(){if(state!=='scratch')return;dragging=false;void check()}
function erase(e){
 const r=canvas.getBoundingClientRect(), x=e.clientX-r.left,y=e.clientY-r.top;const [lx,ly]=last||[x-.1,y];
 g.save();g.globalCompositeOperation='destination-out';g.lineWidth=55;g.lineCap='round';g.beginPath();g.moveTo(lx,ly);g.lineTo(x,y);g.stroke();g.restore();last=[x,y];
 const len=Math.max(1,Math.ceil(Math.hypot(x-lx,y-ly)/12));
 for(let i=0;i<=len;i++){const ax=lx+(x-lx)*i/len,ay=ly+(y-ly)*i/len;for(let cy=0;cy<6;cy++)for(let cx=0;cx<12;cx++)if(Math.hypot(ax-(cx+.5)*W/12,ay-(cy+.5)*H/6)<31)cells.add(cy*12+cx)}
 progress=Math.min(100,Math.round(cells.size/25*100));$('meter').style.width=progress+'%';
 if(progress>=100)reveal();
}
canvas.addEventListener('pointerdown',e=>{if(state!=='scratch')return;dragging=true;last=null;canvas.setPointerCapture(e.pointerId);erase(e)});
canvas.addEventListener('pointermove',e=>{if(dragging)erase(e)});
for(const event of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(event,()=>{dragging=false;last=null});
new ResizeObserver(()=>{if(state==='scratch'&&area.clientWidth!==W)paint()}).observe(area);
$('reveal').onclick=reveal;
function closeStory(){if(typeof $('storyDialog').close==='function')$('storyDialog').close();else $('storyDialog').removeAttribute('open')}
$('closeStory').onclick=closeStory;
$('refresh').onclick=check;
$('retry').onclick=()=>{write('revealed');$('prizeTitle').focus()};
$('share').onclick=()=>{if(typeof $('storyDialog').showModal==='function')$('storyDialog').showModal();else $('storyDialog').setAttribute('open','');prepareArt()};
$('published').onclick=()=>{closeStory();write('checking_story');$('statusTitle').textContent='Aguardando conferência';$('statusText').textContent='Depois de postar e marcar a loja, volte aqui para consultar. Não é preciso enviar código.';$('order').hidden=true;$('enter').hidden=true;$('refresh').hidden=false;$('retry').hidden=false};
let artFile=null,artUrl='',artRef='',loadingRef='';
function clearArt(){
 if(artUrl)URL.revokeObjectURL(artUrl);
 artFile=null;artUrl='';artRef='';$('storyTools').hidden=true;
}
async function prepareArt(){
 const ref=reference;
 if((artFile&&artRef===ref)||loadingRef===ref)return;
 clearArt();loadingRef=ref;$('feedback').textContent='Preparando sua arte…';
 try{
   const base=new Image();base.src='/assets/raspadinha/story.webp';await base.decode();
   const output=document.createElement('canvas');output.width=1080;output.height=1920;
   const x=output.getContext('2d');x.drawImage(base,0,0,1080,1920);
   x.font='700 24px Montserrat, system-ui, sans-serif';
   const label='REF. '+ref;const width=x.measureText(label).width+29;
   x.fillStyle='#171316';x.fillRect(87,1680,width,44);
   x.strokeStyle='#906d40';x.strokeRect(87,1680,width,44);
   x.fillStyle='#f0c372';x.textBaseline='middle';x.fillText(label,101,1703);
   const blob=await new Promise((resolve,reject)=>output.toBlob(result=>result?resolve(result):reject(new Error('story-format')),'image/png'));
   if(ref!==reference)return;
   artFile=new File([blob],'petisbar-raspadinha.png',{type:'image/png'});
   artRef=ref;artUrl=URL.createObjectURL(blob);
   $('art').src=output.toDataURL('image/png');$('art').alt='Raspei. Ganhei! Story do Petisbar. Referência: '+ref+'.';
   $('download').href=$('openArt').href=artUrl;
   $('storyTools').hidden=false;$('sendArt').disabled=false;$('feedback').textContent='';
 }catch{
   if(ref===reference)$('feedback').textContent='Não deu pra preparar a imagem. Feche e abra esta janela para tentar de novo.';
 }finally{if(loadingRef===ref)loadingRef=''}
}
$('sendArt').onclick=async()=>{if(!artFile||!navigator.canShare?.({files:[artFile]})||!navigator.share){$('feedback').textContent='Salve a imagem em PNG e selecione nos Fotos ao criar seu Story.';return}
 try{await navigator.share({files:[artFile]});$('feedback').textContent='No Instagram, adicione a menção @petisbarteodoro e publique o Story.'}catch(e){$('feedback').textContent=e.name==='AbortError'?'Compartilhamento cancelado.':'Salve o PNG para adicionar pelo app do Instagram.'}};
write('scratch');paint();document.fonts.ready.then(()=>{if(!cells.size)paint()});

