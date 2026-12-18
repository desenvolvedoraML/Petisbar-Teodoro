/* ============================================================
   Petisbar Teodoro — Módulo Produtos
   Orquestra as três abas: Cardápio, Ingredientes, Fichas.
   CRUD completo com duplicar, filtrar, ordenar e validar.
   ============================================================ */

const ProdutosModule = {
  _items: [],
  _search: '',
  _filterCat: '',
  _filterAtivo: 'todos',
  _sortField: 'nome',
  _sortDir: 'asc',
  _activeTab: 'cardapio',
  _serverMode: false,
  _canWrite: true,
  _photoDraft: null,
  _photoRemove: false,
  _photoPreviewUrl: null,
  _ifoodPriceManualEdit: false,
  _ifoodFeePercent: 26.2,
  _deliveryAllocationPercent: null,

  /* ── Inicialização ─────────────────────────────────────────── */

  async init() {
    this._serverMode = API.isServerMode();
    this._canWrite = !this._serverMode || API.hasPermission('catalog.write');
    if (this._serverMode) {
      const tbody = document.getElementById('tbody-cardapio');
      if (tbody) tbody.innerHTML = '<tr><td colspan="10" style="text-align:center;padding:32px;color:var(--text-muted)">Carregando catálogo…</td></tr>';
      try {
        const [produtos, ingredientes, fichas, receitasCurso] = await Promise.all([
          API.getServerProducts(),
          API.getServerIngredients(),
          API.getServerTechnicalSheets(),
          API.getServerRecipeCards(),
        ]);
        this._items = produtos;
        if (API.hasPermission('settings.manage')) {
          try {
            const remoteSettings = await API.getServerSettings();
            Stores.config.set({ ...Stores.config.get(), ...remoteSettings });
            this._deliveryAllocationPercent = Utils.deliveryAllocationPercent(Stores.config.get());
            FichasModule.refreshDeliveryAllocation(this._deliveryAllocationPercent);
          } catch (error) {
            console.warn('Não foi possível atualizar o rateio de entrega nas margens.', error);
          }
        }
        try {
          const ifood = await API.getServerIfoodStatus();
          if (Number.isFinite(Number(ifood.totalFeePercent))) this._ifoodFeePercent = Number(ifood.totalFeePercent);
        } catch { /* a margem ainda pode ser exibida com a taxa configurada padrão */ }
        IngredientesModule.setItems(ingredientes);
        FichasModule.setData({ ingredientes, fichas, receitasCurso });
      } catch (error) {
        UI.toast('Falha ao carregar catálogo do servidor.', 'danger');
        this._items = [];
      }
      if (this._deliveryAllocationPercent === null) {
        this._deliveryAllocationPercent = Utils.deliveryAllocationPercent(Stores.config.get());
      }
    } else {
      this._items = Stores.produtos.get();
      FichasModule.preload();
    }
    this._bindTabs();
    const categories=[...new Set([...CATEGORIAS_PRODUTO,...this._items.map(p=>p.categoria)])].sort((a,b)=>a.localeCompare(b,'pt-BR'));
    const filter=document.getElementById('cardapio-categoria');
    if(filter)filter.innerHTML='<option value="">Todas categorias</option>'+categories.map(c=>`<option value="${Utils.escapeHtml(c)}">${Utils.escapeHtml(c)}</option>`).join('');
    this._switchTab('cardapio');
  },

  /* ── Tabs ──────────────────────────────────────────────────── */

  _bindTabs() {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => this._switchTab(btn.dataset.tab));
    });
  },

  _switchTab(tab) {
    this._activeTab = tab;

    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    document.querySelectorAll('.tab-panel').forEach(panel => {
      panel.classList.toggle('hidden', panel.id !== `tab-${tab}`);
    });

    if (tab === 'cardapio') {
      this._render();
      this._bindCardapioToolbar();
    } else if (tab === 'ingredientes') {
      IngredientesModule.init(this._serverMode ? IngredientesModule._items : null);
    } else if (tab === 'fichas') {
      // Passa apenas produtos ativos para o editor
      FichasModule.init(this._items.filter(p => p.ativo));
    }
  },

  /* ── Filtragem e ordenação (Cardápio) ──────────────────────── */

  _filtered() {
    const q = this._search.toLowerCase();
    const categoryRank = category => {
      const normalized = String(category || '').trim().toLocaleLowerCase('pt-BR');
      if (normalized === 'batatas recheadas') return 0;
      if (normalized === 'petiscos') return 1;
      if (normalized === 'açaí') return 2;
      if (['drinks', 'cervejas'].includes(normalized)) return 3;
      if (['bebidas', 'águas', 'refrigerantes', 'energéticos'].includes(normalized)) return 4;
      return 5;
    };
    return this._items
      .filter(p => {
        if (q && !p.nome.toLowerCase().includes(q) && !(p.codigo || '').toLowerCase().includes(q)) return false;
        if (this._filterCat && p.categoria !== this._filterCat) return false;
        if (this._filterAtivo === 'ativo'   && !p.ativo) return false;
        if (this._filterAtivo === 'inativo' &&  p.ativo) return false;
        return true;
      })
      .sort((a, b) => {
        if (this._sortField === 'nome') {
          const categoryDifference = categoryRank(a.categoria) - categoryRank(b.categoria);
          if (categoryDifference) return categoryDifference;
        }
        const av = this._sortValue(a, this._sortField);
        const bv = this._sortValue(b, this._sortField);
        const aMissing = av === null || av === undefined;
        const bMissing = bv === null || bv === undefined;
        if (aMissing || bMissing) {
          if (aMissing && bMissing) return 0;
          return aMissing ? 1 : -1;
        }
        const cmp = typeof av === 'string' ? av.localeCompare(bv, 'pt-BR') : av - bv;
        return this._sortDir === 'asc' ? cmp : -cmp;
      });
  },

  _sortValue(product, field) {
    if (field === 'categoria') return Utils.displayCategory(product.categoria || '');
    if (field === 'margem') {
      const custo = this.getCusto(product.id);
      return custo !== null && product.precoVenda
        ? ((product.precoVenda - custo) / product.precoVenda) * 100
        : null;
    }
    if (field === 'precoVenda') return Number(product.precoVenda) || 0;
    return product[field] ?? '';
  },

  _sortButton(label, field) {
    const active = this._sortField === field;
    const arrow = active ? (this._sortDir === 'asc' ? '↑' : '↓') : '↕';
    return `<button type="button" class="table-sort-btn${active ? ' is-active' : ''}" data-sort-field="${field}" aria-label="Ordenar por ${label}">${label} <span aria-hidden="true">${arrow}</span></button>`;
  },

  /* ── Custo via Ficha Técnica ───────────────────────────────── */

  getCusto(produtoId) {
    const ficha = FichasModule.getByProduto(produtoId);
    if (ficha) return FichasModule._costComplete(ficha)?FichasModule.calcCusto(ficha):null;
    const produto = this._items.find(p => p.id === produtoId);
    return produto?.custoCompra ?? null;
  },

  /* ── Render tabela Cardápio ────────────────────────────────── */

  _render() {
    const tbody = document.getElementById('tbody-cardapio');
    if (!tbody) return;

    const items = this._filtered();
    if (!items.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="11" style="text-align:center;padding:32px;color:var(--text-muted);font-size:var(--text-sm)">
            Nenhum produto encontrado.
          </td>
        </tr>`;
      return;
    }

    document.querySelector('#table-cardapio thead')?.querySelectorAll('[data-sort-field]').forEach(button => {
      button.classList.toggle('is-active', button.dataset.sortField === this._sortField);
      const arrow = button.querySelector('span');
      if (arrow) arrow.textContent = button.dataset.sortField === this._sortField ? (this._sortDir === 'asc' ? '↑' : '↓') : '↕';
    });

    tbody.innerHTML = items.map(p => {
      const sheet = FichasModule.getByProduto(p.id) || FichasModule._receitasCurso.find(c => c.productId === p.id && c.recipeType === 'product' && c.status === 'ready');
      const serving = sheet && Nutrition.calculate(sheet, FichasModule._ingredientes, FichasModule._receitasCurso).serving;
      const custo  = this.getCusto(p.id);
      const deliveryPercent = this._deliveryAllocationPercent ?? Utils.deliveryAllocationPercent(Stores.config.get());
      const deliveryAllocation = Utils.deliveryAllocationCost(p.precoVenda || 0, deliveryPercent);
      const paymentFee = Utils.deliveryAllocationCost(p.precoVenda || 0, Utils.paymentFeePercent(Stores.config.get()));
      const margem = (custo !== null && p.precoVenda)
        ? Math.round(((p.precoVenda - custo - deliveryAllocation - paymentFee) / p.precoVenda) * 100)
        : null;
      const margemIfood = (custo !== null && p.precoIfood)
        ? Math.round(((p.precoIfood * (1 - this._ifoodFeePercent / 100) - custo) / p.precoIfood) * 100)
        : null;

      const custoStr    = custo !== null
        ? `<div>${Utils.currency(custo)}</div>${p.precoStatus ? `<div style="font-size:var(--text-xs);color:${p.precoStatus === 'provisório' ? 'var(--color-warning)' : 'var(--text-muted)'}">${Utils.escapeHtml(p.precoStatus)} · ${p.precoRevisadoEm ? Utils.formatDate(p.precoRevisadoEm) : ''}</div>` : ''}${p.fontePreco ? `<a href="${Utils.escapeHtml(p.fontePreco)}" target="_blank" rel="noopener" style="font-size:var(--text-xs)">ver fonte</a>` : ''}`
        : '<span style="color:var(--text-muted)">—</span>';
      const margemColor = margem !== null && margem < 0 ? 'var(--color-danger)' : 'var(--color-success)';
      const margemStr   = margem !== null
        ? `<span style="color:${margemColor};font-weight:600">${margem}%</span>`
        : '<span style="color:var(--text-muted)">—</span>';
      const margemIfoodColor = margemIfood !== null && margemIfood < 0 ? 'var(--color-danger)' : 'var(--color-success)';
      const margemIfoodStr = margemIfood !== null
        ? `<span style="color:${margemIfoodColor};font-weight:600">${margemIfood}%</span>`
        : '<span style="color:var(--text-muted)">—</span>';

      // O servidor já calcula o estoque vendável de fichas técnicas. Nunca
      // exiba "ficha" como se fosse uma quantidade disponível.
      const estoque = p.estoqueAtual !== null && p.estoqueAtual !== undefined;
      const estoqueStr = estoque
        ? (p.estoqueAtual <= (p.estoqueMinimo || 0)
            ? `<span style="color:var(--color-danger);font-weight:600">${p.estoqueAtual}</span>`
            : `<span>${p.estoqueAtual}</span>`)
        : '<span style="color:var(--color-danger);font-weight:600">0</span>';

      return `
        <tr>
          <td>
            <div class="product-name-cell">
              ${Utils.productPhoto(p)}
              <div>
                <div style="font-weight:600;color:var(--text-primary)">${Utils.escapeHtml(p.nome)}</div>
                <small>${serving ? Math.round(serving.kcal) + ' kcal estimadas/porção base' : 'Nutrição pendente'}</small>
                ${p.sku ? `<div style="font-size:var(--text-xs);color:var(--text-muted)">${Utils.escapeHtml(p.sku)}</div>` : (p.codigo ? `<div style="font-size:var(--text-xs);color:var(--text-muted)">${Utils.escapeHtml(p.codigo)}</div>` : '')}
              </div>
            </div>
          </td>
          <td style="color:var(--text-muted)">${Utils.escapeHtml(Utils.displayCategory(p.categoria))}</td>
          <td style="font-weight:600">${Utils.currency(p.precoVenda)}</td>
          <td><strong>${p.precoIfood == null ? '—' : Utils.currency(p.precoIfood)}</strong><div style="font-size:var(--text-xs);color:var(--text-muted)">${p.ativoIfood ? 'Ativo' : 'Aguardando integração'}</div></td>
          <td>${custoStr}</td>
          <td title="Margem após custo técnico e rateio estimado de entrega (${deliveryPercent}%). Inclui taxa estimada de pagamento (${Utils.paymentFeePercent(Stores.config.get())}%). Não inclui tributos ou custos fixos.">${margemStr}</td>
          <td title="Preço iFood menos ${this._ifoodFeePercent}% de taxas e o custo do produto">${margemIfoodStr}</td>
          <td style="color:var(--text-muted);text-align:center">${estoqueStr}</td>
          <td style="color:var(--text-muted)">${p.tempoPreparo ? p.tempoPreparo + ' min' : '—'}</td>
          <td>
            <span class="status-dot ${p.ativo ? 'status-dot--active' : 'status-dot--inactive'}"></span>
            <span style="font-size:var(--text-sm);color:var(--text-muted)">${p.ativo ? 'Ativo' : 'Inativo'}</span>
          </td>
          <td>
      <div class="row-actions">
        ${this._canWrite ? `
              <button class="btn-icon" data-action="edit-produto" data-id="${p.id}" title="Editar">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/>
                  <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/>
                </svg>
              </button>
              <button class="btn-icon" data-action="dup-produto" data-id="${p.id}" title="Duplicar">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2"/>
                  <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>
                </svg>
              </button>
              <button class="btn-icon btn-icon--danger" data-action="delete-produto" data-id="${p.id}" title="Excluir">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="3 6 5 6 21 6"/>
                  <path d="M19 6l-1 14H6L5 6"/>
                  <path d="M10 11v6M14 11v6M9 6V4h6v2"/>
                </svg>
              </button>
        ` : '<span style="color:var(--text-muted);font-size:var(--text-sm)">Somente leitura</span>'}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-action="edit-produto"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = this._items.find(p => p.id === btn.dataset.id);
        if (item) this._openForm(item);
      });
    });
    tbody.querySelectorAll('[data-action="dup-produto"]').forEach(btn => {
      btn.addEventListener('click', () => this._duplicate(btn.dataset.id));
    });
    tbody.querySelectorAll('[data-action="delete-produto"]').forEach(btn => {
      btn.addEventListener('click', () => this._confirmDelete(btn.dataset.id));
    });
  },

  /* ── Formulário (modal) ────────────────────────────────────── */

  _openForm(item = null) {
    const editing = !!item;
    this._releaseProductPhotoPreview();
    this._photoDraft = null;
    this._photoRemove = false;

    const catOptions = [...new Set([...CATEGORIAS_PRODUTO,...this._items.map(p=>p.categoria),...(item?.categoria?[item.categoria]:[])])].map(c =>
      `<option value="${c}" ${item?.categoria === c ? 'selected' : ''}>${Utils.escapeHtml(Utils.displayCategory(c))}</option>`
    ).join('');

    UI.openModal({
      title: editing ? 'Editar Produto' : 'Novo Produto',
      size: 'wide',
      body: `
        <form id="form-produto" autocomplete="off">
          <input type="hidden" name="id" value="${item?.id || ''}">

          <h3 class="product-form__section-title">Dados do produto</h3>
          <div class="form-group">
            <label class="form-label">Nome *</label>
            <input class="form-input" name="nome" required placeholder="ex: Caipirinha de Limão 500ml"
              value="${Utils.escapeHtml(item?.nome || '')}">
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:var(--sp-3)">
            <div class="form-group">
              <label class="form-label">Categoria *</label>
              <select class="form-select" name="categoria" required>${catOptions}</select>
            </div>
            <div class="form-group">
              <label class="form-label">Código</label>
              <input class="form-input" name="codigo" placeholder="ex: CAI-LIM"
                value="${Utils.escapeHtml(item?.codigo || '')}">
            </div>
          </div>

          <h3 class="product-form__section-title">Preço e preparo</h3>
          <div class="product-form__grid">
            <div class="form-group">
              <label class="form-label">Preço de venda do cardápio (R$) *</label>
              <input class="form-input" name="precoVenda" type="number" step="0.01" min="0.01"
                required placeholder="0,00" value="${item?.precoVenda ?? ''}">
              <div id="menu-price-guidance" class="product-price-guide" aria-live="polite"></div>
            </div>
            <div class="form-group">
              <label class="form-label">Tempo de Preparo (min)</label>
              <input class="form-input" name="tempoPreparo" type="number" min="0" placeholder="0"
                value="${item?.tempoPreparo ?? ''}">
            </div>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:var(--sp-3)">
            <div class="form-group">
              <label class="form-label">Peso (g)</label>
              <input class="form-input" name="peso" type="number" min="0" placeholder="0"
                value="${item?.peso ?? ''}">
            </div>
            <div class="form-group">
              <label class="form-label">Data de Cadastro</label>
              <input class="form-input" name="dataCadastro" type="date"
                value="${item?.dataCadastro || Utils.today()}" ${this._serverMode?'readonly title="Data automática do cadastro no servidor"':''}>
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">Descrição</label>
            <textarea class="form-input" name="descricao" rows="2"
              style="height:auto;resize:vertical;padding-top:8px"
              placeholder="Descrição curta para o cardápio...">${Utils.escapeHtml(item?.descricao || '')}</textarea>
          </div>

          <div class="product-form__channel">
            <h3 class="product-form__section-title">iFood</h3>
            <div class="form-group">
              <label class="form-label">Preço no iFood — Plano Entrega (R$)</label>
              <input class="form-input" name="precoIfood" type="number" step="0.01" min="0.01"
                value="${item?.precoIfood ?? ''}">
              <small id="ifood-price-hint" class="product-form__hint">A sugestão acompanha o preço de venda. Edite este campo para definir um preço manual; mensalidade não incluída.</small>
            </div>
            <label style="display:flex;align-items:center;gap:var(--sp-2);cursor:pointer"><input type="checkbox" name="ativoIfood" value="true" ${item?.ativoIfood ? 'checked' : ''}><span class="form-label" style="margin:0">Disponível no iFood após ativar a integração</span></label>
          </div>

          <h3 class="product-form__section-title">Imagem e opções</h3>
          <div class="form-group">
            <label class="form-label" for="product-photo-file">Imagem do produto</label>
            <div class="product-photo-editor">
              <div id="product-photo-preview">${Utils.productPhoto(item || { nome: 'Produto', foto: '' }, 'product-photo-icon--editor')}</div>
              <div class="product-photo-editor__controls">
                <input class="form-input" id="product-photo-file" type="file" accept="image/jpeg,image/png,image/webp">
                <small>Escolha uma foto JPG, PNG ou WebP. Ela será ajustada para o cardápio e salva no VPS.</small>
                <button type="button" class="btn btn-secondary btn-sm" id="remove-product-photo">Remover imagem</button>
                <small id="product-photo-status" aria-live="polite">${item?.foto ? 'Imagem atual do produto.' : 'Nenhuma imagem personalizada.'}</small>
              </div>
            </div>
          </div>

          <div class="form-group"><label class="form-label">Opções para o cliente</label><div id="product-option-groups"></div><button type="button" class="btn btn-secondary btn-sm" id="add-product-option-group">+ Grupo de opções</button><small style="display:block;margin-top:8px;color:var(--text-muted)">Preços usam o cadastro do produto escolhido no ERP. Escolha “Somar” para adicional ou “Substituir” para variação de preço.</small></div>

          <div class="form-group">
            <label style="display:flex;align-items:center;gap:var(--sp-2);cursor:pointer">
              <input type="checkbox" name="ativo" value="true"
                ${(!editing || item?.ativo) ? 'checked' : ''}>
              <span class="form-label" style="margin:0">Produto ativo no cardápio</span>
            </label>
          </div>
          ${editing&&this._serverMode?'<section class="card" id="product-usage" aria-live="polite" style="margin-bottom:20px"><strong>Onde este produto é usado</strong><p>Consultando vínculos…</p></section>':''}
        </form>
      `,
      confirmLabel: editing ? 'Salvar' : 'Cadastrar',
      onConfirm: () => this._submitForm(editing, item),
    });
    this._bindIfoodPriceEditor(item);
    this._bindMenuPriceGuidance(item);
    if(editing&&this._serverMode)this._loadProductUsage(item.id);
    this._bindProductPhotoEditor(item);
    this._drawOptionGroups(item?.optionGroups||[]);
    document.getElementById('product-option-groups').addEventListener('click',event=>{
      const button=event.target.closest('[data-option-action]');if(!button)return;
      const groups=this._collectOptionGroups(),groupIndex=Number(button.dataset.group),optionIndex=Number(button.dataset.option),action=button.dataset.optionAction;
      if(action==='add-group')groups.push({key:`grupo${groups.length+1}`,label:'Novo grupo',type:'radio',required:false,options:[{value:'opcao1',label:'Opção 1',priceMode:'base'}]});
      if(action==='remove-group')groups.splice(groupIndex,1);
      if(action==='add-option')groups[groupIndex]?.options.push({value:`opcao${groups[groupIndex].options.length+1}`,label:'Nova opção',priceMode:'base'});
      if(action==='remove-option')groups[groupIndex]?.options.splice(optionIndex,1);
      this._drawOptionGroups(groups);
    });
    document.getElementById('add-product-option-group').addEventListener('click',()=>{const groups=this._collectOptionGroups();groups.push({key:`grupo${groups.length+1}`,label:'Novo grupo',type:'radio',required:false,options:[{value:'opcao1',label:'Opção 1',priceMode:'base'}]});this._drawOptionGroups(groups)});
  },

  _bindMenuPriceGuidance(item) {
    const saleInput = document.querySelector('#form-produto [name="precoVenda"]');
    const guidance = document.getElementById('menu-price-guidance');
    if (!saleInput || !guidance) return;
    this._refreshMenuPriceGuidance(item);
  },

  _refreshMenuPriceGuidance(item) {
    const saleInput = document.querySelector('#form-produto [name="precoVenda"]');
    const guidance = document.getElementById('menu-price-guidance');
    if (!saleInput || !guidance) return;
    const settings = Stores.config.get();
    const allocationPercent = this._deliveryAllocationPercent ?? Utils.deliveryAllocationPercent(settings);
    const paymentFeePercent = Utils.paymentFeePercent(settings);
    const targetMargin = Number(settings.metas?.margemMeta ?? 60);
    const cost = this.getCusto(item?.id) ?? item?.custoCompra ?? null;
    const suggestedPrice = cost !== null ? Utils.menuPriceForMargin(cost, targetMargin, allocationPercent + paymentFeePercent) : null;
    guidance.replaceChildren();
    const title = document.createElement('strong');
    title.className = 'product-price-guide__title';
    title.textContent = 'Composição do preço';
    guidance.append(title);

    const details = document.createElement('div');
    details.className = 'product-price-guide__details';
    const entries = [
      ['Custo técnico', cost === null ? 'Ficha incompleta' : Utils.currency(cost)],
      ['Margem alvo', `${targetMargin}%`],
      ['Rateio de entrega', `${allocationPercent}%`],
      ['Taxa de pagamento', `${paymentFeePercent.toLocaleString('pt-BR')}%`],
    ];
    for (const [label, value] of entries) {
      const row = document.createElement('div');
      const name = document.createElement('span');
      const amount = document.createElement('strong');
      name.textContent = label;
      amount.textContent = value;
      row.append(name, amount);
      details.append(row);
    }
    guidance.append(details);

    if (suggestedPrice === null) {
      const message = document.createElement('p');
      message.className = 'product-price-guide__note';
      message.textContent = 'Complete a ficha técnica e revise a margem para calcular uma sugestão.';
      guidance.append(message);
      return;
    }

    const suggestion = document.createElement('div');
    suggestion.className = 'product-price-guide__suggestion';
    const label = document.createElement('span');
    label.textContent = `Preço sugerido ${Utils.currency(suggestedPrice)}`;
    suggestion.append(label);
    if (Math.abs(Number(saleInput.value) - suggestedPrice) > 0.001) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-secondary btn-sm';
      button.textContent = 'Usar sugestão';
      button.addEventListener('click', () => {
        saleInput.value = suggestedPrice.toFixed(2);
        saleInput.dispatchEvent(new Event('input', { bubbles: true }));
        saleInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
      suggestion.append(button);
    }
    guidance.append(suggestion);
  },

  async _loadProductUsage(id){
    const target=document.getElementById('product-usage');
    try{
      const usage=(await API._request(`/products/${encodeURIComponent(id)}/usage`)).data;
      if(!target?.isConnected)return;
      const escape=Utils.escapeHtml;
      const rows=[...usage.products.map(p=>`Produto: ${escape(p.name)}${p.active?'':' (inativo)'} · Grupo: ${escape(p.groupLabel||'Sem nome')} · Opção: ${escape(p.optionLabel||'Sem nome')}`),...usage.promotions.map(p=>`Promoção: ${escape(p.name)}${p.active?' (ativa)':' (inativa)'}`)];
      target.innerHTML='<strong>Onde este produto é usado</strong>'+(rows.length?`<ul class="product-dependency-list">${rows.map(row=>`<li>${row}</li>`).join('')}</ul><p>Para remover um vínculo, edite o produto ou a promoção indicados. Desativar no cardápio não remove esses vínculos.</p>`:'<p>Nenhum vínculo em opções de produtos ou promoções. O histórico de pedidos é preservado.</p>');
    }catch{if(target?.isConnected)target.innerHTML='<strong>Onde este produto é usado</strong><p>Não foi possível consultar os vínculos. Feche e reabra para tentar novamente; ausência de resposta não significa ausência de vínculo.</p>';}
  },

  _collectOptionGroups(){return [...document.querySelectorAll('[data-option-group]')].map(group=>({
    key:group.querySelector('[data-option-key]').value.trim(),label:group.querySelector('[data-option-label]').value.trim(),
    type:group.querySelector('[data-option-type]').value,required:group.querySelector('[data-option-required]').checked,
    options:[...group.querySelectorAll('[data-option-row]')].map(row=>({value:row.querySelector('[data-option-value]').value.trim(),label:row.querySelector('[data-option-text]').value.trim(),priceMode:row.querySelector('[data-option-price-mode]').value,stockMode:row.querySelector('[data-option-stock-mode]').value,priceProductId:row.querySelector('[data-option-product]').value||null,fulfillmentType:row.querySelector('[data-option-fulfillment]')?.value||null})),
  }))},

  _bindIfoodPriceEditor(item) {
    const saleInput = document.querySelector('#form-produto [name="precoVenda"]');
    const ifoodInput = document.querySelector('#form-produto [name="precoIfood"]');
    const hint = document.getElementById('ifood-price-hint');
    if (!saleInput || !ifoodInput) return;

    this._ifoodPriceManualEdit = false;
    let followsSuggestion = !item || item.precoIfood == null || item.precoVenda == null;
    let requestSequence = 0;
    const money = value => Math.round(Number(value) * 100);
    const modeReady = item?.precoIfood != null && Number(item.precoVenda) > 0
      ? API.previewServerIfoodPrice(Number(item.precoVenda)).then(preview => {
          followsSuggestion = money(item.precoIfood) === money(preview.ifoodPrice);
          if (hint) hint.textContent = followsSuggestion
            ? `Atualiza automaticamente usando ${preview.totalFeePercent}% de taxas totais configuradas no VPS. Edite para fixar um valor manual; mensalidade não incluída.`
            : `Preço manual preservado. A referência atual usa ${preview.totalFeePercent}% de taxas totais configuradas no VPS; mensalidade não incluída.`;
          this._refreshMenuPriceGuidance(item);
        }).catch(() => { followsSuggestion = false; })
      : Promise.resolve();

    if (ifoodInput.value && followsSuggestion && hint) {
      hint.textContent = 'A sugestão acompanha o preço de venda. Edite este campo para definir um preço manual; mensalidade não incluída.';
    }
    ifoodInput.addEventListener('input', () => {
      this._ifoodPriceManualEdit = true;
      requestSequence++;
      if (hint) hint.textContent = 'Preço manual: será mantido ao alterar o preço de venda.';
    });
    saleInput.addEventListener('input', () => {
      const sequence = ++requestSequence;
      this._refreshMenuPriceGuidance(item);
      const saleValue = saleInput.value;
      void modeReady.then(async () => {
        if (!followsSuggestion || this._ifoodPriceManualEdit) return;
        const amount = Number(saleValue);
        if (!(amount > 0)) { ifoodInput.value = ''; return; }
        const preview = await API.previewServerIfoodPrice(amount);
        if (sequence !== requestSequence || saleInput.value !== saleValue || this._ifoodPriceManualEdit || !followsSuggestion) return;
        ifoodInput.value = Number(preview.ifoodPrice).toFixed(2);
        if (hint) hint.textContent = `Sugestão automática com ${preview.totalFeePercent}% de taxas totais configuradas no VPS. Edite este campo para fixar manualmente; mensalidade não incluída.`;
      }).catch(() => {});
    });
  },

  _releaseProductPhotoPreview() {
    if (this._photoPreviewUrl) URL.revokeObjectURL(this._photoPreviewUrl);
    this._photoPreviewUrl = null;
  },

  _renderProductPhotoPreview(photo, name, objectUrl = null) {
    const preview = document.getElementById('product-photo-preview');
    if (!preview) return;
    this._releaseProductPhotoPreview();
    if (objectUrl) {
      this._photoPreviewUrl = objectUrl;
      preview.innerHTML = `<span class="product-photo-icon product-photo-icon--editor"><img src="${Utils.escapeHtml(objectUrl)}" alt="Prévia da foto de ${Utils.escapeHtml(name)}"></span>`;
      return;
    }
    preview.innerHTML = Utils.productPhoto({ nome: name, foto: photo || '' }, 'product-photo-icon--editor');
  },

  async _encodeProductPhoto(file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Escolha uma imagem JPG, PNG ou WebP.');
    if (file.size > 12 * 1024 * 1024) throw new Error('A imagem deve ter até 12 MB antes do ajuste.');
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 1400 / bitmap.width, 1400 / bitmap.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d', { alpha: false });
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Não foi possível processar a imagem.')), 'image/jpeg', 0.84));
      if (blob.size > 1_000_000) throw new Error('A foto continua muito grande após o ajuste. Escolha outra imagem.');
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Não foi possível preparar a imagem.'));
        reader.readAsDataURL(blob);
      });
      return { dataUrl, blob };
    } finally { bitmap.close(); }
  },

  _bindProductPhotoEditor(item) {
    const input = document.getElementById('product-photo-file');
    const status = document.getElementById('product-photo-status');
    input?.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      const previousDraft = this._photoDraft;
      try {
        this._photoDraft = await this._encodeProductPhoto(file);
        this._photoRemove = false;
        this._renderProductPhotoPreview('', item?.nome || document.querySelector('[name="nome"]')?.value || 'Produto', URL.createObjectURL(this._photoDraft.blob));
        if (status) status.textContent = `Prévia pronta: ${file.name}`;
      } catch (error) {
        input.value = '';
        this._photoDraft = previousDraft;
        UI.toast(error.message || 'Não foi possível carregar essa imagem.', 'danger');
      }
    });
    document.getElementById('remove-product-photo')?.addEventListener('click', () => {
      input.value = '';
      this._photoDraft = null;
      this._photoRemove = true;
      this._renderProductPhotoPreview('', item?.nome || document.querySelector('[name="nome"]')?.value || 'Produto');
      if (status) status.textContent = 'A imagem personalizada será removida ao salvar.';
    });
  },

  _drawOptionGroups(groups) {
    const container = document.getElementById('product-option-groups');
    if (!container) return;
    const products = this._items;
    container.innerHTML = groups.map((group, index) => `
      <section class="product-option-group" data-option-group>
        <header class="product-option-group__header">
          <div><strong>${Utils.escapeHtml(group.label || 'Novo grupo')}</strong><span>${(group.options || []).length} opções</span></div>
          <button type="button" class="btn btn-secondary btn-sm" data-option-action="remove-group" data-group="${index}">Remover grupo</button>
        </header>
        <div class="product-option-grid">
          <label>Nome do grupo para o cliente<input class="form-input" data-option-label value="${Utils.escapeHtml(group.label || '')}" placeholder="Ex.: Adicionais"></label>
          <label>O cliente pode escolher<select class="form-select" data-option-type><option value="radio" ${group.type !== 'checkbox' ? 'selected' : ''}>Uma opção</option><option value="checkbox" ${group.type === 'checkbox' ? 'selected' : ''}>Várias opções</option></select></label>
          <label class="product-option-required"><input type="checkbox" data-option-required ${group.required ? 'checked' : ''}> Escolha obrigatória</label>
          <details class="product-option-advanced"><summary>Identificador do grupo</summary><label>Identificador interno<input class="form-input" data-option-key value="${Utils.escapeHtml(group.key || '')}" placeholder="adicionais"></label></details>
        </div>
        <div class="product-option-list">
          ${(group.options || []).map((option, optionIndex) => `
            <article class="product-option-row" data-option-row>
              <header class="product-option-row__header"><strong>${Utils.escapeHtml(option.label || 'Nova opção')}</strong><button type="button" class="product-option-remove" data-option-action="remove-option" data-group="${index}" data-option="${optionIndex}">Remover opção</button></header>
              <div class="product-option-row__main">
                <label>Nome para o cliente<input class="form-input" data-option-text value="${Utils.escapeHtml(option.label || '')}" placeholder="Ex.: Bacon"></label>
                <label>Como cobrar<select class="form-select" data-option-price-mode><option value="base" ${option.priceMode === 'base' ? 'selected' : ''}>Incluído no preço</option><option value="add" ${option.priceMode === 'add' ? 'selected' : ''}>Somar ao preço</option><option value="replace" ${option.priceMode === 'replace' ? 'selected' : ''}>Substituir preço</option></select></label>
                <label>Produto que define o preço<select class="form-select" data-option-product><option value="">Sem produto</option>${products.map(product => `<option value="${Utils.escapeHtml(product.id)}" ${option.priceProductId === product.id ? 'selected' : ''}>${Utils.escapeHtml(product.nome)} · ${Utils.currency(product.precoVenda)}${product.ativo ? '' : ' (inativo)'}</option>`).join('')}</select></label>
              </div>
              <details class="product-option-advanced"><summary>Estoque, disponibilidade e identificador</summary><div class="product-option-row__advanced">
                <label>Identificador interno<input class="form-input" data-option-value value="${Utils.escapeHtml(option.value || '')}" placeholder="bacon"></label>
                <label>Estoque<select class="form-select" data-option-stock-mode><option value="none" ${(option.stockMode || 'none') === 'none' ? 'selected' : ''}>Sem alteração</option><option value="replace" ${option.stockMode === 'replace' ? 'selected' : ''}>Substituir item/receita</option><option value="add" ${option.stockMode === 'add' ? 'selected' : ''}>Consumir junto</option></select></label>
                <label>Disponível para<select class="form-select" data-option-fulfillment><option value="" ${!option.fulfillmentType ? 'selected' : ''}>Retirada e entrega</option><option value="retirada" ${option.fulfillmentType === 'retirada' ? 'selected' : ''}>Somente retirada</option><option value="entrega" ${option.fulfillmentType === 'entrega' ? 'selected' : ''}>Somente entrega</option></select></label>
              </div></details>
            </article>`).join('')}
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-option-action="add-option" data-group="${index}">+ Adicionar opção</button>
      </section>`).join('');
  },

  async _submitForm(editing, original) {
    const form = document.getElementById('form-produto');
    if (!form) return;
    if (!form.checkValidity()) { form.reportValidity(); return; }

    const fd        = new FormData(form);
    const nome      = fd.get('nome').trim();
    const precoVenda = parseFloat(fd.get('precoVenda'));
    const optionGroups=this._collectOptionGroups();

    if (!nome)              { UI.toast('Nome é obrigatório', 'danger'); return; }
    if (!precoVenda || precoVenda <= 0) { UI.toast('Preço deve ser maior que zero', 'danger'); return; }

    const data = {
      ...original,
      id:           fd.get('id') || `p-${Utils.uid()}`,
      nome,
      categoria:    fd.get('categoria'),
      codigo:       fd.get('codigo').trim(),
      descricao:    fd.get('descricao').trim(),
      precoVenda,
      optionGroups,
      precoIfood:   this._ifoodPriceManualEdit ? parseFloat(fd.get('precoIfood')) : undefined,
      ativoIfood:   fd.get('ativoIfood') === 'true',
      tempoPreparo: parseFloat(fd.get('tempoPreparo')) || 0,
      peso:         parseFloat(fd.get('peso')) || 0,
      dataCadastro: fd.get('dataCadastro') || Utils.today(),
      ativo:        fd.get('ativo') === 'true',
      foto:         this._photoDraft?.dataUrl || (this._photoRemove ? null : original?.foto || ''),
      fotoProvisoria: this._photoDraft ? false : (this._photoRemove ? true : original?.fotoProvisoria || false),
    };

    if (this._serverMode) {
      try {
        const saved = await API.saveServerProduct(data);
        const idx = this._items.findIndex(p => p.id === saved.id);
        if (idx >= 0) this._items[idx] = saved;
        else this._items.push(saved);
        UI.toast(editing ? 'Produto atualizado' : 'Produto cadastrado', 'success');
        this._releaseProductPhotoPreview();
        UI.closeModal();
        this._render();
      } catch (error) {
        const messages = {
          validation_error: 'Revise os campos do produto.',
          product_used_by_active_promotion: 'Este produto está em uma promoção ativa. Encerre a promoção antes de desativá-lo.',
          product_used_by_product_options: 'Este produto está vinculado às opções de outro produto. Remova o vínculo antes de desativá-lo.',
          product_option_price_product_missing: 'Uma opção do produto aponta para um cadastro inexistente. Revise os grupos de opções.',
          product_photo_invalid: 'A imagem não foi aceita. Escolha uma foto JPG, PNG ou WebP e tente novamente.',
        };
        const message = messages[error.code]
          || (error.status ? `Não foi possível salvar o produto (erro ${error.status}${error.code ? `: ${error.code}` : ''}).` : 'Não foi possível salvar o produto. Verifique a conexão e tente novamente.');
        UI.toast(message, 'danger');
      }
      return;
    }

    const idx = this._items.findIndex(p => p.id === data.id);
    if (idx >= 0) {
      this._items[idx] = data;
      UI.toast('Produto atualizado', 'success');
    } else {
      this._items.push(data);
      UI.toast('Produto cadastrado', 'success');
    }

    Stores.produtos.set(this._items);
    this._releaseProductPhotoPreview();
    UI.closeModal();
    this._render();
  },

  /* ── Duplicar ──────────────────────────────────────────────── */

  async _duplicate(id) {
    const item = this._items.find(p => p.id === id);
    if (!item) return;

    const copy = {
      ...item,
      id:           `p-${Utils.uid()}`,
      nome:         `${item.nome} (cópia)`,
      codigo:       item.codigo ? `${item.codigo}-C` : '',
      dataCadastro: Utils.today(),
    };
    if (this._serverMode) {
      try {
        const saved = await API.saveServerProduct(copy);
        this._items.push(saved);
        UI.toast('Produto duplicado', 'success');
        this._render();
      } catch {
        UI.toast('Não foi possível duplicar o produto.', 'danger');
      }
      return;
    }

    this._items.push(copy);
    Stores.produtos.set(this._items);
    UI.toast('Produto duplicado', 'success');
    this._render();
  },

  /* ── Exclusão ──────────────────────────────────────────────── */

  _confirmDelete(id) {
    const item = this._items.find(p => p.id === id);
    if (!item) return;

    UI.openModal({
      title: this._serverMode?'Inativar Produto':'Excluir Produto',
      body: `
        <p>Confirma ${this._serverMode?'a inativação':'a exclusão'} de <strong>${Utils.escapeHtml(item.nome)}</strong>?</p>
        <p style="margin-top:var(--sp-2);color:var(--text-muted);font-size:var(--text-sm)">
          ${this._serverMode?'O produto sai do cardápio; pedidos, ficha técnica e histórico serão preservados.':'A ficha técnica associada também será removida permanentemente.'}
        </p>
      `,
      confirmLabel: this._serverMode?'Inativar':'Excluir',
      confirmClass: 'btn-danger',
      onConfirm: async () => {
        if (this._serverMode) {
          try {
            const saved = await API.deactivateServerProduct(id);
            const idx = this._items.findIndex(p => p.id === id);
            if (idx >= 0) this._items[idx] = saved;
            UI.closeModal();
            UI.toast('Produto inativado', 'info');
            this._render();
          } catch (error) {
            const details=error.details||{};
            const promotions=details.promotions||[],products=details.products||[];
            const links=[...promotions.map(name=>`Promoção: ${Utils.escapeHtml(name)}`),...products.map(name=>`Produto: ${Utils.escapeHtml(name)}`)];
            UI.openModal({title:'Produto ainda está vinculado',size:'small',body:`<p>Não é possível excluir <strong>${Utils.escapeHtml(item.nome)}</strong> porque ele ainda é usado em:</p><ul class="product-dependency-list">${links.length?links.map(link=>`<li>${link}</li>`).join(''):'<li>outro cadastro do sistema</li>'}</ul><p class="form-hint">Remova o vínculo indicado e tente novamente.</p>`,confirmLabel:'Fechar',onConfirm:()=>UI.closeModal()});
          }
          return;
        }
        this._items = this._items.filter(p => p.id !== id);
        FichasModule.deleteByProduto(id);
        Stores.produtos.set(this._items);
        UI.closeModal();
        UI.toast('Produto excluído', 'info');
        this._render();
      },
    });
  },

  /* ── Toolbar bindings (aba Cardápio) ───────────────────────── */

  _bindCardapioToolbar() {
    const toolbar=document.getElementById('btn-novo-produto');
    if(toolbar?.dataset.bound==='true')return;
    if(toolbar)toolbar.dataset.bound='true';
    const search      = document.getElementById('cardapio-search');
    const catFilter   = document.getElementById('cardapio-categoria');
    const ativoFilter = document.getElementById('cardapio-ativo');
    const newBtn      = document.getElementById('btn-novo-produto');

    document.querySelectorAll('#table-cardapio [data-sort-field]').forEach(button => {
      if (button.dataset.bound === 'true') return;
      button.dataset.bound = 'true';
      button.addEventListener('click', () => {
        const field = button.dataset.sortField;
        if (this._sortField === field) this._sortDir = this._sortDir === 'asc' ? 'desc' : 'asc';
        else { this._sortField = field; this._sortDir = 'asc'; }
        this._render();
      });
    });

    if (search) {
      search.addEventListener('input', Utils.debounce(() => {
        this._search = search.value;
        this._render();
      }, 250));
    }
    if (catFilter) {
      catFilter.addEventListener('change', () => {
        this._filterCat = catFilter.value;
        this._render();
      });
    }
    if (ativoFilter) {
      ativoFilter.addEventListener('change', () => {
        this._filterAtivo = ativoFilter.value;
        this._render();
      });
    }
    if (newBtn) {
      newBtn.hidden = !this._canWrite;
      if (!this._canWrite) return;
      newBtn.addEventListener('click', () => this._openForm());
    }
  },
};
