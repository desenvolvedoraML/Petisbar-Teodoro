/* Venda de bebidas já entregues: o ERP confirma preço, estoque e financeiro. */
const VendaBalcao = {
  products:[], lines:[], quote:null, selected:null, busy:false, pending:null, bound:false,
  $: id => document.getElementById(id),
  esc: value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  request(path,body) {
    return API._request('/orders/counter-sale'+path,body?{method:'POST',body:JSON.stringify(body),signal:AbortSignal.timeout(12000)}:{signal:AbortSignal.timeout(12000)});
  },
  bind(enabled,onSaved) {
    const button=this.$('btn-venda-balcao');
    button.hidden=!enabled;
    if(!enabled)return;
    this.onSaved=onSaved;
    button.onclick=()=>this.open();
    if(this.bound)return;
    this.bound=true;
    const dialog=this.$('venda-balcao');
    dialog.addEventListener('cancel',event=>{if(this.busy)event.preventDefault();});
    dialog.addEventListener('click',event=>{
      const target=event.target.closest('button');
      if(!target)return;
      if(target.matches('[data-counter-close]')&&!this.busy){dialog.close();return;}
      if(target.id==='counter-submit'){void this.finish();return;}
      if(this.busy||this.pending)return;
      if(target.dataset.counterProduct){this.select(target.dataset.counterProduct);return;}
      if(target.matches('[data-counter-add]')){void this.addOptions();return;}
      if(target.matches('[data-counter-cancel]')){this.selected=null;this.options();return;}
      if(target.dataset.counterChange!==undefined){
        const line=this.lines[Number(target.dataset.counterChange)];
        if(line){line.quantity=Math.min(100,line.quantity+Number(target.dataset.delta));this.lines=this.lines.filter(item=>item.quantity>0);void this.requote();}
      }
    });
    this.$('counter-search').addEventListener('input',()=>this.renderProducts());
    for(const id of ['counter-payment','counter-paid','counter-adult'])this.$(id).addEventListener('change',()=>this.renderState());
  },
  async open(){
    const dialog=this.$('venda-balcao');
    if(dialog.open)return;
    this.products=[];this.lines=[];this.quote=null;this.selected=null;this.pending=null;
    try{this.pending=JSON.parse(sessionStorage.getItem('petisbar-venda-balcao-pendente')||'null');}catch{}
    this.$('counter-search').value='';
    this.$('counter-payment').value='';
    this.$('counter-paid').checked=false;this.$('counter-adult').checked=false;
    this.$('counter-info').textContent='Carregando bebidas…';this.busy=true;
    this.renderProducts();this.options();this.renderState();dialog.showModal();
    try {
      this.products=(await this.request('/catalog')).data;
      if(this.pending){
        this.lines=this.pending.items;
        this.$('counter-info').textContent='Há uma venda sem resposta. Confira no ERP usando o mesmo registro, sem lançar outra.';
      }else this.$('counter-info').textContent=this.products.length?'':'Nenhuma bebida ativa cadastrada.';
    }catch(error){this.$('counter-info').textContent=this.message(error);}
    finally{this.busy=false;this.renderProducts();this.renderState();}
  },
  renderProducts(){
    const norm=s=>String(s).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
    const search=norm(this.$('counter-search').value);
    this.$('counter-products').innerHTML=this.products.filter(p=>norm(p.name+' '+p.category).includes(search)).map(p=>
      `<button type="button" class="btn btn-secondary" data-counter-product="${this.esc(p.id)}" ${this.busy||this.pending?'disabled':''}>${this.esc(p.name)} <small>${p.option_groups?.length?'Escolher opções':this.esc(Utils.currency(Number(p.sale_price)))}</small></button>`).join('');
  },
  select(id){
    const p=this.products.find(product=>product.id===id);
    if(!p)return;
    if(!p.option_groups?.length){void this.add(p,{});return;}
    this.selected=p;this.options();
    this.$('counter-options').querySelector('input')?.focus();
  },
  options(){
    const p=this.selected;
    this.$('counter-options').innerHTML=p?`<section class="counter-options-box"><strong>${this.esc(p.name)}</strong>${p.option_groups.map((group,n)=>
      `<fieldset data-counter-group="${n}"><legend>${this.esc(group.label)}${group.required?' (obrigatório)':''}</legend>${group.options.filter(o=>!o.fulfillmentType||o.fulfillmentType==='retirada').map(o=>
        `<label><input class="counter-variant" type="${group.type==='checkbox'?'checkbox':'radio'}" name="counter-group-${n}" value="${this.esc(o.value)}"> ${this.esc(o.label)}</label>`).join('')}</fieldset>`).join('')}
      <button type="button" class="btn btn-primary" data-counter-add>Adicionar bebida</button>
      <button type="button" class="btn btn-ghost" data-counter-cancel>Cancelar escolha</button></section>`:'';
  },
  async addOptions(){
    const p=this.selected;
    if(!p)return;
    const options={};
    for(const [n,group] of p.option_groups.entries()){
      const nodes=[...this.$('counter-options').querySelectorAll(`[data-counter-group="${n}"] input:checked`)];
      if(!nodes.length&&group.required){
        this.$('counter-info').textContent='Escolha: '+group.label;
        this.$('counter-options').querySelector(`[data-counter-group="${n}"] input`)?.focus();return;
      }
      if(nodes.length)options[group.key]=group.type==='checkbox'?nodes.map(node=>node.value):nodes[0].value;
    }
    this.selected=null;this.options();await this.add(p,options);
  },
  async add(p,options){
    const item=this.lines.find(l=>l.productId===p.id&&JSON.stringify(l.options)===JSON.stringify(options));
    if(item)item.quantity=Math.min(100,item.quantity+1);
    else if(this.lines.length<40)this.lines.push({productId:p.id,quantity:1,options});
    await this.requote();
  },
  async requote(){
    this.quote=null;this.busy=true;this.$('counter-paid').checked=false;
    this.renderProducts();this.renderState();
    try{
      this.$('counter-info').textContent='';
      if(this.lines.length){
        this.quote=(await this.request('/quote',{items:this.lines})).data;
        if(this.quote.stockWarning)this.$('counter-info').textContent=this.message({code:this.quote.stockWarning});
      }
    }catch(error){this.$('counter-info').textContent=this.message(error);}
    finally{this.busy=false;this.renderProducts();this.renderState();}
  },
  renderState(){
    const lock=this.busy||Boolean(this.pending);
    this.$('counter-items').innerHTML=this.lines.length?this.lines.map((line,i)=>{
      const p=this.products.find(product=>product.id===line.productId);
      const labels=(p?.option_groups||[]).flatMap(g=>[line.options[g.key]].flat().filter(Boolean).map(v=>g.options.find(o=>o.value===v)?.label||v));
      return `<div class="counter-row"><div><strong>${line.quantity}× ${this.esc(p?.name||line.productId)}</strong><small>${this.esc(labels.join(' · '))}</small></div>
        <div><button type="button" class="btn btn-ghost" aria-label="Reduzir quantidade de ${this.esc(p?.name||'bebida')}" data-counter-change="${i}" data-delta="-1" ${lock?'disabled':''}>−</button>
        <button type="button" class="btn btn-ghost" aria-label="Aumentar quantidade de ${this.esc(p?.name||'bebida')}" data-counter-change="${i}" data-delta="1" ${lock?'disabled':''}>+</button></div></div>`;
    }).join(''):'<p>Nenhuma bebida adicionada.</p>';
    const total=this.pending?.expectedTotal??this.quote?.total;
    this.$('counter-total').textContent=total==null?'—':Utils.currency(total);
    for(const id of ['counter-search','counter-payment','counter-adult','counter-paid'])this.$(id).disabled=lock;
    this.$('counter-adult-line').hidden=!this.quote?.alcohol;
    const submit=this.$('counter-submit');
    submit.textContent=this.pending?'Conferir ou repetir a mesma venda':'Concluir venda';
    submit.disabled=this.busy||(!this.pending&&(!this.quote?.total||this.quote.stockWarning||
      !this.$('counter-payment').value||!this.$('counter-paid').checked||(this.quote.alcohol&&!this.$('counter-adult').checked)));
    this.$('venda-balcao').querySelector('[data-counter-close]').disabled=this.busy;
  },
  async finish(){
    const button=this.$('counter-submit');
    if(this.busy||button.disabled)return;
    if(!this.pending){
      this.pending={items:JSON.parse(JSON.stringify(this.lines)),expectedTotal:this.quote.total,requestKey:crypto.randomUUID(),
        paymentMethod:this.$('counter-payment').value,paymentConfirmed:true,adultConfirmed:this.$('counter-adult').checked};
      try{sessionStorage.setItem('petisbar-venda-balcao-pendente',JSON.stringify(this.pending));}catch{}
    }
    this.busy=true;this.renderProducts();this.renderState();
    try{
      const {data}=await this.request('',this.pending);
      this.clearPending();this.lines=[];this.quote=null;this.$('counter-paid').checked=false;this.$('counter-adult').checked=false;
      this.$('counter-info').textContent=`Venda #${data.orderNumber} concluída · ${Utils.currency(data.total)}.`;
      try{this.onSaved?.(data);}catch{/* A venda já foi concluída; não tente gravá-la de novo. */}
    }catch(error){
      if(error.status>=400&&error.status<500&&![401,403,408,429].includes(error.status)){
        this.clearPending();this.$('counter-paid').checked=false;
        if(error.code==='counter_price_changed'){await this.requote();}
      }
      this.$('counter-info').textContent=this.pending?'Sem confirmação. Use o botão para conferir ou repetir a mesma venda; não registre outra.':this.message(error);
    }finally{this.busy=false;this.renderProducts();this.renderState();}
  },
  clearPending(){
    this.pending=null;
    try{sessionStorage.removeItem('petisbar-venda-balcao-pendente');}catch{}
  },
  message(error){
    return ({
      counter_cash_closed:'Abra o caixa em Operação antes de registrar uma venda em dinheiro.',
      counter_price_changed:'O preço mudou no ERP. Confira o novo total antes de concluir.',
      counter_stock_unconfigured:'A montagem ou o gelo do copão ainda não tem baixa configurada. Vincule as opções às fichas ou ao estoque no ERP.',
      counter_adult_confirmation:'Confirme a idade do cliente antes de concluir.',
      counter_request_reused:'O registro não corresponde a esta venda. Confira a lista de pedidos antes de lançar novamente.',
      insufficient_stock:'Não há estoque suficiente. Confira a quantidade.',
      insufficient_ingredient_stock:'Falta ingrediente para esta montagem.',
      stock_recipe_incomplete:'Confira o estoque e a ficha técnica deste item.',
      product_options_required:'Escolha as opções obrigatórias da bebida.',
      product_unavailable:'Bebida indisponível. Feche e reabra a tela para atualizar.',
      authentication_required:'Entre novamente no ERP para continuar.',
    })[error.code]||'Não foi possível validar a venda. Confira os dados e tente novamente.';
  },
};
