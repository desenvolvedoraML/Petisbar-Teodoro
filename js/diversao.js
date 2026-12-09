import { node, get } from './vitrine.js';

const board = document.querySelector('#memory-board');
const memoryStart = document.querySelector('#memory-start');
const memoryStatus = document.querySelector('#memory-status');
const memoryCount = document.querySelector('#memory-count');
let hideCards;
// Imagens do cardápio são preferidas; fotos locais mantêm o jogo disponível sem conexão com a API.
let photos = [
  ['Batata recheada','../assets/products/batatas-recheadas-referencia.jpg'],
  ['Açaí','../assets/catalogo/acai-300ml.webp'],
  ['Petiscos','../assets/products/petiscos-referencia.jpg'],
  ['Refrigerante','../assets/catalogo/refrigerante-lata.webp'],
  ['Água','../assets/catalogo/agua-sem-gas.webp'],
  ['Energético','../assets/catalogo/monster-energy.webp'],
];
get('/public/catalog').then(({data}) => {
  const chosen = data.filter(p => /^batatas recheadas$/i.test(p.category) && p.photo_url).slice(0,5);
  const acai = data.find(p => p.category === 'Açaí' && p.photo_url);
  if (chosen.length === 5 && acai) photos = [...chosen,acai].map(p => [p.name, new URL(p.photo_url, location.origin).href]);
}).catch(() => {});
function startMemory() {
  clearTimeout(hideCards);
  const cards = [...photos,...photos];
  for (let i=cards.length-1;i>0;i--) { const j=Math.floor(Math.random()*(i+1)); [cards[i],cards[j]]=[cards[j],cards[i]]; }
  let first=null,pairs=0,moves=0,busy=false;
  memoryStart.textContent='Recomeçar'; memoryCount.textContent='0 / 6'; memoryStatus.textContent='Escolha duas cartas.'; board.replaceChildren();
  cards.forEach(([name,src],index) => {
    const card=node('button','✦'); card.type='button'; card.setAttribute('aria-label',`Carta ${index+1}, virada para baixo`);
    const hide=()=>{card.textContent='✦';card.setAttribute('aria-label',`Carta ${index+1}, virada para baixo`)};
    card.addEventListener('click',()=>{
      if(busy||first?.card===card||card.disabled)return;
      const img=node('img'); img.src=src; img.alt=''; card.replaceChildren(img); card.setAttribute('aria-label',`Carta ${index+1}: ${name}`);
      if(!first){first={card,name,hide};return;}
      moves++;
      if(first.name===name){first.card.disabled=card.disabled=true;first.card.classList.add('matched');card.classList.add('matched');first=null;pairs++;memoryCount.textContent=`${pairs} / 6`;memoryStatus.textContent=pairs===6?`Muito bem! Você encontrou todos os pares em ${moves} jogadas.`:'Par encontrado! Continue assim.';return;}
      busy=true;memoryStatus.textContent='Quase! Tente outro par.';hideCards=setTimeout(()=>{first.hide();hide();first=null;busy=false},900);
    });board.append(card);
  });
}
memoryStart.addEventListener('click',startMemory);
startMemory();

const questions=[
 {question:'Em qual região brasileira o açaí é tradicional?',options:['Norte','Sul','Sudeste'],answer:0},
 {question:'Qual ingrediente dá nome à batata recheada?',options:['Milho','Batata','Mandioca'],answer:1},
 {question:'Onde você acompanha o status da sua compra neste site?',options:['Diversão','Cardápio','Pedidos'],answer:2}
];
const quizStart=document.querySelector('#quiz-start'),quizQuestion=document.querySelector('#quiz-question'),quizStatus=document.querySelector('#quiz-status');
quizStart.addEventListener('click',()=>{
 let index=0,points=0;quizStart.textContent='Recomeçar';
 function show(){quizQuestion.replaceChildren();quizStatus.textContent='';const q=questions[index];
  if(!q){quizQuestion.append(node('p',`Você acertou ${points} de ${questions.length}!`),node('span',points===questions.length?'Mandou bem demais!':'Que tal tentar mais uma vez?'));quizStart.focus();return;}
  quizQuestion.append(node('p',`PERGUNTA ${index+1} DE ${questions.length}`,'quiz-progress'),node('p',q.question));const options=node('div','','quiz-options');
  q.options.forEach((label,i)=>{const button=node('button',label);button.type='button';button.addEventListener('click',()=>{if(i===q.answer)points++;quizStatus.textContent=i===q.answer?'Acertou! ✨':`Boa tentativa! A resposta é ${q.options[q.answer]}.`;options.querySelectorAll('button').forEach((b,n)=>{b.disabled=true;if(n===q.answer)b.classList.add('correct');else if(n===i)b.classList.add('wrong')});const next=node('button',index===questions.length-1?'Ver resultado →':'Próxima pergunta →','vitrine-button');next.type='button';next.addEventListener('click',()=>{index++;show()});quizQuestion.append(next);next.focus()});options.append(button)});quizQuestion.append(options);
 }show();
});

const stage=document.querySelector('#runner-stage'),potato=document.querySelector('#runner-potato'),obstacles=document.querySelector('#runner-obstacles'),overlay=document.querySelector('#runner-overlay'),runnerStart=document.querySelector('#runner-start'),jumpButton=document.querySelector('#runner-jump'),runnerStatus=document.querySelector('#runner-status'),scoreEl=document.querySelector('#runner-score');
let running=false,frame=0,last=0,elapsed=0,spawn=0,y=0,velocity=0,items=[],score=0;
function jump(){if(running&&y===0){velocity=590;runnerStatus.textContent='Boa! Continue desviando dos garfos.'}}
function finish(){running=false;cancelAnimationFrame(frame);overlay.hidden=false;overlay.querySelector('strong').textContent=`Fim de jogo! ${Math.floor(score)} pontos`;overlay.querySelector('span').textContent='A batatinha encontrou um garfo. Vamos de novo?';runnerStart.textContent='Jogar novamente →';runnerStatus.textContent=`Fim de jogo. Você fez ${Math.floor(score)} pontos.`;}
function tick(time){if(!running)return;const dt=Math.min((time-last)/1000,.04);last=time;elapsed+=dt;score+=dt*10;scoreEl.textContent=Math.floor(score);velocity-=1550*dt;y=Math.max(0,y+velocity*dt);if(y===0)velocity=0;potato.style.transform=`translateY(${-y}px)`;spawn-=dt;
 if(spawn<=0){const el=node('div','🍴','obstacle');el.setAttribute('aria-hidden','true');obstacles.append(el);items.push({el,x:stage.clientWidth});spawn=1.5+Math.random()*.65;}
 const speed=Math.min(300,190+elapsed*2);
 for(const item of items){item.x-=speed*dt;item.el.style.left=`${item.x}px`;const left=stage.clientWidth*.12;if(item.x<left+42&&item.x+24>left+10&&y<36){finish();return;}}
 items=items.filter(item=>{if(item.x < -60){item.el.remove();return false}return true});frame=requestAnimationFrame(tick);
}
function start(){cancelAnimationFrame(frame);items=[];obstacles.replaceChildren();elapsed=0;spawn=1.2;y=0;velocity=0;score=0;scoreEl.textContent='0';potato.style.transform='';overlay.hidden=true;running=true;last=performance.now();runnerStatus.textContent='A corrida começou! Toque para pular.';frame=requestAnimationFrame(tick)}
runnerStart.addEventListener('click',e=>{e.stopPropagation();start()});jumpButton.addEventListener('click',jump);stage.addEventListener('pointerdown',e=>{if(e.target===runnerStart)return;jump()});document.addEventListener('keydown',e=>{if((e.code==='Space'||e.code==='ArrowUp')&&running&&!/BUTTON|INPUT|TEXTAREA/.test(document.activeElement.tagName)){e.preventDefault();jump()}});document.addEventListener('visibilitychange',()=>{if(document.hidden&&running)finish()});
