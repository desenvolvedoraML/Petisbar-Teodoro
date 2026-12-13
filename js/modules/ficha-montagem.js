/* Ficha para a bancada: visualização/exportação local, sem alterar a receita. */
const FichaMontagem = (() => {
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const potatoes = category => /\bbatatas? recheadas?\b/.test(norm(category));
  const packaging = name => /\b(pote|embalagem|tampa|sacola|guardanapo|etiqueta|talher)\b/.test(norm(name));
  const base = name => /batata.*amass|pure.*batata|massa.*batata/.test(norm(name));
  const quantities = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 6 });

  function resolve(items, ingredients, recipes) {
    return items.map((item, index) => {
      const name = ingredients.find(i => i.id === item.ingredienteId)?.nome ||
        recipes.find(i => i.id === item.preparacaoId)?.name;
      const value = Number(item.quantidade);
      const unit = String(item.unidade || '').trim();
      return { key: index, name: name || 'Item sem identificação', valid: !!name && value > 0 && Number.isFinite(value) && !!unit,
        quantity: value > 0 && Number.isFinite(value) && unit ? quantities.format(value) + ' ' + unit : 'Quantidade não informada',
        type: packaging(name) ? 'kit' : base(name) ? 'base' : 'layer' };
    });
  }

  const palette = ['#ccb092', '#c07742', '#f4cc67', '#9e532f', '#e6aa4c'];
  function render(canvas, product, rows, pack = '', potPhoto = null) {
    const w = 1240, h = Math.max(770, 310 + rows.length * 102);
    canvas.width = w; canvas.height = h;
    const c = canvas.getContext('2d');
    const label = (s, x, y, size, color, weight = 400, max) => {
      c.fillStyle = color; c.font = weight + ' ' + size + 'px sans-serif';
      c.fillText(s, x, y, max);
    };
    const ellipse = (x, y, rx, ry, color) => {
      c.fillStyle = color; c.beginPath(); c.ellipse(x,y,rx,ry,0,0,2*Math.PI); c.fill();
    };
    c.fillStyle='#fffaf2'; c.fillRect(0,0,w,h);
    c.fillStyle='#191511'; c.fillRect(0,0,w,158);
    c.fillStyle='#b89047'; c.fillRect(0,158,w,8);
    label('PETISBAR TEODORO  /  FICHA DE MONTAGEM',52,54,24,'#e4c687',700);
    label(product,52,113,45,'#ffffff',700,1136);
    label('MONTE DA BASE PARA CIMA',52,211,22,'#6b4823',700);

    const spacing=Math.min(86,(h-350)/Math.max(1,rows.length));
    const x=274, bottom=h-166;
    if(potPhoto){
      const factor=Math.min(322/potPhoto.naturalWidth,105/potPhoto.naturalHeight);
      const pw=potPhoto.naturalWidth*factor,ph=potPhoto.naturalHeight*factor;
      c.drawImage(potPhoto,x-pw/2,bottom-ph/2,pw,ph);
    }else{
      ellipse(x,bottom+55,158,16,'#eadcc7');
      c.fillStyle='#231f1b'; c.beginPath();
      c.moveTo(109,bottom-4); c.lineTo(139,bottom+52); c.quadraticCurveTo(x,bottom+80,409,bottom+52);
      c.lineTo(439,bottom-4); c.closePath(); c.fill();
      ellipse(x,bottom-4,165,35,'#39312b');
      ellipse(x,bottom-6,148,25,'#191511');
    }
    rows.forEach((row,i)=>{
      const y=bottom-70-i*spacing, color=row.type==='base'?'#e9cf92':palette[i%palette.length];
      ellipse(x,y+10,144,25,'#8a6247'); ellipse(x,y,144,24,color);
      ellipse(x,y-3,118,15,color);
      ellipse(119,y,20,20,'#33271b');
      label(String(i+1),109,y+8,22,'#fff',700,21);

      const ly=236+i*102;
      c.fillStyle=i%2===0?'#f4ead9':'#fffaf2'; c.fillRect(494,ly,694,94);
      label(String(i+1).padStart(2,'0'),514,ly+45,28,'#80581d',700);
      label(row.name,580,ly+38,33,'#211a13',700,579);
      label(row.quantity,580,ly+73,24,'#654a30',500,579);
    });
    label(pack || 'Pote ilustrativo',56,h-53,25,'#3c3025',700,413);
    label('Uso interno · confira a ficha técnica antes de montar.',494,h-53,20,'#684b2c',400,675);
    return canvas;
  }

  function open(product, rows) {
    const dialog=document.createElement('dialog');
    dialog.className='ficha-montagem';
    dialog.setAttribute('aria-labelledby','ficha-montagem-title');
    dialog.innerHTML=`<form method="dialog"><button class="btn btn-ghost">Fechar</button></form>
      <h2 id="ficha-montagem-title">Ficha visual de montagem</h2>
      <p>Organize os itens visíveis, da primeira à última camada. Retire o que é apenas embalagem ou insumo de preparo; isso não muda a ficha técnica.</p>
      <ol data-layer-list></ol>
      <label>Embalagem (da ficha técnica)<select data-pack></select></label>
      <label>Foto do pote (opcional, escolhida só para este PNG)
        <input data-pot type="file" accept="image/png,image/jpeg,image/webp"></label>
      <canvas data-preview aria-label="Prévia da ficha em camadas"></canvas>
      <label class="ficha-montagem__check"><input data-confirm type="checkbox"> Conferi a ordem e as quantidades das camadas</label>
      <p data-status role="status"></p>
      <button class="btn btn-primary" data-download type="button" disabled>Baixar PNG</button>`;
    document.body.append(dialog);
    const q = s => dialog.querySelector(s);
    const preview=q('[data-preview]'), list=q('[data-layer-list]'), confirm=q('[data-confirm]'), button=q('[data-download]');
    const packSelect=q('[data-pack]'), status=q('[data-status]');
    const packs=rows.filter(x=>x.type==='kit');
    packSelect.add(new Option('Sem embalagem identificada',''));
    for(const p of packs) packSelect.add(new Option(p.name, String(p.key)));
    const knownPot=packs.find(p=>/\bpote\b/.test(norm(p.name)));
    if(knownPot) packSelect.value=String(knownPot.key);
    const layers=rows.filter(r=>r.type!=='kit').sort((a,b)=>Number(b.type==='base')-Number(a.type==='base')).map(r=>({...r,include:true}));
    let photo=null, photoLoading=false;
    const update = (reset=true) => {
      if(reset) confirm.checked=false;
      const chosen=layers.filter(r=>r.include);
      const pack=packs.find(p=>String(p.key)===packSelect.value);
      render(preview,product.nome,chosen,pack?.name,photo);
      const ready=!!chosen.length && chosen.every(r=>r.valid);
      status.textContent=ready?'':chosen.length?'Ajuste os itens sem quantidade ou identificação na ficha técnica, ou exclua-os se não forem camadas.':'Selecione pelo menos uma camada.';
      button.disabled=!ready||!confirm.checked||photoLoading;
    };
    const build = () => {
      list.replaceChildren();
      layers.forEach((row,i)=>{
        const li=document.createElement('li'), label=document.createElement('label'), include=document.createElement('input');
        include.type='checkbox'; include.checked=row.include;
        include.addEventListener('change',()=>{row.include=include.checked;update();});
        label.append(include, document.createTextNode(row.name+' · '+row.quantity)); li.append(label);
        for(const [delta,caption] of [[-1,'↑'],[1,'↓']]){
          const move=document.createElement('button'); move.type='button'; move.textContent=caption;
          move.setAttribute('aria-label',(delta<0?'Antecipar ':'Adiar ')+row.name);
          move.disabled=!layers[i+delta];
          move.addEventListener('click',()=>{
            [layers[i],layers[i+delta]]=[layers[i+delta],layers[i]];
            build();update();
          });
          li.append(move);
        }
        list.append(li);
      });
    };
    confirm.addEventListener('change',()=>update(false));
    packSelect.addEventListener('change',()=>update());
    q('[data-pot]').addEventListener('change', async e=>{
      const file=e.target.files[0];
      photo=null;photoLoading=false;update();
      if(!file)return;
      if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>8*1024*1024){status.textContent='Escolha uma foto PNG, JPG ou WebP de até 8 MB.';return;}
      const url=URL.createObjectURL(file);
      photoLoading=true;button.disabled=true;
      try{
        const image=new Image();image.src=url;await image.decode();
        if(e.target.files[0]===file){photo=image;photoLoading=false;update();}
      }catch{if(e.target.files[0]===file){photoLoading=false;update();status.textContent='Não consegui abrir essa foto.';}}finally{URL.revokeObjectURL(url);}
    });
    button.addEventListener('click',()=>{
      if(button.disabled)return;
      button.disabled=true;
      preview.toBlob(blob=>{
        if(!blob){update(false);status.textContent='Não consegui gerar o PNG. Tente novamente.';return;}
        const url=URL.createObjectURL(blob), a=document.createElement('a');
        a.href=url; a.download='montagem-'+(norm(product.nome).replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'petisbar')+'.png';
        document.body.append(a); a.click(); a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),30000);update(false);
      },'image/png');
    });
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    build();update();dialog.showModal();
    return dialog;
  }
  return { potatoes, resolve, render, open };
})();
