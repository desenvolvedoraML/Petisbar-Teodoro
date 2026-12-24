const Cardapio = {
  privatePreview: false, storefront: null, rewardToken:null, stampGiftAvailable:false, loyaltyAvailable:false, reorderShortcuts: [], reorderChecked: false,
  apiActive: false, products: [], promotions: [], cart: new Map(), productOptions: new Map(), flavoredIce: new Map(), combos: new Map(), pendingCustomization: null, pendingCombo: null, pendingComboCounts: new Map(), category: 'Todos', search: '', deliveryFee: 0, coupon: null, quote: null, quoteError: null, quoteSequence: 0, quoteBusy: false, tableNumber: '', fulfillmentType: null, refreshPromise: null, submitting: false, postalLookupSequence: 0, postalLookupValue: '',
  normalizePostalCode(value){return String(value||'').replace(/\D/g,'').slice(0,8)},
  deliveryAreaUnavailableMessage(){return 'Poxa, ainda não entregamos nessa região. Estamos trabalhando para ampliar nossa área e esperamos atender você em breve!'},
  async lookupAddressByPostalCode(value){const postalCode=String(value||'').replace(/\D/g,'');if(postalCode.length!==8){this.postalLookupSequence++;this.postalLookupValue='';return}if(postalCode===this.postalLookupValue)return;this.postalLookupValue=postalCode;const sequence=++this.postalLookupSequence,status=document.getElementById('postal-code-status');if(status)status.textContent='Buscando endereço…';try{const response=await fetch(`https://viacep.com.br/ws/${postalCode}/json/`,{headers:{Accept:'application/json'},cache:'no-store',signal:AbortSignal.timeout(6000)});if(!response.ok)throw new Error('postal_lookup_failed');const address=await response.json();if(sequence!==this.postalLookupSequence)return;if(address.erro){if(status)status.textContent='CEP não encontrado. Confira os números ou preencha o endereço manualmente.';return}const fields={city:address.localidade,street:address.logradouro,district:address.bairro};for(const [name,value] of Object.entries(fields)){const field=document.querySelector(`[name="${name}"]`);if(field&&value&&(!field.value||field.dataset.cepAutofilled==='true')){field.value=value;field.dataset.cepAutofilled='true'}}if(status)status.textContent=this.deliveryForPostalCode(postalCode)?'Endereço encontrado. Confira e complete o número e o complemento.':this.deliveryAreaUnavailableMessage()}catch{if(sequence===this.postalLookupSequence&&status)status.textContent='Não foi possível buscar o CEP agora. Você pode preencher o endereço manualmente.'}},
  deliveryForPostalCode(value){const postalCode=this.normalizePostalCode(value),zones=this.storefront?.deliveryZones?.zones||[];const zone=zones
    .filter(item=>String(item?.prefixo||'').replace(/\D/g,'')&&postalCode.startsWith(String(item.prefixo).replace(/\D/g,'')))
    .sort((a,b)=>String(b.prefixo).length-String(a.prefixo).length)[0];if(!zone)return null;const customerFee=Number(this.storefront?.deliveryZones?.customerFee??7.9),freeAbove=Number(this.storefront?.deliveryZones?.freeAbove??59.9);return{fee:Number.isFinite(customerFee)&&customerFee>=0?customerFee:7.9,freeAbove:Number.isFinite(freeAbove)&&freeAbove>0?freeAbove:59.9,zone:String(zone.nome||zone.prefixo)}},
  deliveryFeeFor(subtotal,deliveryResult){if(!deliveryResult)return 0;return Number(subtotal)>=deliveryResult.freeAbove?0:deliveryResult.fee},
  money(value){return new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(value)},
  couponMinimum: 69.9, couponCodeVisible: 'PETIS10',
  couponProgressMessage(subtotal){
    const value=Math.round((Number(subtotal)||0)*100)/100;
    if(!(value>0))return '';
    if(this.coupon?.code===this.couponCodeVisible)return `Cupom ${this.couponCodeVisible} aplicado: 10% OFF no seu pedido.`;
    if(value>=this.couponMinimum)return `Você atingiu ${this.money(this.couponMinimum)}: aplique o cupom ${this.couponCodeVisible} e ganhe 10% OFF.`;
    return `Faltam ${this.money(Math.round((this.couponMinimum-value)*100)/100)} pra ganhar 10% OFF com o cupom ${this.couponCodeVisible} (a partir de ${this.money(this.couponMinimum)}).`;
  },
  couponProgressPercent(subtotal){
    const value=Math.round((Number(subtotal)||0)*100)/100;
    if(!(value>0))return 0;
    if(this.coupon?.code===this.couponCodeVisible||value>=this.couponMinimum)return 100;
    return Math.min(100,Math.round((value/this.couponMinimum)*1000)/10);
  },
  renderCouponProgress(){
    const element=document.getElementById('coupon-progress');if(!element)return;
    const subtotal=this.quote?.subtotalNormal??this.subtotal();
    const message=this.apiActive?this.couponProgressMessage(subtotal):'';
    const percent=this.couponProgressPercent(subtotal);
    const messageElement=document.getElementById('coupon-progress-message');
    if(messageElement)messageElement.textContent=message;else element.textContent=message;
    const bar=document.getElementById('coupon-progress-bar');
    if(bar){bar.style=bar.style||{};bar.style.width=`${percent}%`}
    const track=document.getElementById('coupon-progress-track');
    if(track&&track.setAttribute)track.setAttribute('aria-valuenow',String(Math.round(percent)));
    const current=document.getElementById('coupon-progress-current');
    if(current)current.textContent=this.money(Math.min(Math.max(Number(subtotal)||0,0),this.couponMinimum));
    element.classList.toggle('is-complete',percent>=100);
    element.classList.toggle('hidden',!message);
    if(message&&Number(subtotal)>=this.couponMinimum&&this.coupon?.code!==this.couponCodeVisible){
      const input=document.getElementById('coupon-code');
      if(input&&!String(input.value||'').trim())input.value=this.couponCodeVisible;
    }
  },
  escape(value){const el=document.createElement('div');el.textContent=String(value??'');return el.innerHTML},
  isReferencePhoto(value) {
    return /^(?:\.\.?\/|\/)?assets\/catalogo\//.test(value || '');
  },
  photoMarkup(value, className) {
    if (!value || /^(?:\.\.?\/|\/)?assets\/(?:products|promotions)\//i.test(value)) return '';
    try {
      const url = new URL(value.replace(/^\.\.\//, './'), document.baseURI);
      if (url.protocol !== 'https:' && url.origin !== location.origin) return '';
      const src = location.hostname.endsWith('github.io') && url.pathname.startsWith('/api/v1/')
        ? this.endpoint(url.pathname.slice('/api/v1'.length) + url.search) : url.href;
      return `<img class="${className}${this.isReferencePhoto(value)?' catalog-reference-photo':''}" src="${this.escape(src)}" alt="" loading="lazy">`;
    } catch { return ''; }
  },
  endpoint(path){
    if(this.privatePreview){
      if(path==='/public/storefront')path='/storefront-preview/storefront';
      if(path==='/public/orders')path='/storefront-preview/orders';
      return new URL('/api/v1'+path,location.href).href;
    }
    const apiOrigin=location.hostname.endsWith('github.io') ? 'https://177-153-67-250.nip.io' : '';
    return apiOrigin ? `${apiOrigin.replace(/\/$/,'')}/api/v1${path}` : new URL(`./api/v1${path}`,location.href).href;
  },
  async fetchPublic(path){
    const response=await fetch(this.endpoint(path),{headers:{Accept:'application/json'},cache:'no-store',signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw new Error(`http_${response.status}`);
    return (await response.json()).data;
  },
  async refresh(){
    if(this.refreshPromise)return this.refreshPromise;
    this.refreshPromise=(async()=>{
      try{
        // The simulator never falls back to a public checkout.
        const previewStorefront=this.privatePreview?await this.fetchPublic('/public/storefront'):null;
        const [storefront,products,promotions]=await Promise.all([this.privatePreview?previewStorefront:this.fetchPublic('/public/storefront'),this.fetchPublic('/public/catalog'),this.fetchPublic('/public/promotions')]);
        if(!storefront||(this.privatePreview&&storefront.allowOrdersWithoutStockForTesting!==true)||!Array.isArray(products)||!Array.isArray(promotions))throw new Error('invalid_catalog');
        const previous=new Map(this.products.map(p=>[p.id,JSON.stringify([p.name,p.category,p.description,p.sale_price,p.photo_url,p.current_stock,p.option_prices])]));const previousPromotions=JSON.stringify(this.promotions);
        this.storefront=storefront;
        this.products=products;
        this.promotions=promotions;
        this.apiActive=true;
        if([...this.cart.keys()].some(key=>!products.some(p=>p.id===this.cartProductId(key)))){
          for(const key of this.cart.keys())if(!products.some(p=>p.id===this.cartProductId(key))){this.cart.delete(key);this.productOptions.delete(key);this.flavoredIce.delete(key)}
          this.toast('Produto indisponível removido do carrinho.');
        }
        for(const [instanceId,combo] of this.combos){const current=promotions.find(promotion=>promotion.id===combo.promotion.id);if(!current||!this.validComboSelections(current,combo.selections)){this.combos.delete(instanceId);this.toast('Um combo saiu do cardápio e foi removido do carrinho.')}else combo.promotion=current;}
        if(this.pendingCombo&&previousPromotions!==JSON.stringify(promotions)){this.closeCustomization();this.toast('A promoção foi atualizada. Monte o combo novamente com a regra atual.');}
        if(this.pendingCustomization&&!products.some(p=>p.id===this.pendingCustomization.product.id))this.closeCustomization();
        if(this.coupon&&(products.some(p=>previous.get(p.id)!==JSON.stringify([p.name,p.category,p.description,p.sale_price,p.photo_url,p.current_stock,p.option_prices]))||previousPromotions!==JSON.stringify(promotions)))this.coupon=null;
        if (!this.cartRestored) this.restoreCart();
        if (this.category !== 'Todos' && !this.categories().includes(this.category)) this.category = 'Todos';
        this.renderStorefront();
        this.renderPromotions();
        this.renderFeatured();
        const notice=document.getElementById('service-notice');
        const testMode=storefront.allowOrdersWithoutStockForTesting===true;
        const closed=this.storeClosed();
        this.syncFulfillmentGate();
        if(closed && (this.pendingCustomization || this.pendingCombo)) this.closeCustomization();
        notice.classList.toggle('hidden',!this.tableNumber&&!testMode&&!closed);
        if(testMode)notice.textContent=`MODO DE TESTES — você pode montar e simular o checkout sem estoque real. Nenhum pedido será gravado ou enviado.${this.tableNumber?` Mesa ${this.tableNumber}.`:''}`;
        else if(closed)notice.textContent='Estamos fechados no momento. Você pode conferir o cardápio e voltar quando abrirmos.';
        else if(this.tableNumber)notice.textContent=`Pedido para consumo na Mesa ${this.tableNumber}.`;
      }catch(error){
        this.apiActive=false;
        this.products=[];
        this.promotions=[];this.quote=null;
        this.storefront=null;
        this.syncFulfillmentGate();
        this.coupon=null;
        this.openCart(false);
        if(this.pendingCustomization)this.closeCustomization();
        const notice=document.getElementById('service-notice');
        notice.classList.remove('hidden');
        notice.textContent=this.privatePreview
          ? (['http_401','http_403'].includes(error.message)?'Acesso restrito. Entre no ERP com acesso a Produtos e abra o cardápio de teste novamente.':'Não foi possível carregar o cardápio de teste. Nenhum pedido pode ser enviado.')
          : 'Cardápio temporariamente indisponível. Não é possível fazer pedidos no momento.';
        const status=document.getElementById('store-status');
        status.classList.remove('open');status.classList.add('closed');status.querySelector('strong').textContent='Cardápio indisponível';
        for(const id of ['minimum-order','delivery-time','payment-summary','opening-hours'])document.getElementById(id).textContent='Indisponível';
      }
      this.renderCategories();this.renderFeatured();this.renderCatalog();this.decoratePromotionPrices();this.renderCart();if(!this.privatePreview)this.loadReorderShortcuts();if(this.apiActive&&(this.cart.size||this.combos.size)&&typeof document.querySelector==='function')this.refreshQuote();
    })().finally(()=>{this.refreshPromise=null});
    return this.refreshPromise;
  },
  storeClosed() {
    return this.storefront?.isOpen === false && this.storefront.allowOrdersWithoutStockForTesting !== true;
  },
  syncFulfillmentGate() {
    const gate = document.getElementById('fulfillment-mode-gate');
    const showGate = this.apiActive && !this.fulfillmentType;
    if (!gate) return;
    const wasHidden = gate.classList.contains('hidden');
    gate.classList.toggle('hidden', !showGate);
    if (showGate && wasHidden) gate.querySelector('button')?.focus?.();
  },
  launchPromo(product) {
    const regular = Number(this.launchMenu?.[product?.id]?.regularPrice);
    const price = this.productUnitPrice(product);
    return Number.isFinite(regular) && Number.isFinite(price) && price < regular
      ? { regular, price }
      : null;
  },
  launchPromoBadge(product) {
    return this.launchPromo(product)
      ? '<em class="product-badge launch-promo-badge">Promoção de estreia</em>'
      : '';
  },
  catalogPrice(product) {
    if (['p-drk010','p-drk011'].includes(product?.id) && this.fulfillmentType === 'retirada') {
      const beverageGroup = (product.option_groups || []).find(group => group.key === 'beverage');
      const casa = beverageGroup?.options?.find(option => option.value === 'casa');
      const from = Number(casa?.priceProductPrice ?? product.option_prices?.montagem?.casa ?? product.option_prices?.['500ml'] ?? 10);
      if (Number.isFinite(from) && from > 0) return `A partir de ${this.money(from)}`;
    }
    const price = this.productUnitPrice(product);
    if (!Number.isFinite(price)) return 'Consulte o preço';
    const promo = this.launchPromo(product);
    if (!promo) return this.money(price);
    return `<span class="launch-price"><del>${this.money(promo.regular)}</del><strong>${this.money(promo.price)}</strong></span>`;
  },
  renderStorefront(){
    const data=this.storefront||{};
    const minimum=document.getElementById('minimum-order');if(minimum)minimum.textContent=this.money(Number(data.minimumOrder ?? 20));
    const delivery=document.getElementById('delivery-time');if(delivery)delivery.textContent=data.deliveryTime||'30–60 min';
    const payments=Array.isArray(data.paymentMethods)&&data.paymentMethods.length?data.paymentMethods:['Pix','Dinheiro','Cartão na entrega'];
    const paymentSummary=document.getElementById('payment-summary');if(paymentSummary)paymentSummary.textContent=payments.join(', ');
    const hours=document.getElementById('opening-hours');if(hours)hours.textContent=data.hours||'Confira os horários de funcionamento';
    const status=document.getElementById('store-status');if(status){status.classList.toggle('open',Boolean(data.isOpen)||data.allowOrdersWithoutStockForTesting===true);status.classList.toggle('closed',!data.isOpen&&data.allowOrdersWithoutStockForTesting!==true);status.querySelector('strong').textContent=data.allowOrdersWithoutStockForTesting===true?'Modo de teste':data.isOpen?'Aberto agora':data.closedReason==='outside_hours'?'Fora do horário':'Fechado agora'}
    const promotion=(Array.isArray(data.promotions)&&data.promotions[0])||{};const promotionText=document.getElementById('promotion-text');if(promotionText)promotionText.textContent=promotion.description||'Confira as promoções disponíveis no cardápio.';
    const whatsapp=document.querySelector('#store-panel-contato a');
    const phone=String(data.whatsapp||'').replace(/\D/g,'');
    if(whatsapp){whatsapp.hidden=this.privatePreview||!/^[1-9]\d{9,14}$/.test(phone);if(!whatsapp.hidden)whatsapp.href='https://wa.me/'+phone;}
    const deliveryInfo=document.getElementById('delivery-info');if(deliveryInfo){const customerFee=Number(data.deliveryZones?.customerFee??7.9);const freeAbove=Number(data.deliveryZones?.freeAbove??59.9);deliveryInfo.textContent=`Taxa de entrega de ${this.money(Number.isFinite(customerFee)&&customerFee>=0?customerFee:7.9)} nas regiões atendidas; frete grátis em pedidos a partir de ${this.money(Number.isFinite(freeAbove)&&freeAbove>0?freeAbove:59.9)}; retirada sem taxa. Informe seu CEP no pedido para consultar a cobertura.`;}
    const select=document.querySelector('[name="payment"]');if(select){const selected=select.value;select.innerHTML=payments.map(method=>`<option>${this.escape(method)}</option>`).join('');if(payments.includes(selected))select.value=selected}
  },
  comboFromPrice(promotion){
    let normal=0;
    for(const group of promotion.groups||[]){
      const prices=(group.products||[]).map(item=>{const product=this.products.find(candidate=>candidate.id===item.id);return product?this.productUnitPrice(product,{}):Number(item.salePrice)}).filter(price=>Number.isFinite(price)&&price>0);
      if(!prices.length)return null;
      normal+=Math.min(...prices)*Number(group.requiredQuantity||1);
    }
    if(!normal)return null;
    const discount=Math.round((normal*Number(promotion.discount_percent)/100+Number.EPSILON)*100)/100;
    return {normal:Math.round((normal+Number.EPSILON)*100)/100,final:Math.round((normal-discount+Number.EPSILON)*100)/100};
  },
  comboGroupRank(group){const text=`${group?.code||''} ${group?.name||''}`.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();if(/batata|pote/.test(text))return 0;if(/batidinha|acai/.test(text))return 2;return 1},
  sortedComboGroups(promotion){return [...(promotion.groups||[])].sort((a,b)=>this.comboGroupRank(a)-this.comboGroupRank(b))},
  stripDiscountText(text){return String(text||'').replace(/,?\s*com\s+\d+(?:[.,]\d+)?%\s+de desconto[^.]*\.?/gi,'.').replace(/\s{2,}/g,' ').replace(/\s+\./g,'.').trim()},
  renderPromotions(){
    const el=document.getElementById('combo-catalog');if(!el)return;
    const closed=this.storeClosed();
    const modePromotions=this.promotionsForMode();const anchorPrice=p=>{const from=p.discount_percent!=null?this.comboFromPrice(p)?.final:null;const price=from??Number(p.combo_price);return Number.isFinite(price)?price:0};const comboRank=p=>{const name=String(p.name||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();if(name.includes('pra dividir'))return 0;if(name.includes('casal'))return 1;if(name.includes('solo'))return 2;if(name.includes('familia'))return 3;return 4};const available=modePromotions.filter(p=>p.rule_type==='combo'&&(p.combo_price!=null||p.discount_percent!=null)&&p.groups?.length).sort((a,b)=>comboRank(a)-comboRank(b)||anchorPrice(b)-anchorPrice(a));
    const discounts=modePromotions.filter(p=>p.rule_type==='percentage'&&Number(p.discount_percent)>0&&Array.isArray(p.products));
    const discountCards=discounts.flatMap(p=>(p.products||[]).map(product=>{const catalogProduct=this.products.find(item=>item.id===product.id),normal=catalogProduct?this.productUnitPrice(catalogProduct):Number(product.salePrice),discount=Number(p.discount_percent),final=normal*(1-discount/100);if(!Number.isFinite(normal)||!Number.isFinite(final))return '';return `<article class="promo-card">${this.photoMarkup(catalogProduct?.photo_url,'promo-image')}<div class="promo-card-top"><span class="product-category">OFERTA</span><em class="promo-ribbon">-${discount}%</em></div><h2>${this.escape(product.name)}</h2><p>${this.escape(p.description||'Oferta especial por tempo limitado.')}</p><div class="promo-price"><del>${this.money(normal)}</del><strong>${this.money(final)}</strong></div>${closed?'':`<button type="button" data-promo-add="${this.escape(product.id)}">Escolher produto</button>`}</article>`})).join('');
    if(!available.length&&!discountCards){el.classList.add('hidden');el.innerHTML='';return}
    el.classList.remove('hidden');el.innerHTML=`<div class="promotion-heading"><span class="product-category">OFERTAS E COMBOS</span><strong>Escolha uma oferta para aproveitar</strong></div>${available.map(p=>{
      const selected=[...this.combos.values()].filter(combo=>combo.promotion.id===p.id).length,groups=this.sortedComboGroups(p).map(group=>`${group.requiredQuantity} ${this.escape(group.name.toLowerCase())}`).join(' + ');
      const productPhotos = p.groups.flatMap(group => (group.products || []).map(item =>
        this.products.find(product => product.id === item.id)?.photo_url));
      const comboPhoto = this.photoMarkup(p.photo_url, 'combo-image combo-image-full');
      const image = comboPhoto || productPhotos.map(photo => this.photoMarkup(photo, 'combo-image')).find(Boolean) || '';
      const fromPrice=p.discount_percent!=null?this.comboFromPrice(p):null;
      const priceLabel=p.discount_percent!=null?(fromPrice?`<del>${this.money(fromPrice.normal)}</del> A partir de ${this.money(fromPrice.final)}`:'Preço especial nos itens escolhidos'):`A partir de ${this.money(Number(p.combo_price))}`;
      const description=this.stripDiscountText(String(p.description||groups).replace(/Skol[^.]*\.?/gi,''));
      return `<article class="combo-card">${image}<span class="product-category">COMBO</span><h2>${this.escape(p.name)}</h2>${comboPhoto?'<small class="catalog-photo-note">Foto ilustrativa</small>':''}<p>${this.escape(description)}</p><p>${groups}</p><strong>${priceLabel}</strong>${closed?'':`<button type="button" data-combo-add="${this.escape(p.id)}">${selected?`Adicionar outro · ${selected} no carrinho`:'Montar combo'}</button>`}</article>`;
    }).join('')}${discountCards}`;
  },
  categoryOrder: ['Batatas Recheadas','Batidinha de Açaí','Petiscos','Drinks e Cervejas','Bebidas não Alcoólicas','Conveniência'],
  // Cardápio de lançamento (6 potes + batidinha). O ERP é a fonte: produto
  // inativado lá some da API pública e, portanto, daqui. Estes mapas só
  // garantem nome/subtítulo/ordem de venda dos itens que o ERP devolver.
  // regularPrice é o preço normal pós-estreia, exibido riscado; o preço
  // cobrado continua sendo o sale_price do ERP (promoção de estreia).
  launchMenu:{
    'p-br005':{name:'O Diamante da Temporada',subtitle:'Carne seca cremosa',badge:'Assinatura da casa',regularPrice:34.9},
    'p-br004':{name:'A Coroa de Santa Rosa',subtitle:'Strogonoff de frango',regularPrice:34.9},
    'p-1791993030826-jfj9a':{name:'O Cofre da Casa',subtitle:'Fricassê de frango',regularPrice:32.9},
    'p-1791993051969-f6ivs':{name:'Rubi da Casa',subtitle:'Calabresa acebolada com cheddar',regularPrice:34.9},
    'p-1791993003813-xnkj7':{name:'Ouro 18 Quilates',subtitle:'Iscas de carne aos quatro queijos',badge:'Premium da casa',regularPrice:37.9},
    'p-1791993015540-7arr9':{name:'O Tesouro do Teodoro',subtitle:'Strogonoff de carne',badge:'Premium da casa',regularPrice:37.9},
    'p-aca001':{name:'Batidinha de Açaí',subtitle:'Tradicional, Creme de Ninho, Creme de Maracujá ou Creme de Morango · 300ml',regularPrice:17.9}
  },
  launchOrder:['p-1791993003813-xnkj7','p-1791993015540-7arr9','p-br005','p-br004','p-1791993030826-jfj9a','p-1791993051969-f6ivs','p-aca001'],
  championIds:['p-1791993003813-xnkj7','p-1791993015540-7arr9','p-br005'],
  displayName(product){return this.launchMenu[product?.id]?.name||product?.name||''},
  displaySubtitle(product){return this.launchMenu[product?.id]?.subtitle||''},
  featuredProducts(){const byId=new Map(this.products.map(product=>[product.id,product]));return this.championIds.map(id=>byId.get(id)).filter(product=>product&&product.active!==false&&(this.storeClosed()||this.stockLimit(product)>0)&&product.sale_price!=null&&Number.isFinite(Number(product.sale_price)))},
  commercialDescriptions:{
    'p-br005':'Carne seca desfiada e cremosa com requeijão e cebolinha sobre batata amassada em camadas no pote de 450/500g, gratinada por cima. Serve 1 pessoa. Quer turbinar? Bacon, muçarela ou Catupiry por +R$ 5. E ainda vai uma paçoca de presente.',
    'p-br004':'Strogonoff de frango cremoso com batata palha crocante por cima, em camadas no pote de 450/500g. Serve 1 pessoa. Quer turbinar? Bacon, muçarela ou Catupiry por +R$ 5. E ainda vai uma paçoca de presente.',
    'p-1791993030826-jfj9a':'Fricassê de frango com requeijão e muçarela derretida sobre batata amassada em camadas no pote de 450/500g, cremoso do começo ao fim. Serve 1 pessoa. Quer turbinar? Bacon, muçarela ou Catupiry por +R$ 5. E ainda vai uma paçoca de presente.',
    'p-1791993051969-f6ivs':'Calabresa acebolada na chapa com cheddar cremoso escorrendo pelas camadas de batata amassada no pote de 450/500g. Serve 1 pessoa. Quer turbinar? Bacon, muçarela ou Catupiry por +R$ 5. E ainda vai uma paçoca de presente.',
    'p-1791993003813-xnkj7':'Iscas de carne macias cobertas com mistura de quatro queijos derretidos sobre batata amassada em camadas no pote de 450/500g. Serve 1 pessoa. Quer turbinar? Bacon, muçarela ou Catupiry por +R$ 5. E ainda vai uma paçoca de presente.',
    'p-1791993015540-7arr9':'Strogonoff de carne cremoso em camadas com batata amassada no pote de 450/500g. Serve 1 pessoa. Quer turbinar? Bacon, muçarela ou Catupiry por +R$ 5. E ainda vai uma paçoca de presente.',
    'p-pet002':'Batata frita crocante com cheddar e bacon. Os pesos de 300 g e 500 g incluem a cobertura.',
    'p-pet001':'Batata frita sequinha, dourada e crocante, perfeita para compartilhar. Escolha P (aprox. 300g) ou G (aprox. 500g).',
    'p-pet003':'Porção generosa de calabresa douradinha e acebolada, cheia de sabor para compartilhar.',
    'p-pet004':'Frango a passarinho bem temperado, dourado e frito na hora, perfeito para petiscar.',
    'p-aca001':'Açaí batido na hora, bem gelado, em garrafinha de 300ml. Sabores: Tradicional, Creme de Ninho, Creme de Maracujá e Creme de Morango.'
  },
  displayDescription(product){if(product?.id==='p-drk001')return 'Caipirinha 500ml com cachaça 51, açúcar e gelo. Escolha limão, morango ou maracujá — somente para retirada.';if(['p-drk010','p-drk011'].includes(product?.id))return 'Copão 500ml a partir de R$ 10,00: Casa, Smirnoff, Whisky ou Gin, com energético e gelo de coco, maracujá ou morango — somente para retirada.';const custom=this.commercialDescriptions[product?.id];if(custom)return custom;return String(product?.description||'').replace(/purê de batata cremoso|purê de batata|batata amassada|batatas amassadas/gi,'batata cremosa').replace(/\s+/g,' ').replace(/\s+([,.])/g,'$1').trim()},
  editorialLabel(product){return this.launchMenu[product?.id]?.badge||(this.championIds.includes(product?.id)?'Campeão da casa':'')},
  promotionsForMode(){return this.promotions.filter(promotion=>!promotion.fulfillment_type||promotion.fulfillment_type===this.fulfillmentType)},
  productAvailableForMode(product,options={},mode=this.fulfillmentType){if(['p-drk001','p-drk010','p-drk011'].includes(product?.id)&&mode!=='retirada')return false;const groups=Array.isArray(product?.option_groups)?product.option_groups:[];for(const group of groups){const selected=options[group.key],values=Array.isArray(selected)?selected:selected===undefined?[]:[selected];for(const value of values){const option=group.options?.find(item=>item.value===value),legacyRestriction=['p-drk010','p-drk011'].includes(product?.id)&&group.key==='beverage'&&value==='whisky'?'retirada':null,restriction=option?.fulfillmentType===undefined?legacyRestriction:option.fulfillmentType;if(restriction&&restriction!==mode)return false}}if(!groups.length&&mode==='entrega'&&['p-drk010','p-drk011'].includes(product?.id)&&options.beverage==='whisky')return false;return true},
  setFulfillmentMode(mode){if(!['retirada','entrega'].includes(mode))return false;const lines=[...this.cartData().map(item=>({product:item.product,options:item.options})),...this.comboLines().filter(item=>item.product).map(item=>({product:item.product,options:item.options}))];if(lines.some(item=>!this.productAvailableForMode(item.product,item.options,mode))){this.toast('Copão e caipirinha estão disponíveis somente para retirada. Remova esses itens do pedido para escolher entrega.');return false}if(mode!==this.fulfillmentType&&(this.pendingCustomization||this.pendingCombo))this.closeCustomization();this.fulfillmentType=mode;try{if(!this.privatePreview)sessionStorage.setItem('petisbar.fulfillmentType',mode)}catch{}document.querySelectorAll('[name="fulfillment"]').forEach(input=>input.checked=input.value===mode);document.getElementById('fulfillment-mode-gate')?.classList.add('hidden');const banner=document.getElementById('fulfillment-mode-banner');if(banner){banner.classList.remove('hidden');banner.querySelector('[data-mode-current]').textContent=mode==='retirada'?'Retirada':'Entrega';banner.querySelectorAll('[data-fulfillment-mode]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.fulfillmentMode===mode)))}this.renderPromotions();this.renderFeatured();this.renderCatalog();this.decoratePromotionPrices();if(this.coupon)this.clearCoupon('Modalidade alterada. Aplique o cupom novamente.');if(this.cart.size||this.combos.size)this.refreshQuote();else this.renderCheckout();return true},
  productPromotion(product){const promotion=this.promotionsForMode().find(item=>item.active&&item.rule_type==='percentage'&&Number(item.discount_percent)>0&&item.products?.some(candidate=>candidate.id===product?.id));if(!promotion)return null;const normal=this.productUnitPrice(product),discount=Number(promotion.discount_percent),final=normal*(1-discount/100);return Number.isFinite(normal)&&Number.isFinite(final)?{discount,normal,final}:null},
  productNotice(product){const description=this.displayDescription(product),category=String(product?.category||'').trim().toLocaleUpperCase('pt-BR');if(/leite|requeijão|muçarela|cheddar|parmesão|queijo/i.test(description)||category==='BATATAS RECHEADAS'||category==='AÇAÍ')return'Pode conter leite e derivados. Consulte o estabelecimento sobre alergênicos.';if(['DRINKS','CERVEJAS'].includes(category))return'Bebida alcoólica. Venda proibida para menores de 18 anos.';return''},
  renderFeatured(){const element=document.getElementById('featured-catalog');if(!element)return;const products=this.featuredProducts();if(!products.length){element.classList.add('hidden');element.innerHTML='';return}element.classList.remove('hidden');element.innerHTML=`<div class="section-heading"><div><span class="product-category">DESTAQUES DA CASA</span><h2>Para começar</h2></div><span>Pote de 450/500g, serve 1 pessoa</span></div><div class="featured-grid">${products.map(product=>{const unavailable=this.stockLimit(product)<=0,closed=this.storeClosed();return `<article class="featured-card">${this.photoMarkup(product.photo_url,'featured-image')}<div><span class="product-category">${this.escape(this.categoryLabel(product.category,product))}</span><strong>${this.escape(this.displayName(product))}</strong>${this.displaySubtitle(product)?`<small>${this.escape(this.displaySubtitle(product))}</small>`:''}<small>${this.escape(this.displayDescription(product))}</small>${this.isReferencePhoto(product.photo_url)?'<small>Foto ilustrativa</small>':''}${this.launchPromoBadge(product)}<span>${this.catalogPrice(product)}</span>${closed?'':`<button type="button" data-featured-add="${this.escape(product.id)}" ${unavailable?'disabled':''}>${unavailable?'Indisponível':'Adicionar'}</button>`}</div></article>`}).join('')}</div>`},
  setLoyaltyAvailable(available){
    this.loyaltyAvailable=available;
    const row=document.getElementById('loyalty-row'),input=document.getElementById('use-loyalty');
    row?.classList.toggle('hidden',!available);
    if(input){input.disabled=!available;if(!available)input.checked=false}
  },
  async loadLoyalty(){
    if(!this.apiActive){this.setLoyaltyAvailable(false);return}
    try{
      const response=await fetch(this.endpoint('/customer/loyalty'),{
        headers:{Accept:'application/json'},credentials:'include',cache:'no-store',signal:AbortSignal.timeout(5000),
      });
      if(!response.ok){this.setLoyaltyAvailable(false);return}
      const body=await response.json();
      this.setLoyaltyAvailable(body.data?.active===true&&Number(body.data.balance)>0);
    }catch{this.setLoyaltyAvailable(false)}
  },
  async loadReorderShortcuts(){if(this.reorderChecked||!this.apiActive)return;this.reorderChecked=true;try{const response=await fetch(this.endpoint('/customer/reorder-shortcuts'),{headers:{Accept:'application/json'},credentials:'include',cache:'no-store',signal:AbortSignal.timeout(5000)});if(!response.ok)return;const body=await response.json();this.reorderShortcuts=body.data||[];const element=document.getElementById('reorder-shortcuts');if(!element||!this.reorderShortcuts.length)return;element.classList.remove('hidden');element.innerHTML=this.reorderShortcuts.map(order=>{const count=(order.items||[]).reduce((sum,item)=>sum+Number(item.quantity||1),0);return `<article class="reorder-card"><strong>Pedido #${this.escape(order.orderNumber)}</strong><span>${count} item(ns) · ${this.money(Number(order.total))}</span><button type="button" data-reorder="${this.escape(order.id)}">Pedir novamente</button></article>`}).join('')}catch{}},
  reorderOptions(options={}){return Object.fromEntries(Object.entries(options||{}).filter(([key])=>!key.startsWith('_')))},
  addReorderItem(item){
    const productId=item.productId||item.product_id,product=this.products.find(p=>p.id===productId);
    if(!product)return;
    const requested=Math.floor(Number(item.quantity??1));
    if(!Number.isFinite(requested)||requested<=0)return;
    const available=Math.max(0,this.stockLimit(product)-this.qty(productId));
    const added=Math.min(available,requested);
    if(added<=0)return;
    const options=this.reorderOptions(item.options),key=this.cartKey(productId,options);
    this.cart.set(key,(this.cart.get(key)||0)+added);
    this.productOptions.set(key,options);
  },
  reorderOrder(id){if(this.storeClosed())return;const order=this.reorderShortcuts.find(item=>item.id===id);if(!order)return;const comboPromotions=(order.promotions||[]).filter(item=>item.rule_type==='combo');const comboApplicationIds=new Set(comboPromotions.map(item=>item.id));for(const item of order.items||[])if(!item.promotion_application_id||!comboApplicationIds.has(item.promotion_application_id))this.addReorderItem(item);for(const application of comboPromotions){const promotion=this.promotions.find(item=>item.id===application.promotion_id),snapshot=Array.isArray(application.item_snapshot)?application.item_snapshot:[];if(!promotion){for(const item of order.items||[])if(item.promotion_application_id===application.id)this.addReorderItem(item);continue}const grouped=new Map();for(const selected of snapshot){const key=selected.groupId;const list=grouped.get(key)||[];const options=this.reorderOptions(selected.options);const existing=list.find(item=>item.productId===selected.productId&&JSON.stringify(item.options||{})===JSON.stringify(options));if(existing)existing.quantity++;else list.push({productId:selected.productId,quantity:1,options});grouped.set(key,list)}const selections=[...grouped].map(([groupId,items])=>({groupId,items}));if(this.validComboSelections(promotion,selections))this.combos.set(crypto.randomUUID(),{promotion,selections});else for(const group of selections)for(const item of group.items)this.addReorderItem(item)}if(this.coupon)this.clearCoupon('Carrinho alterado. Aplique o cupom novamente.');this.renderCart();this.renderPromotions();this.refreshQuote();document.getElementById('cart-fab').click()},
  categoryLabel(category, product=null){const raw=String(category||'').trim();if(/^batatas recheadas$/i.test(raw))return'Batatas Recheadas';if(raw.toLocaleLowerCase('pt-BR')==='açaí')return'Batidinha de Açaí';if(['Drinks','Cervejas'].includes(raw))return'Drinks e Cervejas';if(['Refrigerantes','Águas','Energéticos','Bebidas'].includes(raw))return'Bebidas não Alcoólicas';return raw},
  validComboSelections(promotion,selections){if(!promotion||!Array.isArray(selections)||selections.length!==promotion.groups.length)return false;return promotion.groups.every(group=>{const selection=selections.find(item=>item.groupId===group.id);if(!selection)return false;const items=selection.items||[],count=items.reduce((sum,item)=>sum+Number(item.quantity||1),0);return count>=group.requiredQuantity&&count<=group.maxQuantity&&(group.allowSameProduct||new Set(items.map(item=>item.productId)).size===count)&&items.every(item=>group.products.some(product=>product.id===item.productId&&product.active&&this.products.some(current=>current.id===item.productId)))});},
  categoryMatches(product, category){return category==='Todos'||this.categoryLabel(product.category,product)===category},
  async init(){
    const params=new URLSearchParams(location.search);
    this.privatePreview=location.pathname==='/api/v1/storefront-preview/cardapio';
    this.readRewardLink();
    this.tableNumber=this.privatePreview?'':(params.get('mesa')||'').trim().slice(0,20);
    if(this.privatePreview){
      document.title='Cardápio de teste — Petisbar Teodoro';
      document.getElementById('private-preview')?.classList.remove('hidden');
      document.querySelectorAll('.store-track-link').forEach(link=>link.classList.add('hidden'));
    }
    const savedMode=this.privatePreview?'retirada':this.tableNumber?'retirada':sessionStorage.getItem('petisbar.fulfillmentType');this.fulfillmentType=['retirada','entrega'].includes(savedMode)?savedMode:null;
    this.category = this.categoryLabel(params.get('categoria')) || 'Todos';
    const search = document.getElementById('catalog-search');
    search.value = params.get('busca') || '';
    this.search = this.searchText(search.value);
    if (!this.privatePreview && !this.tableNumber && typeof OrigemPedido !== 'undefined' && !OrigemPedido.channel) {
      document.getElementById('order-origin-field')?.classList.remove('hidden');
    }
    this.bind();
    if(this.tableNumber){document.querySelectorAll('[name="fulfillment"]').forEach(input=>input.disabled=true)}
    if(this.fulfillmentType)this.setFulfillmentMode(this.fulfillmentType);
    await this.refresh();
    if(!this.privatePreview){
      this.loadLoyalty();this.loadStamps();
      const reorder=localStorage.getItem('petisbar.reorderItems'),reorderCombos=localStorage.getItem('petisbar.reorderCombos');
      if(reorder||reorderCombos){try{for(const item of JSON.parse(reorder||'[]'))this.addReorderItem(item);for(const combo of JSON.parse(reorderCombos||'[]')){const promotion=this.promotions.find(item=>item.id===combo.promotionId);if(promotion&&this.validComboSelections(promotion,combo.selections))this.combos.set(crypto.randomUUID(),{promotion,selections:combo.selections});else for(const group of combo.selections||[])for(const item of group.items||[])this.addReorderItem(item)}}catch{}localStorage.removeItem('petisbar.reorderItems');localStorage.removeItem('petisbar.reorderCombos');this.renderCart();if(this.cart.size||this.combos.size)this.refreshQuote()}
    }
    setInterval(()=>{if(!document.hidden)this.refresh()},15000);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)this.refresh()});
    window.addEventListener('focus',()=>this.refresh());
  },
  bind(){
    document.getElementById('remove-reorder-reward')?.addEventListener('click',()=>{this.removeReorderReward();this.renderCheckout()});
    document.getElementById('reorder-shortcuts').addEventListener('click',event=>{const button=event.target.closest('[data-reorder]');if(button)this.reorderOrder(button.dataset.reorder)});
    document.querySelectorAll('[data-store-tab]').forEach(tab=>tab.addEventListener('click',()=>{document.querySelectorAll('[data-store-tab]').forEach(item=>item.classList.toggle('active',item===tab));document.querySelectorAll('[id^="store-panel-"]').forEach(panel=>panel.classList.toggle('hidden',panel.id!==`store-panel-${tab.dataset.storeTab}`))}));
    document.getElementById('catalog-search').addEventListener('input',e=>{this.search=this.searchText(e.target.value);this.renderCatalog();this.decoratePromotionPrices()});
    document.getElementById('category-list').addEventListener('click',e=>{const button=e.target.closest('[data-category]');if(!button)return;this.category=button.dataset.category;this.renderCategories();document.querySelector('#category-list [aria-pressed="true"]')?.focus({preventScroll:true});this.renderCatalog();this.decoratePromotionPrices()});
    document.getElementById('catalog').addEventListener('click',e=>{if(e.target.closest('[data-retry]')){this.refresh();return}const button=e.target.closest('[data-action]');if(button){if(button.dataset.action==='inc')this.beginAdd(button.dataset.id);else this.change(button.dataset.id,-1)}});
    document.getElementById('combo-catalog').addEventListener('click',e=>{const promoButton=e.target.closest('[data-promo-add]');if(promoButton){this.beginAdd(promoButton.dataset.promoAdd);return}const button=e.target.closest('[data-combo-add]');if(button){const promotion=this.promotions.find(item=>item.id===button.dataset.comboAdd);if(promotion)this.beginCombo(promotion);}});
    document.getElementById('featured-catalog').addEventListener('click',e=>{const button=e.target.closest('[data-featured-add]');if(button)this.beginAdd(button.dataset.featuredAdd)});
    document.getElementById('customization-content').addEventListener('change', () => this.refreshNutrition());
    document.getElementById('customization-content').addEventListener('change',e=>{if(this.pendingCombo&&(e.target.matches('[data-combo-product]'))){this.captureComboDraft();this.renderComboCustomization();}});
    document.getElementById('customization-content').addEventListener('click',e=>{const button=e.target.closest('[data-combo-quantity]');if(!button||!this.pendingCombo)return;const group=this.pendingCombo.groups.find(item=>item.id===button.dataset.groupId);if(!group)return;this.captureComboDraft();const count=this.pendingComboCounts.get(group.id)||group.requiredQuantity;const next=Math.max(group.requiredQuantity,Math.min(group.maxQuantity,count+Number(button.dataset.comboQuantity)));this.pendingComboCounts.set(group.id,next);this.renderComboCustomization();});
    document.getElementById('catalog').addEventListener('change',e=>{if(e.target.matches('[data-flavored-ice]')){this.flavoredIce.set(e.target.dataset.flavoredIce,e.target.checked);if(this.coupon)this.clearCoupon('Opção alterada. Aplique o cupom novamente.');this.renderCart()}});
    document.getElementById('cart-items').addEventListener('click',e=>{const remove=e.target.closest('[data-combo-remove]');if(remove){this.combos.delete(remove.dataset.comboRemove);if(this.coupon)this.clearCoupon('Carrinho alterado. Aplique o cupom novamente.');this.renderCart();this.renderPromotions();this.refreshQuote();return}const button=e.target.closest('[data-action]');if(button)this.change(button.dataset.id,button.dataset.action==='inc'?1:-1)});
    document.getElementById('cart-fab').addEventListener('click',()=>this.openCart(true));document.getElementById('cart-close').addEventListener('click',()=>this.openCart(false));
    document.querySelector('#cart-suggestion button')?.addEventListener('click', () => {
      const search = document.getElementById('catalog-search');
      search.value = '';
      this.search = '';
      this.category = 'Bebidas não Alcoólicas';
      this.renderCategories();
      this.renderCatalog();
      this.decoratePromotionPrices();
      this.openCart(false);
      document.querySelector('#category-list [aria-pressed="true"]')?.focus();
      document.getElementById('catalog').scrollIntoView({block:'start'});
    });
    document.getElementById('cart-overlay').addEventListener('click',e=>{if(e.target.id==='cart-overlay')this.openCart(false)});
    document.querySelectorAll('[name="fulfillment"]').forEach(input=>input.addEventListener('change',()=>this.setFulfillmentMode(input.value)));
    document.querySelector('[name="postalCode"]')?.addEventListener('input',event=>{const field=event.currentTarget;const digits=String(field.value||'').replace(/\D/g,'').slice(0,8);field.value=digits.length>5?`${digits.slice(0,5)}-${digits.slice(5)}`:digits;this.renderCheckout();if(digits.length===8)this.lookupAddressByPostalCode(digits);else if(digits.length<8){this.postalLookupSequence++;this.postalLookupValue='';const status=document.getElementById('postal-code-status');if(status)status.textContent=''}});
    ['city','street','district'].forEach(name=>document.querySelector(`[name="${name}"]`)?.addEventListener('input',event=>{event.currentTarget.dataset.cepAutofilled='false'}));
    document.getElementById('coupon-apply').addEventListener('click',()=>this.applyCoupon());
    document.getElementById('coupon-code').addEventListener('input',e=>{e.target.value=e.target.value.toUpperCase();if(this.coupon&&e.target.value!==this.coupon.code)this.clearCoupon('Aplique o cupom novamente.')});
    document.getElementById('checkout-form').elements.phone.addEventListener('input',()=>{if(this.coupon)this.clearCoupon('WhatsApp alterado. Aplique o cupom novamente.')});
    document.getElementById('checkout-form').addEventListener('submit',e=>this.submit(e));
    document.body.addEventListener('click',event=>{const button=event.target.closest('[data-fulfillment-mode]');if(button)this.setFulfillmentMode(button.dataset.fulfillmentMode)});
    document.getElementById('customization-close').addEventListener('click',()=>this.closeCustomization());
    document.getElementById('customization-cancel').addEventListener('click',()=>this.closeCustomization());
    document.getElementById('customization-add').addEventListener('click',()=>this.confirmCustomization());
    document.getElementById('customization-overlay').addEventListener('click',e=>{if(e.target.id==='customization-overlay')this.closeCustomization()});
    document.addEventListener('keydown', event => {
      const modal = document.querySelector('#customization-overlay.open') ||
        document.querySelector('#cart-overlay.open') ||
        document.querySelector('#fulfillment-mode-gate:not(.hidden)');
      if (!modal) return;
      if (event.key === 'Escape' && modal.id !== 'fulfillment-mode-gate') {
        event.preventDefault();
        if (modal.id === 'cart-overlay') this.openCart(false);
        else this.closeCustomization();
      }
      if (event.key !== 'Tab') return;
      const controls = [...modal.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')]
        .filter(control => control.tabIndex >= 0 && !control.matches(':disabled') && control.getClientRects().length);
      if (!controls.length) return;
      const edge = event.shiftKey ? controls[0] : controls.at(-1);
      if (document.activeElement === edge || !modal.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? controls.at(-1) : controls[0]).focus();
      }
    });
  },
  customizationConfig(product){
    if(Array.isArray(product?.option_groups)&&product.option_groups.length)return {groups:product.option_groups.filter(group=>!(product.id==='p-aca001'&&group.key==='complement')).map(group=>({...group,options:group.options.map(option=>{
      const linked=option.priceProductId?this.products.find(item=>item.id===option.priceProductId):null,price=linked?Number(linked.sale_price):Number(option.priceProductPrice);
      const suffix=option.priceMode!=='base'&&Number.isFinite(price)?` (${option.priceMode==='add'?'+ ':''}${this.money(price)})`:'';
      const legacyRestriction=['p-drk010','p-drk011'].includes(product.id)&&group.key==='beverage'&&option.value==='whisky'?'retirada':null,fulfillment=option.fulfillmentType===undefined?legacyRestriction:option.fulfillmentType;return [option.value,`${option.label}${suffix}`,fulfillment];
    })}))};
    const id=product?.id;
    const flavors=[['natural','Natural'],['morango','Morango'],['maracuja','Maracujá']];
    if(id==='p-aca001')return{groups:[{key:'flavor',label:'Escolha o sabor',required:true,options:[['tradicional','Tradicional'],['creme-de-ninho','Creme de Ninho'],['creme-de-maracuja','Creme de Maracujá'],['creme-de-morango','Creme de Morango']]}]};
    if(id==='p-ref001'){const soda=product.option_prices?.soda||{};return{groups:[{key:'sodaFlavor',label:'Escolha o refrigerante',required:true,options:[['coca-cola','Coca-Cola 350ml'],['guarana','Guaraná Antarctica 350ml'],['sprite','Sprite 350ml']].filter(([key])=>soda[key]!=null&&Number.isFinite(Number(soda[key]))).map(([key,label])=>[key,`${label} (${this.money(Number(soda[key]))})`])}]}};
    if(id==='p-drk001'){const prices=product.option_prices?.flavors||{};return{groups:[{key:'flavor',label:'Escolha o sabor',required:true,options:[['natural','Limão'],...([['morango','Morango'],['maracuja','Maracujá']].filter(([key])=>prices[key]!=null&&Number.isFinite(Number(prices[key]))).map(([key,label])=>[key,`${label} (${this.money(Number(prices[key]))})`]))]}]}};
    if(['p-drk004','p-drk005','p-drk006'].includes(id))return{groups:[{key:'flavor',label:'Escolha o sabor',required:true,options:flavors}]};
    if(['p-drk010','p-drk011'].includes(id)){const montagem=product.option_prices?.montagem||{casa:product.option_prices?.['500ml']??10,smirnoff:14.9,whisky:17.9,gin:14.9};return{groups:[{key:'beverage',label:'Escolha a montagem — copão 500ml',required:true,options:[['casa',`Copão da Casa — vodka nacional + energético (${this.money(Number(montagem.casa))})`,'retirada'],['smirnoff',`Copão Smirnoff + energético (${this.money(Number(montagem.smirnoff))})`,'retirada'],['whisky',`Copão Whisky + energético (${this.money(Number(montagem.whisky))})`,'retirada'],['gin',`Copão Gin + energético (${this.money(Number(montagem.gin))})`,'retirada']]},{key:'iceFlavor',label:'Escolha o sabor do gelo',required:true,options:[['coco','Coco'],['maracuja','Maracujá'],['morango','Morango']]}]};}
    if(id==='p-pet002'){const price=product.option_prices||{},drinks=price.drinks||{};return{groups:[{key:'size',label:'Escolha o tamanho',required:true,options:[['P','P — 300g'],...(Number.isFinite(Number(price.G))&&price.G!=null?[['G',`G — 500g (${this.money(Number(price.G))})`]]:[])]},{key:'drink',label:'Adicionar uma bebida',options:[['none','Sem bebida'],...([['coca-cola','Coca-Cola 350ml'],['guarana','Guaraná Antarctica 350ml'],['agua','Água mineral 500ml']].filter(([key])=>drinks[key]!=null&&Number.isFinite(Number(drinks[key]))).map(([key,label])=>[key,`${label} (+ ${this.money(Number(drinks[key]))})`]))]}]}};
    if(id==='p-pet001'){const price=product.option_prices?.G;return{groups:[{key:'size',label:'Escolha o tamanho',required:true,options:[['P','P — 300g'],...(price!=null&&Number.isFinite(Number(price))?[['G',`G — 500g (${this.money(Number(price))})`]]:[])]}]}};
    return null;
  },
  beginCombo(promotion){
    if(!this.apiActive||this.storeClosed())return;
    this.pendingCombo=promotion;this.pendingCustomization=null;this.comboDraft=new Map();this.pendingComboCounts=new Map(promotion.groups.map(group=>[group.id,group.requiredQuantity]));
    this.renderComboCustomization();const overlay=document.getElementById('customization-overlay');this.customizationReturn = document.activeElement;
    overlay.classList.add('open');overlay.setAttribute('aria-hidden','false');document.body.style.overflow='hidden';
    document.getElementById('customization-close')?.focus?.();
  },
  captureComboDraft(){
    if(!this.pendingCombo)return;
    const draft=new Map();
    for(const group of this.pendingCombo.groups){for(const slot of document.querySelectorAll(`[data-combo-slot][data-group-id="${group.id}"]`)){
      const index=Number(slot.dataset.slot),productId=slot.querySelector('[data-combo-product]')?.value,options={};
      for(const input of slot.querySelectorAll('[data-combo-option]:checked')){const key=input.dataset.optionKey,value=input.value;if(input.type==='checkbox'){const values=options[key]||[];values.push(value);options[key]=values}else options[key]=value}
      draft.set(`${group.id}:${index}`,{productId,options});
    }}this.comboDraft=draft;
  },
  comboOptionMarkup(product,group,slot,selected={}){
    const config=this.customizationConfig(product);if(!config)return'';
    return config.groups.map(optionGroup=>{
      const allowed=group.allowedOptions?.[optionGroup.key];let choices=optionGroup.options.filter(([value,label,fulfillment])=>(!fulfillment||fulfillment===this.fulfillmentType)&&(!Array.isArray(allowed)||allowed.includes(value)));
      if(!choices.length)return'';
      const type=optionGroup.type==='checkbox'?'checkbox':'radio',saved=selected[optionGroup.key];
      return `<fieldset class="customization-group"><legend>${this.escape(optionGroup.label)} ${optionGroup.required?'<span class="customization-required">Obrigatório</span>':''}</legend><div class="combo-extra-options">${choices.map(([value,label],index)=>{
        const checked=type==='checkbox'?(Array.isArray(saved)&&saved.includes(value)):saved?saved===value:index===0;
        const name=`combo-option-${group.id}-${slot}-${optionGroup.key}`;
        const displayLabel=String(label).replace(/\s*\((?!\+)[^)]*R\$[^)]*\)$/,'');
        return `<label class="customization-option"><input type="${type}" name="${this.escape(name)}" data-combo-option data-option-key="${this.escape(optionGroup.key)}" value="${this.escape(value)}" ${checked?'checked':''}><span>${this.escape(displayLabel)}</span></label>`;
      }).join('')}</div></fieldset>`;
    }).join('');
  },
  renderComboCustomization(){
    const promotion=this.pendingCombo;if(!promotion)return;const draft=this.comboDraft||new Map();
    const html=this.sortedComboGroups(promotion).map(group=>{
      const count=this.pendingComboCounts.get(group.id)||group.requiredQuantity;
      const slots=Array.from({length:count},(_,index)=>{
        const saved=draft.get(`${group.id}:${index}`)||{},allowed=group.products.filter(product=>product.active&&this.products.some(p=>p.id===product.id));
        const selected=allowed.find(product=>product.id===saved.productId)||allowed[0];if(!selected)return`<p>Este grupo não possui produtos disponíveis no catálogo.</p>`;
        const selectedGroup={...group,allowedOptions:Object.fromEntries(Object.entries(group.allowedOptions||{}).map(([key,values])=>[key,selected.allowedOptions?.[key]?values.filter(value=>selected.allowedOptions[key].includes(value)):values]))};
        const options=this.comboOptionMarkup(this.products.find(p=>p.id===selected.id),selectedGroup,index,saved.options);
        return `<div class="combo-choice-slot" data-combo-slot data-group-id="${this.escape(group.id)}" data-slot="${index}"><label>Escolha ${this.escape(group.name.toLowerCase())} ${index+1}<select data-combo-product>${allowed.map(product=>{const surcharge=Number(product.surcharge||0);return `<option value="${this.escape(product.id)}" ${selected.id===product.id?'selected':''}>${this.escape(product.name)}${promotion.discount_percent==null&&surcharge?` (+ ${this.money(surcharge)})`:''}</option>`}).join('')}</select></label>${options}</div>`;
      }).join('');
      return `<section class="combo-group-builder"><h3>${this.escape(group.name)} <small>${group.requiredQuantity} obrigatório(s)</small></h3>${slots}<div class="combo-group-actions">${count<group.maxQuantity?`<button type="button" data-combo-quantity="1" data-group-id="${this.escape(group.id)}">+ Adicionar unidade</button>`:''}${count>group.requiredQuantity?`<button type="button" data-combo-quantity="-1" data-group-id="${this.escape(group.id)}">− Remover unidade</button>`:''}</div></section>`;
    }).join('');
    document.getElementById('customization-title').textContent=promotion.name;
    const comboPrices=promotion.discount_percent!=null?this.comboFromPrice(promotion):null;const pricingHelp=promotion.discount_percent!=null?(comboPrices?`De ${this.money(comboPrices.normal)} por a partir de ${this.money(comboPrices.final)}, conforme os itens escolhidos.`:'Preço especial conforme os itens escolhidos.'):`Preço base: ${this.money(Number(promotion.combo_price))}. Acréscimos por escolha aparecem ao lado dos itens.`;
    document.getElementById('customization-content').innerHTML=`<div class="customization-intro"><div><strong>${this.escape(this.stripDiscountText(promotion.description||promotion.name))}</strong><span>${pricingHelp}</span></div></div>${html}<p class="customization-help">Cada unidade pode ter opções próprias.</p>`;
    document.getElementById('customization-add').textContent='Adicionar combo';
    this.refreshNutrition();
  },
  readComboSelection(){
    const promotion=this.pendingCombo;if(!promotion)return null;const selections=[];
    for(const group of promotion.groups){const items=[];for(const slot of document.querySelectorAll(`[data-combo-slot][data-group-id="${group.id}"]`)){
      const productId=slot.querySelector('[data-combo-product]')?.value,options={};
      for(const input of slot.querySelectorAll('[data-combo-option]:checked')){const key=input.dataset.optionKey;if(input.type==='checkbox'){options[key]||=[];options[key].push(input.value)}else options[key]=input.value}
      items.push({productId,quantity:1,options});
    }
      if(items.length<group.requiredQuantity||items.length>group.maxQuantity){this.toast(`Confira a quantidade de ${group.name}.`);return null;}
      for(const item of items){const product=this.products.find(p=>p.id===item.productId);if(!product||!Number.isFinite(this.productUnitPrice(product,item.options))){this.toast('Uma opção está sem preço cadastrado.');return null;}}
      selections.push({groupId:group.id,items});
    }
    return selections;
  },
  stockLimit(product){return this.storefront?.allowOrdersWithoutStockForTesting===true||product.current_stock==null?20:Math.min(20,Number(product.current_stock))},
  beginAdd(id){if(!this.apiActive||this.storeClosed())return;if(!this.fulfillmentType){document.getElementById('fulfillment-mode-gate')?.classList.remove('hidden');this.toast('Escolha retirada ou entrega para ver o cardápio.');return}const product=this.products.find(item=>item.id===id);if(!product||this.qty(id)>=this.stockLimit(product))return;if(['p-drk001','p-drk010','p-drk011'].includes(product.id)&&this.fulfillmentType!=='retirada'){this.toast('Copão e caipirinha estão disponíveis somente para retirada.');return}const config=this.customizationConfig(product);if(!config){this.change(id,1,{});return}this.pendingCustomization={product,config};this.renderCustomization();this.decorateCustomizationPromotion();const overlay=document.getElementById('customization-overlay');this.customizationReturn = document.activeElement;
    overlay.classList.add('open');overlay.setAttribute('aria-hidden','false');document.body.style.overflow='hidden';
    document.getElementById('customization-close')?.focus?.();
  },
  friesSizeComparison(product, group, available) {
    if (!['p-pet001', 'p-pet002'].includes(product.id) || group.key !== 'size' || group.type === 'checkbox') return null;
    const sizes = new Map();
    for (const value of ['P', 'G']) {
      const option = available.find(([size]) => size === value);
      const weight = Number(option?.[1].match(/(\d+)\s*g\b/i)?.[1]);
      const price = this.productUnitPrice(product, { size: value });
      if (!(weight > 0) || !Number.isFinite(price) || price <= 0) return null;
      sizes.set(value, { weight, price, unitPrice: Math.round(price * 10000 / weight) / 100 });
    }
    const small = sizes.get('P'), large = sizes.get('G');
    if (large.weight <= small.weight) return null;
    const extraPrice = (Math.round(large.price * 100) - Math.round(small.price * 100)) / 100;
    return {
      sizes,
      largeHasLowerUnitPrice: large.unitPrice < small.unitPrice,
      extraWeight: large.weight - small.weight,
      extraPrice,
    };
  },

  renderCustomization() {
    const pending = this.pendingCustomization;
    if (!pending) return;
    const { product, config } = pending;
    const saved = this.productOptions.get(product.id) || {};
    const groups = config.groups.map(group => {
      const type = group.type || 'radio';
      const available = group.options.filter(([, , fulfillment]) => !fulfillment || fulfillment === this.fulfillmentType);
      const first = available[0]?.[0] || '';
      const selected = type === 'checkbox'
        ? (Array.isArray(saved[group.key]) ? saved[group.key] : [])
        : available.some(([value]) => value === saved[group.key]) ? saved[group.key] : first;
      const comparison = this.friesSizeComparison(product, group, available);
      const options = available.map(([value, label]) => {
        const checked = type === 'checkbox' ? selected.includes(value) : selected === value;
        const input = `<input type="${type}" name="custom-${this.escape(group.key)}" value="${this.escape(value)}" ${checked ? 'checked' : ''}>`;
        const size = comparison?.sizes.get(value);
        if (!size) return `<label class="customization-option">${input}<span>${this.escape(label)}</span></label>`;

        const bestValue = value === 'G' && comparison.largeHasLowerUnitPrice;
        const description = value === 'G' && comparison.extraPrice > 0
          ? `<small>+${comparison.extraWeight} g por +${this.money(comparison.extraPrice)}</small>` : '';
        return `<label class="customization-option fries-size-option${bestValue ? ' fries-size-value' : ''}">
          ${input}
          <span class="fries-size-copy">
            <strong>${value} · ${size.weight} g</strong>
            <strong>${this.money(size.price)}</strong>
            <small>${this.money(size.unitPrice)} / 100 g</small>
            ${description}
            ${bestValue ? '<span class="fries-size-badge">Menor preço por 100 g</span>' : ''}
          </span>
        </label>`;
      }).join('');
      return `<fieldset class="customization-group">
        <legend>${this.escape(group.label)} ${group.required ? '<span class="customization-required">Obrigatório</span>' : ''}</legend>
        <div class="customization-options${comparison ? ' fries-size-options' : ''}">${options}</div>
        ${comparison ? `<p class="customization-help fries-size-help">${product.id==='p-pet002'?'O peso inclui o cheddar e o bacon da receita. ':''}Preços da porção sem promoções, bebidas ou adicionais.</p>` : ''}
      </fieldset>`;
    }).join('');
    document.getElementById('customization-title').textContent = this.displayName(product);
    document.getElementById('customization-content').innerHTML = `<div class="customization-intro">
      ${this.photoMarkup(product.photo_url, 'customization-image')}
      <div><strong>${this.escape(this.displayName(product))}</strong>${this.launchPromoBadge(product)}<span>${this.catalogPrice(product)} · escolha como você prefere</span></div>
      </div>${groups}<p class="customization-help">${config.groups.some(group=>group.key==='gift')?'Preço base do pote, sem surpresa: você só paga a mais se turbinar. A paçoca é presente, sem custo.':'As opções escolhidas aparecem junto ao item no pedido.'}</p>`;
    this.refreshNutrition();
  },
  // Disabled until approval. No public endpoint or ingredient data is exposed.
  nutritionPreview: null,
  async refreshNutrition() {
    if (!this.nutritionPreview) return;
    const root = document.getElementById('customization-content');
    const token = this.nutritionRequest = Symbol();
    root.querySelector('[data-nutrition]')?.remove();
    const slots = this.pendingCombo ? [...root.querySelectorAll('[data-combo-slot]')] : [root];
    const lines = slots.map(slot => {
      const options = {};
      for (const input of slot.querySelectorAll('input:checked')) {
        const key = input.dataset.optionKey || input.name.replace(/^custom-/, '');
        if (input.type === 'checkbox') (options[key] ||= []).push(input.value);
        else options[key] = input.value;
      }
      return {productId: this.pendingCombo ? slot.querySelector('[data-combo-product]')?.value : this.pendingCustomization?.product.id, quantity:1, options};
    });
    try {
      const {total} = await this.nutritionPreview(lines);
      if (!total || this.nutritionRequest !== token) return;
      const info = document.createElement('details');
      info.dataset.nutrition = '';
      const title = document.createElement('summary');
      title.textContent = Math.round(total.kcal) + ' kcal estimadas por ' + (this.pendingCombo ? 'combo' : 'porção');
      info.append(title, 'Proteínas ' + total.protein.toFixed(1) + ' g · Carboidratos ' + total.carbs.toFixed(1) + ' g · Gorduras ' + total.fat.toFixed(1) + ' g');
      root.append(info);
    } catch { /* Nutrition availability must never block ordering. */ }
  },
  readCustomization(){const pending=this.pendingCustomization;if(!pending)return null;const options={};for(const group of pending.config.groups){const type=group.type||'radio';const inputs=[...document.querySelectorAll(`input[name="custom-${group.key}"]`)];const selected=inputs.filter(input=>input.checked).map(input=>input.value);if(group.required&&!selected.length){this.toast(`Escolha: ${group.label}.`);return null}if(selected.length)options[group.key]=type==='checkbox'?selected:selected[0]}return options},
  confirmCustomization(){if(this.storeClosed())return;if(this.pendingCombo){const selections=this.readComboSelection();if(!selections)return;this.combos.set(crypto.randomUUID(),{promotion:this.pendingCombo,selections});this.pendingCombo=null;this.closeCustomization();if(this.coupon)this.clearCoupon('Carrinho alterado. Aplique o cupom novamente.');this.renderCart();if(typeof document.querySelector==='function')this.refreshQuote();return}const options=this.readCustomization();if(!options)return;const product=this.pendingCustomization.product;if(!Number.isFinite(this.productUnitPrice(product,options))){this.toast('Preço indisponível. Atualize o cardápio.');return}this.change(product.id,1,options);this.closeCustomization()},
  closeCustomization(){this.pendingCustomization=null;this.pendingCombo=null;const overlay=document.getElementById('customization-overlay');overlay.classList.remove('open');overlay.setAttribute('aria-hidden','true');document.body.style.overflow='';
    this.customizationReturn?.focus();
    this.customizationReturn = null;
  },
  cartProductId(key){return String(key).split('::')[0]},
  cartKey(productId,options={}){return `${productId}::${encodeURIComponent(JSON.stringify(options||{}))}`},
  qty(id){const direct=[...this.cart].reduce((total,[key,quantity])=>total+(this.cartProductId(key)===id?quantity:0),0);const combo=[...this.combos.values()].flatMap(combo=>combo.selections.flatMap(group=>group.items)).filter(item=>item.productId===id).reduce((sum,item)=>sum+item.quantity,0);return direct+combo},
  supportsFlavoredIce(id){return ['p-drk010','p-drk011'].includes(id)},
  change(id,delta,options){if(!this.apiActive||(delta>0&&this.storeClosed()))return;const productId=this.cartProductId(id),product=this.products.find(p=>p.id===productId);if(!product)return;let key;if(this.cart.has(id))key=id;else if(delta<0&&!options)key=[...this.cart.keys()].filter(item=>this.cartProductId(item)===productId).at(-1)||this.cartKey(productId,{});else key=this.cartKey(productId,options||{});const current=this.cart.get(key)||0,available=Math.max(0,this.stockLimit(product)-this.qty(productId)+current),qty=Math.max(0,Math.min(available,current+delta));if(qty){this.cart.set(key,qty);this.productOptions.set(key,options||this.productOptions.get(key)||{})}else{this.cart.delete(key);this.productOptions.delete(key)}if(this.coupon)this.clearCoupon('Carrinho alterado. Aplique o cupom novamente.');this.renderCatalog();this.decoratePromotionPrices();this.renderCart();if(typeof document.querySelector==='function')this.refreshQuote()},
  categories(){const available=new Set(this.products.map(p=>this.categoryLabel(p.category,p)));return ['Todos',...this.categoryOrder.filter(c=>available.has(c)),...([...available].filter(c=>!this.categoryOrder.includes(c))) ]},
  searchText(value) { return String(value).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR'); },
  renderCategories(){document.getElementById('category-list').innerHTML=this.categories().map(c=>`<button class="category-button ${c===this.category?'active':''}" data-category="${this.escape(c)}" aria-pressed="${c===this.category}">${this.escape(c)}</button>`).join('')},
  renderCatalog(){
    if(!this.apiActive){document.getElementById('catalog').innerHTML='<div class="catalog-empty">Cardápio temporariamente indisponível.<br><button type="button" data-retry>Tentar novamente</button></div>';return}
    const closed=this.storeClosed();
    const list=this.products.filter(p=>(this.fulfillmentType==='retirada'||!['p-drk001','p-drk010','p-drk011'].includes(p.id))&&this.categoryMatches(p,this.category)&&this.searchText(`${this.displayName(p)} ${this.displaySubtitle(p)} ${p.name} ${this.displayDescription(p)}`).includes(this.search)).sort((a,b)=>{
      const rank=p=>this.categoryOrder.indexOf(this.categoryLabel(p.category,p).split(' · ')[0]);
      const launch=p=>{const i=this.launchOrder.indexOf(p.id);return i<0?999:i};
      return ((rank(a)<0?999:rank(a))-(rank(b)<0?999:rank(b)))||(launch(a)-launch(b));
    });
    document.getElementById('catalog').innerHTML=list.length?list.map(p=>{const q=this.qty(p.id),stock=this.stockLimit(p),unavailable=stock<=0,label=this.editorialLabel(p),notice=this.productNotice(p),category=this.categoryLabel(p.category,p),meta=unavailable?'Indisponível':'Disponível';return `<article class="product-card ${q?'selected':''}">${this.photoMarkup(p.photo_url,'product-image')}<div class="product-info"><div class="product-title-row"><span class="product-category">${this.escape(category)}</span>${label?`<em class="product-badge">${label}</em>`:''}${this.launchPromoBadge(p)}</div><h2>${this.escape(this.displayName(p))}</h2>${this.displaySubtitle(p)?`<p class="product-subtitle">${this.escape(this.displaySubtitle(p))}</p>`:''}<p class="product-description">${this.escape(this.displayDescription(p))}</p>${this.isReferencePhoto(p.photo_url)?'<small class="catalog-photo-note">Foto ilustrativa</small>':''}${notice?`<p class="allergen-note">${this.escape(notice)}</p>`:''}${closed?'':`<small class="availability-note">${meta}</small>`}<div class="product-footer"><span class="product-price">${this.catalogPrice(p)}</span>${closed?'':`<div class="qty-control" aria-label="Quantidade"><button data-action="dec" data-id="${this.escape(p.id)}" ${q?'':'disabled'} aria-label="Diminuir">−</button><output>${q}</output><button data-action="inc" data-id="${this.escape(p.id)}" ${unavailable||q>=stock?'disabled':''} aria-label="Adicionar">Adicionar</button></div>`}</div></div></article>`}).join(''):'<div class="catalog-empty">Nenhum produto encontrado.</div>';
  },
  decoratePromotionPrices(){if(typeof document.querySelectorAll!=='function')return;document.querySelectorAll('#catalog .product-card').forEach(card=>{const title=card.querySelector('h2')?.textContent,product=this.products.find(item=>this.displayName(item)===title),promo=this.launchPromo(product)?null:this.productPromotion(product);if(!product||!promo)return;const price=card.querySelector('.product-price');if(price)price.innerHTML=`<span class="price-promo"><em>-${promo.discount}%</em><del>${this.money(promo.normal)}</del><strong>${this.money(promo.final)}</strong></span>`})},
  decorateCustomizationPromotion(){const product=this.pendingCustomization?.product,promo=this.launchPromo(product)?null:this.productPromotion(product),target=document.querySelector('.customization-intro span');if(!promo||!target)return;target.innerHTML=`<span class="price-promo"><em>-${promo.discount}%</em><del>${this.money(promo.normal)}</del><strong>${this.money(promo.final)}</strong></span> · escolha como você prefere`},
  cartData(){return [...this.cart].map(([key,quantity])=>({key,product:this.products.find(p=>p.id===this.cartProductId(key)),quantity,options:this.productOptions.get(key)||{}})).filter(i=>i.product)},
  comboData(){return [...this.combos.values()]},
  comboLines(){return this.comboData().flatMap(combo=>combo.selections.flatMap(group=>group.items.map(item=>({...item,product:this.products.find(product=>product.id===item.productId),promotion:combo.promotion,groupId:group.groupId,groupName:combo.promotion.groups.find(groupInfo=>groupInfo.id===group.groupId)?.name}))))},
  allPromotionsPayload(){return this.comboData().map(combo=>({promotionId:combo.promotion.id,selections:combo.selections}))},
  cartPayloadItems(){return this.cartData().map(i=>({productId:i.product.id,quantity:i.quantity,expectedUnitPrice:this.productUnitPrice(i.product,i.options),options:i.options,flavoredIce:Boolean(i.options.flavoredIce)}))},
  comboAppliedPrice(combo){const percent=combo.promotion.discount_percent;let total=percent!=null?0:Number(combo.promotion.combo_price);for(const groupSelection of combo.selections){const group=combo.promotion.groups.find(item=>item.id===groupSelection.groupId);for(const selected of groupSelection.items){const product=this.products.find(item=>item.id===selected.productId);if(!product)continue;if(percent!=null){total+=this.productUnitPrice(product,selected.options||{})*Number(selected.quantity||1);continue;}const allowed=group?.products.find(item=>item.id===selected.productId),optionExtra=Math.max(0,this.productUnitPrice(product,selected.options||{})-this.productUnitPrice(product,{}));total+=(Number(allowed?.surcharge||0)+optionExtra)*Number(selected.quantity||1)}}total=Math.round((total+Number.EPSILON)*100)/100;if(percent!=null)total-=Math.round((total*Number(percent)/100+Number.EPSILON)*100)/100;return Math.round((total+Number.EPSILON)*100)/100},
  subtotal(){const direct=this.cartData().reduce((s,i)=>s+this.productUnitPrice(i.product,i.options)*i.quantity,0);const combos=this.comboData().reduce((sum,combo)=>sum+this.comboAppliedPrice(combo),0);return Math.round((direct+combos+Number.EPSILON)*100)/100},
  hasAlcohol(){return [...this.cartData().map(i=>i.product),...this.comboLines().map(i=>i.product).filter(Boolean)].some(product=>['Drinks','Cervejas'].includes(product.category))},
  cartStorageKey() { return 'petisbar.cart.v1:' + (this.tableNumber ? 'mesa:' + this.tableNumber : 'vitrine'); },
  restoreCart() {
    this.cartRestored = true;
    if (this.privatePreview) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(this.cartStorageKey()) || 'null');
      if (!saved) return;
      for (const item of saved.items) this.addReorderItem(item);
      for (const combo of saved.combos) {
        const promotion = this.promotionsForMode().find(item => item.id === combo.promotionId);
        if (promotion && this.validComboSelections(promotion, combo.selections)) {
          this.combos.set(crypto.randomUUID(), { promotion, selections: combo.selections });
        }
      }
    } catch {}
  },
  renderCart(){
    if (!this.privatePreview && this.apiActive && this.cartRestored) {
      try {
        sessionStorage.setItem(this.cartStorageKey(), JSON.stringify({
          items: this.cartPayloadItems(),
          combos: this.allPromotionsPayload(),
        }));
      } catch {}
    }
    const data=this.cartData(),comboCount=(this.apiActive?this.comboData():[]).reduce((sum,combo)=>sum+combo.selections.reduce((n,group)=>n+group.items.reduce((m,item)=>m+item.quantity,0),0),0),count=data.reduce((s,i)=>s+i.quantity,0)+comboCount,subtotal=this.subtotal();
    document.getElementById('cart-fab').classList.toggle('hidden',!count);document.getElementById('cart-count').textContent=count;document.getElementById('cart-fab-total').textContent=this.money(Math.max(0,(this.quote?.subtotalNormal??subtotal)-(this.quote?.promotionDiscount||0)-(this.coupon?.discount||0)));
    const direct=data.map(i=>`<div class="cart-item"><div><strong>${this.escape(i.product.name)}</strong><small>${i.quantity} × ${Number.isFinite(this.productUnitPrice(i.product,i.options))?this.money(this.productUnitPrice(i.product,i.options)):'Preço indisponível'}${this.optionSummary(i.options)}</small></div><div class="qty-control"><button data-action="dec" data-id="${this.escape(i.key)}">−</button><output>${i.quantity}</output><button data-action="inc" data-id="${this.escape(i.key)}" ${this.storeClosed()?'disabled':''}>+</button></div></div>`);
    const comboCards=(this.apiActive?[...this.combos.entries()]:[]).map(([instanceId,combo])=>{const summary=combo.selections.flatMap(group=>group.items.map(item=>{const product=this.products.find(p=>p.id===item.productId);const groupName=combo.promotion.groups.find(p=>p.id===group.groupId)?.name;return `${groupName}: ${product?.name||item.productId}${this.optionSummary(item.options)}`})).map(value=>this.escape(value)).join('<br>');return `<div class="combo-cart-item"><div><strong class="combo-cart-title">${this.escape(combo.promotion.name)} · ${this.money(this.comboAppliedPrice(combo))}</strong><small>${summary}</small></div><button type="button" data-combo-remove="${this.escape(instanceId)}">Remover</button></div>`});
    document.getElementById('cart-items').innerHTML=[...comboCards,...direct].join('');
    const drinks = this.products.filter(product => this.categoryMatches(product, 'Bebidas não Alcoólicas'));
    const showSuggestion = !this.storeClosed() && data.some(item => ['Batatas Recheadas','Petiscos'].some(category => this.categoryMatches(item.product, category)))
      && drinks.some(product => this.stockLimit(product) > 0)
      && !drinks.some(product => this.qty(product.id) > 0);
    document.getElementById('cart-suggestion')?.classList.toggle('hidden', !showSuggestion);
    this.renderCheckout();
  },
  async loadStamps(){
    try{
      const response=await fetch(this.endpoint('/customer/stamps'),{credentials:'include',headers:{Accept:'application/json'},cache:'no-store',signal:AbortSignal.timeout(8000)});
      if(!response.ok)throw new Error();
      this.stampGiftAvailable=Number((await response.json()).data?.available)>0;
    }catch{this.stampGiftAvailable=false}
    this.renderStampGift();
  },
  renderStampGift(){
    const row=document.getElementById('stamp-gift-row'),input=document.getElementById('use-stamp-gift');
    if(!row||!input)return;
    const allowed=!this.tableNumber&&(this.privatePreview||this.stampGiftAvailable);
    row.classList.toggle('hidden',!allowed);
    input.disabled=!allowed;
    if(!allowed)input.checked=false;
  },
  showStampInvite(data){
    const invite=document.getElementById('stamp-invite'),link=document.getElementById('stamp-invite-link');
    if(!invite||!link)return;
    invite.classList.toggle('hidden',this.privatePreview||data?.simulated||data?.stampEligible!==true);
    if(this.privatePreview||data?.simulated||data?.stampEligible!==true)return;
    const claim=typeof data.stampClaimToken==='string'&&/^[0-9a-f]{64}$/.test(data.stampClaimToken)?data.stampClaimToken:null;
    link.href='./pages/minha-conta.html'+(claim?'#selo='+claim:'');
    link.textContent=claim?'Seu pedido vale 1 selo. Entre para guardar seu selo.':'Seu selo entra no cartão quando o pedido for concluído.';
  },
  readRewardLink(){
    const token=location.hash.match(/^#batidinha=([0-9a-f]{32}|demo)$/)?.[1];
    if(this.privatePreview){this.rewardToken=token==='demo'?'demo':null;return;}
    try{
      if(token&&token!=='demo')sessionStorage.setItem('petisbar.reorderReward',token);
      const saved=token&&token!=='demo'?token:sessionStorage.getItem('petisbar.reorderReward');
      this.rewardToken=/^[0-9a-f]{32}$/.test(saved||'')?saved:null;
    }catch{this.rewardToken=token&&token!=='demo'?token:null}
    if(token&&typeof history!=='undefined')history.replaceState(null,'',location.pathname+location.search);
  },
  removeReorderReward(){
    this.rewardToken=null;
    if(!this.privatePreview)try{sessionStorage.removeItem('petisbar.reorderReward')}catch{}
  },
  rewardMessage(error){
    return {
      reorder_reward_minimum:'Adicione R$ 59 em produtos para resgatar a batidinha.',
      reorder_reward_not_combinable:'Este benefício não acumula com outras promoções, cupons ou saldo de fidelidade.',
      reorder_reward_invalid:'Não foi possível validar o benefício. Confira o QR da sua comanda.',
      reorder_reward_pending:'Conclua o pedido anterior antes de resgatar.',
      reorder_reward_used:'Este benefício já foi usado.',
      reorder_reward_expired:'O benefício venceu.',
      reorder_reward_phone:'Use o mesmo telefone do pedido que recebeu o QR.',
      reorder_reward_login_required:'Entre na conta do pedido que recebeu o QR.',
      reorder_reward_story_required:'A loja ainda precisa conferir o Story antes do resgate.',
    }[error]||'Não foi possível aplicar o benefício.';
  },
  renderReorderReward(){
    const row=document.getElementById('reorder-reward-row');
    if(!row)return;
    row.classList.toggle('hidden',!this.rewardToken);
    const help=document.getElementById('reorder-reward-message');
    if(!this.rewardToken||!help)return;
    const subtotal=Number(this.quote?.subtotalNormal??0);
    help.textContent=subtotal>=59?'Cortesia no pedido sem outras promoções. Confirme com o telefone usado no pedido anterior.':'Adicione R$ 59 em produtos para resgatar a cortesia.';
  },
  renderCheckout(){this.renderReorderReward();this.renderStampGift();this.renderCouponProgress();const delivery=document.querySelector('[name="fulfillment"]:checked')?.value==='entrega',testMode=this.storefront?.allowOrdersWithoutStockForTesting===true,deliveryResult=delivery?this.deliveryForPostalCode(document.querySelector('[name="postalCode"]')?.value):null,checkoutSubtotal=this.quote?.subtotalNormal??this.subtotal(),deliveryFee=this.deliveryFeeFor(checkoutSubtotal,deliveryResult),freeDelivery=delivery&&deliveryResult&&deliveryFee===0,missingForFreeDelivery=deliveryResult?Math.max(0,deliveryResult.freeAbove-(Number(checkoutSubtotal)||0)):0,promoDiscount=this.quote?.promotionDiscount||0,discount=promoDiscount+(this.coupon?.discount||0),cartLines=[...this.cartData().map(i=>({product:i.product,quantity:i.quantity})),...this.comboLines().filter(i=>i.product).map(i=>({product:i.product,quantity:i.quantity}))],stockTotals=new Map();cartLines.forEach(i=>stockTotals.set(i.product.id,(stockTotals.get(i.product.id)||0)+i.quantity));const stockShort=[...stockTotals].some(([id,quantity])=>{const product=this.products.find(p=>p.id===id);return product&&this.stockLimit(product)<quantity}),priceMissing=!Number.isFinite(this.subtotal()),needsQuote=this.cart.size>0||this.combos.size>0,ready=this.apiActive&&Boolean(this.fulfillmentType)&&(this.storefront?.isOpen||testMode)&&!stockShort&&!priceMissing&&!this.submitting&&(!needsQuote||!this.quoteBusy)&&(!needsQuote||this.quote!==null)&&(!delivery||deliveryResult!==null);document.getElementById('address-fields').classList.toggle('hidden',!delivery);document.querySelectorAll('[data-delivery-required]').forEach(field=>field.required=delivery);document.getElementById('delivery-row').classList.toggle('hidden',!delivery);document.getElementById('coupon-section').classList.toggle('hidden',!this.apiActive);document.getElementById('discount-row').classList.toggle('hidden',!discount);document.getElementById('checkout-discount').textContent=`- ${this.money(discount)}`;document.getElementById('adult-field').classList.toggle('hidden',!this.hasAlcohol());document.getElementById('checkout-subtotal').textContent=priceMissing?'Preço indisponível':this.money(this.quote?.subtotalNormal??this.subtotal());document.getElementById('checkout-delivery').textContent=delivery?(deliveryResult?(freeDelivery?'Grátis':this.money(deliveryFee)):'Área não atendida'):'R$ 0,00';document.getElementById('checkout-total').textContent=priceMissing?'Preço indisponível':this.money(Math.max(0,(this.quote?.subtotalNormal??this.subtotal())+(delivery&&this.apiActive?deliveryFee:0)-discount));const btn=document.getElementById('checkout-button');btn.textContent=testMode?'Simular pedido':'Confirmar pedido';btn.disabled=!ready;btn.hidden=this.storeClosed();document.getElementById('checkout-help').textContent=!this.apiActive?'Cardápio indisponível no momento.':!this.storefront.isOpen&&!testMode?'A loja está fechada no momento.':this.quoteBusy?'Calculando promoções…':needsQuote&&!this.quote?`Não foi possível confirmar o preço${this.quoteError?`: ${this.couponError(this.quoteError)}`:'. Atualize o carrinho.'}`:priceMissing?'O preço de uma opção mudou. Remova o item e escolha novamente.':delivery&&!deliveryResult?this.deliveryAreaUnavailableMessage():stockShort?'O estoque de um item do carrinho mudou. Ajuste a quantidade.':testMode?'Modo de teste: o checkout será validado e calculado, mas nenhum pedido será gravado.':delivery?(freeDelivery?`Você ganhou frete grátis (pedidos a partir de ${this.money(deliveryResult.freeAbove)}).`:`Taxa de entrega de ${this.money(deliveryFee)}. Faltam ${this.money(missingForFreeDelivery)} para frete grátis (a partir de ${this.money(deliveryResult?deliveryResult.freeAbove:59.9)}). Retirada sem taxa.`):'O pedido será enviado ao estabelecimento para confirmação.'},
  async refreshQuote(){if(this.storeClosed()){this.quoteSequence++;this.quote=null;this.quoteBusy=false;this.renderCheckout();return}const sequence=++this.quoteSequence,items=this.cartPayloadItems(),combos=this.allPromotionsPayload();if(!items.length&&!combos.length){this.quote=null;this.quoteError=null;this.quoteBusy=false;this.renderCheckout();return}this.quoteBusy=true;this.quoteError=null;this.renderCheckout();try{const response=await fetch(this.endpoint('/public/pricing/quote'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fulfillmentType:this.fulfillmentType,items,combos}),signal:AbortSignal.timeout(8000)});const body=await response.json();if(!response.ok)throw new Error(body.error);if(sequence!==this.quoteSequence)return;this.quote={subtotalNormal:body.data.subtotalNormal,promotionDiscount:body.data.promotions.reduce((sum,promo)=>sum+Number(promo.discount||0),0),promotions:body.data.promotions,rejectedPromotions:body.data.rejectedPromotions};this.renderCart()}catch(error){if(sequence===this.quoteSequence){this.quote=null;this.quoteError=error.message;this.renderCheckout()}}finally{if(sequence===this.quoteSequence){this.quoteBusy=false;this.renderCheckout()}}},
  clearCoupon(message=''){this.coupon=null;document.getElementById('coupon-status').textContent=message;this.renderCheckout()},
  couponError(code){return({coupon_already_used:'Este cupom já foi usado por este telefone.',first_order_only:'Este cupom é somente para o primeiro pedido deste telefone.',coupon_not_found:'Cupom inválido ou fora da validade.',coupon_minimum_not_met:'Este cupom vale em pedidos a partir de R$ 69,90. Adicione mais um item pra liberar o desconto.',coupon_limit_reached:'Este cupom atingiu o limite de usos.',coupon_not_combinable:'Este cupom não acumula com a promoção aplicada.',invalid_phone:'Digite um WhatsApp válido para aplicar o cupom.',product_unavailable:'Um produto do carrinho não está mais disponível.',product_unavailable_for_fulfillment:'Copão e caipirinha estão disponíveis somente para retirada.',product_options_required:'Escolha todas as opções obrigatórias do produto.',product_options_invalid:'Uma opção escolhida não é válida para este produto.',combo_group_required:'Escolha os componentes obrigatórios do combo.',combo_group_quantity:'Confira a quantidade escolhida em cada grupo.',combo_product_not_allowed:'Um produto escolhido não faz parte deste combo.',combo_options_not_allowed:'Uma opção escolhida não está disponível neste combo.',combo_price_exceeds_normal:'O preço do combo está acima do preço normal dos componentes.',promotion_not_started:'Esta promoção ainda não começou.',promotion_expired:'Esta promoção terminou.'})[code]||'Não foi possível validar o preço, a promoção ou o cupom.'},
  async applyCoupon(){
    const form=document.getElementById('checkout-form'),button=document.getElementById('coupon-apply'),status=document.getElementById('coupon-status');
    const couponRequest=()=>({
      code:form.elements.couponCode.value.trim().toUpperCase(),
      phone:form.elements.phone.value.trim(),fulfillmentType:this.fulfillmentType,
      items:this.cartPayloadItems(),combos:this.allPromotionsPayload(),
    });
    const request=couponRequest();
    if(!request.code){this.toast('Digite o cupom.');return}
    if(!request.phone){this.toast('Digite seu WhatsApp antes de aplicar o cupom.');return}
    if(button.disabled)return;
    const payload=JSON.stringify(request),isCurrent=()=>this.apiActive&&JSON.stringify(couponRequest())===payload;
    const changed=()=>{if(status.textContent==='Verificando…')status.textContent='Pedido alterado. Aplique o cupom novamente.'};
    button.disabled=true;status.textContent='Verificando…';
    try{
      const response=await fetch(this.endpoint('/public/coupons/validate'),{method:'POST',headers:{'Content-Type':'application/json'},body:payload,signal:AbortSignal.timeout(8000)});
      const body=await response.json();
      if(!isCurrent()){changed();return}
      if(!response.ok)throw new Error(body.error);
      this.coupon=body.data;
      this.quote={subtotalNormal:body.data.subtotalNormal,promotionDiscount:body.data.promotionDiscount,promotions:body.data.promotions||[]};
      status.textContent=`Cupom aplicado: ${body.data.description}.`;
      this.renderCart();
    }catch(error){
      if(!isCurrent()){changed();return}
      this.coupon=null;
      if(error.message==='catalog_changed'){
        await this.refresh();
        status.textContent='O preço mudou. Confira o carrinho e aplique novamente.';
      }else status.textContent=this.couponError(error.message);
      this.renderCheckout();
    }finally{button.disabled=false}
  },
  openCart(open) {
    const overlay = document.getElementById('cart-overlay');
    const wasOpen = overlay.classList.contains('open');
    overlay.classList.toggle('open', open);
    overlay.setAttribute('aria-hidden', String(!open));
    document.body.style.overflow = open ? 'hidden' : '';
    if (open && !wasOpen) document.getElementById('cart-close')?.focus();
    if (!open && wasOpen) document.getElementById('cart-fab')?.focus();
  },
  productUnitPrice(product,options={}){let price=product.sale_price==null?NaN:Number(product.sale_price);const groups=Array.isArray(product.option_groups)?product.option_groups:[];if(groups.length){for(const group of groups){const selected=options[group.key],values=Array.isArray(selected)?selected:selected===undefined?[]:[selected];for(const value of values){const choice=group.options.find(option=>option.value===value);if(!choice)continue;const linked=choice.priceProductId?this.products.find(item=>item.id===choice.priceProductId):null,linkedPrice=linked?Number(linked.sale_price):Number(choice.priceProductPrice);if(choice.priceMode==='replace')price=Number.isFinite(linkedPrice)?linkedPrice:NaN;else if(choice.priceMode==='add')price+=Number.isFinite(linkedPrice)?linkedPrice:NaN}}}else{if(product.id==='p-drk001'&&['morango','maracuja'].includes(options.flavor))price=product.option_prices?.flavors?.[options.flavor]==null?NaN:Number(product.option_prices.flavors[options.flavor]);if(['p-pet001','p-pet002'].includes(product.id)&&options.size==='G')price=product.option_prices?.G==null?NaN:Number(product.option_prices.G);if(['p-drk010','p-drk011'].includes(product.id)&&options.beverage)price=Number(product.option_prices?.montagem?.[options.beverage]??(options.beverage==='casa'?product.option_prices?.['500ml']??10:{smirnoff:14.9,whisky:17.9,gin:14.9}[options.beverage]));if(product.id==='p-pet002'&&options.drink&&options.drink!=='none')price+=Number(product.option_prices?.drinks?.[options.drink]);if(product.id==='p-ref001'&&options.sodaFlavor)price=Number(product.option_prices?.soda?.[options.sodaFlavor])}return Number.isFinite(price)?Math.round((price+Number.EPSILON)*100)/100:NaN},
  optionSummary(options={}){const parts=[];if(options.flavor)parts.push(options.flavor==='maracuja'?'Maracujá':options.flavor==='natural'?'Limão':options.flavor[0].toUpperCase()+options.flavor.slice(1));if(options.sodaFlavor)parts.push({'coca-cola':'Coca-Cola',guarana:'Guaraná Antarctica',sprite:'Sprite'}[options.sodaFlavor]||options.sodaFlavor);if(Array.isArray(options.complement)&&options.complement.length)parts.push(`+ ${options.complement.join(', ')}`);if(options.size)parts.push(options.size);if(options.beverage)parts.push({casa:'Copão da Casa 500ml',smirnoff:'Copão Smirnoff 500ml',whisky:'Copão Whisky 500ml',gin:'Copão Gin 500ml',vodka:'Vodka Smirnoff'}[options.beverage]||options.beverage);if(options.iceFlavor)parts.push(`gelo de ${options.iceFlavor==='maracuja'?'maracujá':options.iceFlavor}`);if(options.drink&&options.drink!=='none')parts.push({'coca-cola':'Coca-Cola',guarana:'Guaraná',agua:'Água'}[options.drink]||options.drink);return parts.length?` · ${this.escape(parts.join(' · '))}`:''},
  payload(form){const data=new FormData(form),fulfillmentType=this.tableNumber?'retirada':(this.fulfillmentType||data.get('fulfillment'));return{customer:{name:data.get('name'),phone:data.get('phone')},fulfillmentType,tableNumber:this.tableNumber,address:{postalCode:data.get('postalCode')||'',city:data.get('city')||'',street:data.get('street')||'',number:data.get('number')||'',district:data.get('district')||'',complement:data.get('complement')||'',reference:data.get('reference')||''},paymentMethod:data.get('payment'),couponCode:this.coupon?.code||'',useLoyalty:this.loyaltyAvailable&&data.get('useLoyalty')==='on',notes:data.get('notes')||'',adultConfirmed:data.get('adultConfirmed')==='on',website:data.get('website')||'',items:this.cartPayloadItems(),combos:this.allPromotionsPayload()}},
  async idempotencyKeyFor(payload){const bytes=new TextEncoder().encode(JSON.stringify(payload)),digest=await crypto.subtle.digest('SHA-256',bytes),hash=[...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,'0')).join(''),storageKey='petisbar-pending-order';let saved=null;try{saved=JSON.parse(sessionStorage.getItem(storageKey)||'null')}catch{}if(saved?.hash===hash&&saved.key)return saved.key;const key=crypto.randomUUID();sessionStorage.setItem(storageKey,JSON.stringify({hash,key}));return key},
  validate(payload){if(!this.apiActive||!this.storefront)return'Cardápio indisponível. Tente novamente em instantes.';if(this.storeClosed())return'A loja está fechada no momento.';if(!this.fulfillmentType)return'Escolha retirada ou entrega para continuar.';if(!payload.items.length&&!payload.combos.length)return'Adicione pelo menos um produto ou combo.';if(!Number.isFinite(this.subtotal()))return'O preço de uma opção mudou. Remova o item e escolha novamente.';if(this.quoteBusy||!this.quote)return'Aguarde a confirmação dos preços.';const modeLines=[...this.cartData().map(item=>({product:item.product,options:item.options})),...this.comboLines().filter(item=>item.product).map(item=>({product:item.product,options:item.options}))];if(modeLines.some(item=>!this.productAvailableForMode(item.product,item.options,payload.fulfillmentType)))return'Copão e caipirinha estão disponíveis somente para retirada.';const productCounts=new Map();[...this.cartData().map(i=>({product:i.product,quantity:i.quantity})),...this.comboLines().filter(i=>i.product).map(i=>({product:i.product,quantity:i.quantity}))].forEach(i=>productCounts.set(i.product.id,(productCounts.get(i.product.id)||0)+i.quantity));if([...productCounts].some(([id,quantity])=>this.stockLimit(this.products.find(p=>p.id===id))<quantity))return'O estoque de um item mudou. Ajuste a quantidade.';if(this.subtotal()<Number(this.storefront.minimumOrder ?? 20))return`O pedido mínimo é de ${this.money(Number(this.storefront.minimumOrder ?? 20))}.`;if(payload.fulfillmentType==='entrega'&&(!payload.address.postalCode||!payload.address.city||!payload.address.street||!payload.address.number||!payload.address.district))return'Preencha CEP, cidade, rua, número e bairro.';if(payload.fulfillmentType==='entrega'&&!this.deliveryForPostalCode(payload.address.postalCode))return this.deliveryAreaUnavailableMessage();if(this.hasAlcohol()&&!payload.adultConfirmed)return'Confirme que você tem 18 anos ou mais.';return''},
  async startPixPayment(orderId,trackingToken){
    const panel=document.getElementById('pix-payment'),help=document.getElementById('pix-payment-help'),
      qr=document.getElementById('pix-qr'),copy=document.getElementById('pix-copy'),
      copyButton=document.getElementById('pix-copy-button'),ticket=document.getElementById('pix-ticket'),
      retry=document.getElementById('pix-retry');
    const request=Symbol('pix');
    this.pixRequest=request;
    panel.classList.remove('hidden');
    help.textContent='Gerando pagamento Pix…';
    qr.classList.add('hidden');copy.classList.add('hidden');copyButton.classList.add('hidden');
    ticket.classList.add('hidden');retry.classList.add('hidden');
    copy.value='';qr.removeAttribute('src');ticket.removeAttribute('href');
    copyButton.onclick=null;
    retry.onclick=()=>this.startPixPayment(orderId,trackingToken);
    try{
      const response=await fetch(this.endpoint(`/public/orders/${encodeURIComponent(orderId)}/pix`),{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({trackingToken}),signal:AbortSignal.timeout(10000),
      });
      const body=await response.json();
      if(this.pixRequest!==request)return;
      if(!response.ok||!body.data)throw new Error('pix_unavailable');
      const payment=body.data;
      const messageForState={paid:'Pagamento confirmado.',confirming:'Pagamento em confirmação. Consulte o acompanhamento do pedido.',unavailable:'Este Pix não está mais disponível. Consulte o acompanhamento do pedido.'};
      if(Object.hasOwn(messageForState,payment.state)){
        help.textContent=messageForState[payment.state];return;
      }
      if(typeof payment.qrCodeBase64==='string'&&/^[A-Za-z0-9+/=]+$/.test(payment.qrCodeBase64)){
        qr.src=`data:image/png;base64,${payment.qrCodeBase64}`;
        qr.classList.remove('hidden');
      }
      if(typeof payment.qrCode==='string'&&payment.qrCode.trim()){
        copy.value=payment.qrCode;
        copy.classList.remove('hidden');copyButton.classList.remove('hidden');
        copyButton.onclick=async()=>{
          try{await navigator.clipboard.writeText(copy.value);this.toast('Código Pix copiado.')}
          catch{copy.focus();copy.select();this.toast('Selecione e copie o código Pix.')}
        };
      }
      let ticketUrl;
      try{ticketUrl=new URL(payment.ticketUrl)}catch{}
      if(ticketUrl?.protocol==='https:'){
        ticket.href=ticketUrl.href;ticket.classList.remove('hidden');
      }
      if(qr.classList.contains('hidden')&&copy.classList.contains('hidden')&&ticket.classList.contains('hidden')){
        if(['paid','processed','approved'].includes(payment.status)){help.textContent='Pagamento confirmado.';return}
        throw new Error('pix_unavailable');
      }
      help.textContent='Escaneie o QR Code ou copie o código Pix para pagar.';
    }catch{
      if(this.pixRequest!==request)return;
      help.textContent='Seu pedido foi registrado, mas o Pix não carregou. Tente novamente sem refazer o pedido.';
      retry.classList.remove('hidden');
    }
  },
  async submit(event){
    event.preventDefault();
    if(this.submitting)return;
    this.submitting=true;
    this.renderCheckout();
    const form=event.currentTarget;
    try{
      await this.refresh();
      await this.refreshQuote();
      const payload=this.payload(form);
      if(this.rewardToken)payload.reorderRewardToken=this.rewardToken;
      if((this.privatePreview||this.stampGiftAvailable)&&form.querySelector?.('[name="useStampGift"]')?.checked)payload.useStampGift=true;
      payload.expectedTestMode=this.storefront?.allowOrdersWithoutStockForTesting===true;const error=this.validate(payload);
      if(error){this.toast(error);return}
      payload.idempotencyKey=this.privatePreview?crypto.randomUUID():await this.idempotencyKeyFor(payload);
      if (!this.privatePreview && typeof OrigemPedido !== 'undefined') {
        payload.acquisitionChannel = OrigemPedido.resolve(new FormData(form).get('acquisitionChannel'), Boolean(this.tableNumber));
      }
      const response=await fetch(this.endpoint('/public/orders'),{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':payload.idempotencyKey},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
      const body=await response.json().catch(()=>({}));
      if(!response.ok){
        if(['catalog_changed','product_unavailable','insufficient_stock','payment_unavailable','minimum_order_not_met','delivery_area_unavailable'].includes(body.error)){
          await this.refresh();this.toast(body.error==='delivery_area_unavailable'?this.deliveryAreaUnavailableMessage():'O cardápio mudou. Confira preços, disponibilidade e pagamento antes de tentar novamente.');
        }else if(body.error==='store_closed'){
          await this.refresh();this.toast('A loja está fechada no momento.');
        }else if(body.error==='loyalty_unavailable'){
          this.setLoyaltyAvailable(false);this.toast('O saldo de fidelidade não está disponível. Confira e confirme o pedido sem o desconto.');
        }else if(body.error==='test_mode_changed'){
          await this.refresh();this.toast('O modo de teste foi desativado. Confira o carrinho antes de continuar.');
        }else if(String(body.error||'').startsWith('stamp_gift_')){
          const msg={stamp_gift_unavailable:'Você ainda não tem 10 selos disponíveis.',stamp_gift_login_required:'Entre na sua conta para usar seus selos.',stamp_gift_not_combinable:'A batata de cortesia não acumula com outros benefícios ou promoções.',stamp_gift_paid_order_required:'A cortesia é válida junto de um pedido pago.'};
          this.toast(msg[body.error]||'Não foi possível usar os selos.');
          if(body.error==='stamp_gift_unavailable'&&!this.privatePreview)void this.loadStamps();
        }else if(String(body.error||'').startsWith('reorder_reward_'))this.toast(this.rewardMessage(body.error));
        else this.toast(this.couponError(body.error));
        return;
      }
      if(this.privatePreview && body.data?.simulated!==true)throw new Error('preview_response_required');
      if(body.data?.giftApplied===true)this.removeReorderReward();
      if(body.data?.stampGiftApplied===true&&!this.privatePreview)void this.loadStamps();
      this.showStampInvite(body.data);
      const paymentIsPix=String(body.data?.paymentMethod||payload.paymentMethod||'').trim().toLowerCase()==='pix';
      this.pixRequest=null;
      document.getElementById('pix-payment')?.classList.add('hidden');
      this.cart.clear();this.productOptions.clear();this.flavoredIce.clear();this.combos.clear();this.coupon=null;this.quote=null;if(!this.privatePreview)sessionStorage.removeItem('petisbar-pending-order');
      this.renderPromotions();this.renderCatalog();this.renderCart();this.openCart(false);
      // The order has already been accepted even if the browser blocks local storage.
      if(!this.privatePreview&&body.data.trackingToken)try{localStorage.setItem('petisbar.lastTrackingToken',body.data.trackingToken)}catch{}
      const confirmationNumber=document.getElementById('order-confirmation-number'),confirmation=document.getElementById('order-confirmation'),confirmationMessage=confirmation?.querySelector('span'),trackingLink=confirmation?.querySelector('a[href="./pages/pedido.html"]');
      if(body.data.simulated){
        if(confirmationNumber)confirmationNumber.textContent='Simulação concluída';
        if(confirmationMessage)confirmationMessage.textContent=this.privatePreview
          ? `Total simulado: ${this.money(Number(body.data.total))}.${body.data.giftApplied?' Batidinha de Açaí incluída na simulação.':body.data.stampGiftApplied?' A Coroa de Santa Rosa incluída na simulação.':''} Nenhum pedido ou pagamento foi criado.`
          : 'Checkout validado. Nenhum pedido foi gravado nem enviado ao estabelecimento.';
        document.getElementById('pix-payment')?.classList.add('hidden');
        if(trackingLink)trackingLink.classList.add('hidden');
        if(confirmation){confirmation.classList.remove('hidden');confirmation.scrollIntoView({behavior:'smooth',block:'center'});}
        this.toast('Simulação concluída. Nenhum pedido foi enviado.');
      }else{
        if(confirmationNumber)confirmationNumber.textContent=`Pedido #${body.data.orderNumber}`;
        if(confirmationMessage)confirmationMessage.textContent=body.data.giftApplied?'Seu pedido foi registrado com a Batidinha de Açaí de cortesia.':body.data.stampGiftApplied?'Seu pedido foi registrado com a A Coroa de Santa Rosa de cortesia.':'Seu pedido foi registrado.';
        if(trackingLink)trackingLink.classList.remove('hidden');
        if(confirmation){confirmation.classList.remove('hidden');confirmation.scrollIntoView({behavior:'smooth',block:'center'});}
        this.toast(`Pedido #${body.data.orderNumber} recebido!`);
        if(body.data.id&&body.data.trackingToken&&paymentIsPix)await this.startPixPayment(body.data.id,body.data.trackingToken);
      }
      form.reset();
    }catch{
      this.apiActive=false;this.products=[];this.storefront=null;
      this.openCart(false);this.renderCategories();this.renderCatalog();this.renderCart();
      document.getElementById('service-notice').classList.remove('hidden');
      document.getElementById('service-notice').textContent=this.privatePreview?'Não foi possível concluir a simulação. Nenhum pedido foi enviado.':'Não foi possível confirmar o pedido. Consulte o estabelecimento antes de tentar novamente.';
      this.toast('Conexão interrompida. Confira se o pedido foi recebido antes de reenviar.');
    }finally{this.submitting=false;this.renderCheckout()}
  },
  toast(message){const el=document.getElementById('toast');el.textContent=message;el.classList.add('show');clearTimeout(this.toastTimer);this.toastTimer=setTimeout(()=>el.classList.remove('show'),3500)},
};
document.addEventListener('DOMContentLoaded',()=>Cardapio.init());
