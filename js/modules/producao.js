/* ============================================================
   Petisbar Teodoro — ProducaoModule
   Quadro kanban da cozinha. Três colunas:
     Pendentes  → Novo | Aguardando Pagamento | Pago
     Em Produção→ Em Produção
     Prontos    → Pronto | Saiu para Entrega
   ============================================================ */

const ProducaoModule = {
  _serverMode: false,
  _orders: [],
  _canWrite: true,
  _search: '',
  _paused: false,
  _highDemand: false,
  _view: 'kanban',
  _routes: { routes: [], pending: [] },
  _routingRequest: 0,
  _map: null,
  _mapSelected: new Set(),
  _mapDriverId: '',
  _mapEmbedUrl: '',
  _dispatchResult: null,
  _refreshTimer: null,
  _refreshInFlight: null,
  _orderRevision: 0,
  _activeOrderWrites: 0,
  _refreshIntervalMs: 30000,
  _lastRefreshAt: null,
  _refreshFailed: false,

  async init() {
    this._serverMode = API.isServerMode();
    this._canWrite = !this._serverMode || API.hasPermission('orders.write');
    if (this._serverMode) {
      const board = document.getElementById('producao-board');
      if (board) board.innerHTML = '<div class="empty-state"><p>Carregando produção…</p></div>';
      try {
        const orders = await API.getServerOrders();
        this._orders = orders.map(order => this._mapServerOrder(order));
        this._lastRefreshAt = new Date();
        this._refreshFailed = false;
      } catch {
        this._refreshFailed = true;
        UI.toast('Falha ao carregar a produção do servidor.', 'danger');
      }
      try {
        const settings = await API.getServerSettings();
        this._paused = settings['storefront.isOpen'] === false;
        this._highDemand = settings['storefront.highDemand'] === true;
      } catch {
        UI.toast('Não foi possível carregar as configurações da loja.', 'danger');
      }
    }
    this._render();
    this._bindRefresh();
  },

  _mapServerOrder(order) {
    return {
      id: order.id,
      numeroPedido: order.orderNumber,
      clienteNome: order.clientName,
      status: order.status,
      formaPagamento:order.paymentMethod,
      fulfillmentType:order.fulfillmentType,
      customerPhone: order.customerPhone || '',
      deliveryAddress: order.deliveryAddress || {},
      itens: (order.items || []).map(item => ({
        qty: Number(item.quantity),
        nome: item.name,
        grupoCombo: item.comboGroupName || '',
        options: item.options || {},
      })),
      total: Number(order.total),
      observacoes: order.notes,
      dataCriacao: order.createdAt,
      dataAtualizacao: order.updatedAt,
    };
  },

  /* ── Dados ────────────────────────────────────────────────── */

  _pedidos() { return this._serverMode ? this._orders : Stores.pedidos.get(); },

  /* ── Renderização ─────────────────────────────────────────── */

  _render() {
    const board = document.getElementById('producao-board');
    if (!board) return;
    if (this._view === 'routing') { this._renderRouting(board); return; }
    if (this._view === 'mapa') { this._renderMap(board); return; }

    board.innerHTML = `
      <div class="production-toolbar">
        ${this._tabs('kanban')}
        <input class="form-input production-search" id="production-search" placeholder="Buscar (nome, telefone, pedido)" value="${Utils.escapeHtml(this._search)}">
        <button class="btn btn-ghost" id="production-pause">${this._paused ? '▶ Retomar loja' : 'Ⅱ Pausar loja'}</button>
        <button class="btn btn-ghost" id="production-demand">♨ ${this._highDemand ? 'Remover alta demanda' : 'Informar alta demanda'}</button>
        <button class="btn btn-ghost" id="production-report">Abrir relatório diário</button>
        <button type="button" class="btn btn-ghost" id="production-print-sample">Testar comanda 58 mm</button>
        ${this._serverMode ? '<span class="kanban-card__client" id="production-sync"></span>' : ''}
      </div>
      <div class="kanban-board" id="production-columns">${this._renderColumns()}</div>`;

    this._bindCardActions();
    this._bindToolbar();
    this._renderSyncStatus();
  },

  _renderColumns() {
    const normalize = value => String(value ?? '').trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
    const query = normalize(this._search);
    const digits = /^[+\d()\s.-]+$/.test(query) ? query.replace(/\D/g, '') : '';
    const pedidos = this._pedidos().filter(p => !query || normalize(`${p.numeroPedido} ${p.clienteNome || ''}`).includes(query)
      || (digits && String(p.customerPhone || '').replace(/\D/g, '').includes(digits)));
    const pendentes  = pedidos.filter(p => ['Novo', 'Aguardando Pagamento', 'Pago', 'Confirmado'].includes(p.status));
    const emProd     = pedidos.filter(p => p.status === 'Em Produção');
    const prontos    = pedidos.filter(p => p.status === 'Pronto');
    const entregas   = pedidos.filter(p => p.status === 'Saiu para Entrega');
    const finalizados= pedidos.filter(p => ['Entregue', 'Concluído'].includes(p.status));

    return `
      ${this._renderCol('Em análise', pendentes, 'analise')}
      ${this._renderCol('Em preparo', emProd, 'em-preparo')}
      ${this._renderCol('Pronto', prontos, 'pronto')}
      ${this._renderCol('Em entrega', entregas, 'entrega')}
      ${this._renderCol('Finalizados', finalizados, 'finalizados')}
    `;
  },

  _refreshKanban() {
    const columns = document.getElementById('production-columns');
    if (!columns) return;
    const focused = document.activeElement;
    const orderId = columns.contains(focused) && focused?.dataset?.action === 'avancar' ? focused.dataset.id : null;
    columns.innerHTML = this._renderColumns();
    this._bindCardActions();
    if (orderId) {
      const replacement = Array.from(columns.querySelectorAll('[data-action="avancar"]')).find(button => button.dataset.id === orderId);
      (replacement || document.getElementById('btn-refresh-board'))?.focus({ preventScroll: true });
    }
  },

  _tabs(active) {
    const tab = (view, label) => `<button class="production-tab${active === view ? ' is-active' : ''}" data-production-view="${view}">${label}</button>`;
    return `<div class="production-tabs">${tab('kanban', 'Kanban')}${tab('routing', 'Roteirização')}${tab('mapa', 'Mapa de entregas')}</div>`;
  },

  async _renderRouting(board) {
    const revision = ++this._routingRequest;
    const tabs = this._tabs('routing');
    const current = () => this._view === 'routing' && revision === this._routingRequest;
    const renderState = message => {
      board.innerHTML = `<div class="production-toolbar">${tabs}</div><div class="empty-state"><p>${message}</p></div>`;
      this._bindRoutingActions();
    };
    renderState('Carregando rotas…');
    if (this._serverMode) {
      try {
        const routes = await API.getServerDeliveryRoutes();
        if (!current()) return;
        this._routes = routes;
      } catch {
        if (current()) renderState('Não foi possível carregar a roteirização. Use Atualizar para tentar novamente.');
        return;
      }
    }
    const data = this._routes || { routes: [], pending: [] };
    board.innerHTML = `
      <div class="production-toolbar">
        ${tabs}
        ${this._canWrite && this._serverMode ? '<button class="btn btn-ghost" id="delivery-generate">↻ Recalcular rotas</button>' : ''}
      </div>
      <section class="routing-scan-card">
        <div><strong>Expedição</strong><p>Leia o EAN da comanda grampeada na sacola. O pedido precisa estar em <b>Pronto</b>.</p></div>
        ${this._canWrite && this._serverMode ? '<form id="delivery-scan-form" class="routing-scan-form"><input class="form-input" id="delivery-barcode" autocomplete="off" inputmode="numeric" placeholder="Aponte o leitor ou digite PB-000123" aria-label="Código da comanda"><button class="btn btn-primary" type="submit">Adicionar à rota</button></form>' : '<p>Expedição disponível para quem tem permissão para editar pedidos, no modo servidor.</p>'}
      </section>
      ${data.pending?.length ? `<section class="routing-pending"><strong>Aguardando motoboy disponível (${data.pending.length})</strong><div class="routing-pending-list">${data.pending.map(stop => `<span>#${stop.orderNumber} · ${Utils.escapeHtml(stop.areaLabel || 'Área')}</span>`).join('')}</div></section>` : ''}
      <div class="routing-grid">${data.routes?.length ? data.routes.map(route => this._renderRoute(route)).join('') : '<div class="operation-empty">Nenhuma rota gerada. Escaneie uma comanda de entrega pronta.</div>'}</div>`;
    this._bindRoutingActions();
  },

  _renderRoute(route) {
    const stops = route.stops || [];
    const action = !this._serverMode || !this._canWrite ? '' : route.status === 'rascunho' ? `<button class="btn btn-primary btn-sm" data-route-action="confirm" data-route-id="${route.id}">Confirmar rota</button>` : route.status === 'confirmada' ? `<button class="btn btn-primary btn-sm" data-route-action="start" data-route-id="${route.id}">Iniciar rota</button>` : '';
    return `<article class="route-card"><div class="route-card__head"><div><strong>Rota #${route.routeNumber}</strong><span>${route.driver ? Utils.escapeHtml(route.driver.name) : 'Sem motoboy'}</span></div><span class="badge badge-gold">${Utils.escapeHtml(route.status)}</span></div><p class="route-card__areas">${(route.areaKeys || []).map(area => Utils.escapeHtml(area)).join(' · ')}</p><ol class="route-card__stops">${stops.map(stop => `<li><b>#${stop.orderNumber}</b> ${Utils.escapeHtml(stop.clientName || 'Cliente')}<small>${Utils.escapeHtml(stop.areaLabel || '')}</small></li>`).join('')}</ol><div class="operation-actions">${action}${route.driver?.phone ? `<span class="route-card__phone">${Utils.escapeHtml(route.driver.phone)}</span>` : ''}</div></article>`;
  },

  _bindRoutingActions() {
    document.querySelectorAll('[data-production-view]').forEach(button => button.addEventListener('click', async () => {
      this._view = button.dataset.productionView; this._render();
    }));
    document.getElementById('delivery-scan-form')?.addEventListener('submit', async event => {
      event.preventDefault(); const input = document.getElementById('delivery-barcode'); const barcode = input?.value?.trim(); if (!barcode) return;
      try { this._routes = await API.scanServerDeliveryBarcode(barcode); input.value = ''; UI.toast('Pedido adicionado à roteirização.', 'success'); this._render(); }
      catch (error) { const message = error.code === 'order_not_ready' ? `Pedido ainda não está pronto (${error.details?.status || 'status atual'}).` : error.code === 'order_is_pickup' ? 'Este pedido é para retirada, não para entrega.' : error.code === 'invalid_barcode' ? 'Código inválido. Escaneie outra vez ou digite o número do pedido.' : error.code === 'order_not_found' ? 'Pedido não encontrado.' : 'Não foi possível ler esta comanda.'; UI.toast(message, 'danger'); input.select(); }
    });
    document.getElementById('delivery-generate')?.addEventListener('click', async () => { try { this._routes = await API.generateServerDeliveryRoutes(); this._render(); UI.toast('Rotas recalculadas por área.', 'success'); } catch { UI.toast('Não foi possível recalcular as rotas.', 'danger'); } });
    document.querySelectorAll('[data-route-action="confirm"]').forEach(button => button.addEventListener('click', async () => { try { await API.updateServerDeliveryRouteStatus(button.dataset.routeId, 'confirmada'); this._routes = await API.getServerDeliveryRoutes(); this._render(); UI.toast('Rota confirmada.', 'success'); } catch { UI.toast('Não foi possível confirmar a rota.', 'danger'); } }));
    document.querySelectorAll('[data-route-action="start"]').forEach(button => button.addEventListener('click', async () => { try { await API.updateServerDeliveryRouteStatus(button.dataset.routeId, 'em_rota'); this._routes = await API.getServerDeliveryRoutes(); this._render(); UI.toast('Rota iniciada; pedidos marcados como saiu para entrega.', 'success'); } catch { UI.toast('Não foi possível iniciar a rota.', 'danger'); } }));
    document.getElementById('delivery-barcode')?.focus();
  },

  async _renderMap(board) {
    const tabs = this._tabs('mapa');
    if (!this._serverMode) {
      board.innerHTML = `<div class="production-toolbar">${tabs}</div><div class="empty-state"><p>Mapa de entregas disponível no modo servidor.</p></div>`;
      this._bindMapActions();
      return;
    }
    if (!this._map) {
      board.innerHTML = `<div class="production-toolbar">${tabs}</div><div class="empty-state"><p>Carregando mapa de entregas…</p></div>`;
      this._bindMapActions();
      try { this._map = await API.getServerDeliveryMap(); }
      catch {
        board.innerHTML = `<div class="production-toolbar">${tabs}</div><div class="empty-state"><p>Não foi possível carregar o mapa. Use Atualizar para tentar novamente.</p></div>`;
        this._bindMapActions();
        return;
      }
      if (this._view !== 'mapa') return;
    }
    const data = this._map;
    const orders = data.orders || [];
    const selected = orders.filter(order => this._mapSelected.has(order.id));
    if (!this._mapEmbedUrl && data.batches?.[0]) this._mapEmbedUrl = data.batches[0].embedUrl;
    const driverOptions = (data.drivers || []).map(driver =>
      `<option value="${driver.id}"${this._mapDriverId === driver.id ? ' selected' : ''}>${Utils.escapeHtml(driver.name)}${driver.vehicle ? ` · ${Utils.escapeHtml(driver.vehicle)}` : ''}</option>`).join('');
    const result = this._dispatchResult;
    board.innerHTML = `
      <div class="production-toolbar">
        ${tabs}
        <button class="btn btn-ghost" id="delivery-map-refresh">↻ Atualizar mapa</button>
      </div>
      ${result ? `<section class="routing-pending delivery-map-result"><strong>Rota #${result.route.routeNumber} despachada${result.route.driver ? ` com ${Utils.escapeHtml(result.route.driver.name)}` : ''}</strong>
        <div class="operation-actions">
          ${result.mapsUrl ? `<a class="btn btn-primary btn-sm" href="${Utils.escapeHtml(result.mapsUrl)}" target="_blank" rel="noopener">Abrir rota no mapa</a>` : ''}
          ${result.whatsappUrl ? `<a class="btn btn-secondary btn-sm" href="${Utils.escapeHtml(result.whatsappUrl)}" target="_blank" rel="noopener">Enviar rota no WhatsApp do motoboy</a>` : ''}
        </div>
        ${result.allReady ? '<p>Pedidos marcados como saiu para entrega.</p>' : '<p>Rota confirmada. Quando os pedidos estiverem prontos, inicie a rota na Roteirização.</p>'}
      </section>` : ''}
      ${!orders.length ? '<div class="operation-empty">Nenhum pedido de entrega aberto no momento.</div>' : `
      <div class="delivery-map-layout">
        <section class="delivery-map-panel">
          ${this._mapEmbedUrl ? `<iframe class="delivery-map-frame" title="Mapa das entregas" src="${Utils.escapeHtml(this._mapEmbedUrl)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>` : ''}
          <div class="delivery-map-batches">
            <strong>Lotes sugeridos por proximidade</strong>
            ${(data.batches || []).map((batch, index) => `<button type="button" class="btn btn-ghost btn-sm" data-map-batch="${index}">Lote ${index + 1}: ${batch.orderIds.length} entrega(s) · ${Utils.escapeHtml(batch.areaLabels.join(', '))}</button>`).join('')}
          </div>
          <div class="delivery-map-dispatch">
            <label>Motoboy
              <select class="form-input" id="delivery-map-driver">
                <option value="">Sem motoboy definido</option>
                ${driverOptions}
              </select>
            </label>
            <button type="button" class="btn btn-primary" id="delivery-map-dispatch" ${selected.length && this._canWrite ? '' : 'disabled'}>
              Despachar ${selected.length ? `${selected.length} entrega(s)` : 'selecionadas'}
            </button>
          </div>
        </section>
        <section class="delivery-map-groups">
          ${(data.groups || []).map(group => `
            <article class="route-card">
              <div class="route-card__head"><div><strong>${Utils.escapeHtml(group.areaLabel)}</strong><span>${group.orders.length} pedido(s) aberto(s)</span></div></div>
              <ul class="delivery-map-orders">
                ${group.orders.map(order => `<li>
                  <label>
                    <input type="checkbox" data-map-order="${order.id}" ${this._mapSelected.has(order.id) ? 'checked' : ''} ${this._canWrite ? '' : 'disabled'}>
                    <span><b>#${order.orderNumber}</b> ${Utils.escapeHtml(order.clientName || 'Cliente')} · ${Utils.escapeHtml(order.status)}${order.routeNumber ? ` · rota #${order.routeNumber}` : ''}</span>
                  </label>
                  <small>${Utils.escapeHtml(order.addressText || 'Endereço não informado')}</small>
                  <span class="delivery-map-links">
                    ${order.mapsUrl ? `<a href="${Utils.escapeHtml(order.mapsUrl)}" target="_blank" rel="noopener">Mapa</a>` : ''}
                    ${order.wazeUrl ? `<a href="${Utils.escapeHtml(order.wazeUrl)}" target="_blank" rel="noopener">Waze</a>` : ''}
                    <span>${Utils.currency(order.total)}</span>
                  </span>
                </li>`).join('')}
              </ul>
            </article>`).join('')}
        </section>
      </div>`}`;
    this._bindMapActions();
  },

  _bindMapActions() {
    document.querySelectorAll('[data-production-view]').forEach(button => button.addEventListener('click', () => {
      this._view = button.dataset.productionView; this._render();
    }));
    document.getElementById('delivery-map-refresh')?.addEventListener('click', async () => {
      this._map = null; this._mapEmbedUrl = ''; this._dispatchResult = null; this._render();
    });
    document.querySelectorAll('[data-map-order]').forEach(checkbox => checkbox.addEventListener('change', () => {
      if (checkbox.checked) this._mapSelected.add(checkbox.dataset.mapOrder);
      else this._mapSelected.delete(checkbox.dataset.mapOrder);
      this._syncMapEmbed();
      this._render();
    }));
    document.querySelectorAll('[data-map-batch]').forEach(button => button.addEventListener('click', () => {
      const batch = this._map?.batches?.[Number(button.dataset.mapBatch)];
      if (!batch) return;
      this._mapSelected = new Set(batch.orderIds);
      this._mapEmbedUrl = batch.embedUrl || '';
      this._render();
    }));
    document.getElementById('delivery-map-driver')?.addEventListener('change', event => { this._mapDriverId = event.target.value; });
    document.getElementById('delivery-map-dispatch')?.addEventListener('click', async () => {
      const orderIds = [...this._mapSelected];
      if (!orderIds.length) return;
      try {
        this._dispatchResult = await API.dispatchServerDelivery(orderIds, this._mapDriverId || null);
        this._mapSelected = new Set();
        this._map = await API.getServerDeliveryMap();
        this._mapEmbedUrl = this._dispatchResult.embedUrl || '';
        UI.toast(`Rota #${this._dispatchResult.route.routeNumber} despachada.`, 'success');
        this._render();
      } catch (error) {
        const message = error.code === 'order_already_dispatched' ? 'Um dos pedidos já saiu para entrega.'
          : error.code === 'order_not_open' ? 'Um dos pedidos não está mais aberto.'
          : error.code === 'driver_not_found' ? 'Motoboy não encontrado ou inativo.'
          : 'Não foi possível despachar a rota.';
        UI.toast(message, 'danger');
      }
    });
  },

  _syncMapEmbed() {
    const orders = (this._map?.orders || []).filter(order => this._mapSelected.has(order.id));
    if (!orders.length) { this._mapEmbedUrl = this._map?.batches?.[0]?.embedUrl || ''; return; }
    const origin = this._map?.origin || 'Santa Rosa, Niterói, RJ';
    const stops = orders.map(order => order.addressText).filter(Boolean);
    this._mapEmbedUrl = stops.length
      ? `https://maps.google.com/maps?${new URLSearchParams({ output: 'embed', saddr: origin, daddr: stops.join(' to:') }).toString()}`
      : '';
  },

  _renderCol(titulo, pedidos, slug) {
    const cards = pedidos.length
      ? pedidos.map(p => this._renderCard(p)).join('')
      : '<p class="kanban-empty">Sem pedidos</p>';

    return `
      <div class="kanban-col kanban-col--${slug}">
        <div class="kanban-col__header">
          <span class="kanban-col__title">${titulo}</span>
          <span class="kanban-col__count">${pedidos.length}</span>
        </div>
        <div class="kanban-col__body">${cards}</div>
      </div>`;
  },

  _renderItem(item) {
    const labels = {
      size: 'Tamanho', flavor: 'Sabor', sodaFlavor: 'Refrigerante',
      beverage: 'Bebida', iceFlavor: 'Sabor do gelo', drink: 'Bebida',
      complement: 'Complementos', flavoredIce: 'Gelo saborizado',
    };
    const options = item.options || {};
    const details = Object.entries(options).flatMap(([key, selection]) => {
      if (key === 'note' || key.startsWith('_')) return [];
      const label = (Object.hasOwn(labels, key) ? labels[key] : key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ')).trim();
      const snapshotLabel = options._labels?.[key];
      if (typeof snapshotLabel === 'string' && snapshotLabel.trim()) return [`${key === 'gift' ? 'Presente' : label}: ${snapshotLabel}`];
      const values = [selection].flat().flatMap(value => {
        if (value === true) return ['Sim'];
        if (typeof value === 'number' && Number.isFinite(value)) return [String(value)];
        return typeof value === 'string' && value.trim() ? [value.trim().replace(/-/g, ' ')] : [];
      });
      return values.length ? [`${label}: ${values.join(', ')}`] : [];
    });
    const note = typeof options.note === 'string' ? options.note.trim() : '';
    return `<li>
      <strong>${Utils.escapeHtml(String(item.qty))}× ${Utils.escapeHtml(item.nome)}</strong>
      ${item.grupoCombo ? `<span class="kanban-card__item-detail">Combo: ${Utils.escapeHtml(item.grupoCombo)}</span>` : ''}
      ${details.map(detail => `<span class="kanban-card__item-detail">${Utils.escapeHtml(detail)}</span>`).join('')}
      ${note ? `<span class="kanban-card__item-note">Obs. do item: ${Utils.escapeHtml(note)}</span>` : ''}
    </li>`;
  },

  _renderCard(p) {
    const elapsed    = this._elapsed(p.dataCriacao);
    const fulfillment = p.fulfillmentType === 'entrega' ? 'Entrega' : p.fulfillmentType === 'retirada' ? 'Retirada' : '';
    const next       = nextStatus(p.status,p);
    const accepting = this._serverMode && next === 'Em Produção' && ['Novo', 'Pago', 'Confirmado'].includes(p.status);
    const nextLabel = accepting ? (OrderPrinter.prefersMobile() ? 'Aceitar e abrir comanda' : 'Aceitar e imprimir') : `→ ${next || ''}`;

    return `
      <div class="kanban-card" data-id="${p.id}">
        <div class="kanban-card__header">
          <strong>#${p.numeroPedido} — ${Utils.escapeHtml(p.clienteNome || 'Balcão')}</strong>
          <span class="kanban-card__elapsed" data-created-at="${Utils.escapeHtml(p.dataCriacao || '')}">${elapsed}</span>
        </div>
        ${fulfillment ? `<span class="kanban-card__fulfillment">${fulfillment}</span>` : ''}
        <ul class="kanban-card__items">${p.itens.map(item => this._renderItem(item)).join('')}</ul>
        ${p.observacoes ? `<div class="kanban-card__obs">Obs. do pedido: ${Utils.escapeHtml(p.observacoes)}</div>` : ''}
        <div class="kanban-card__footer">
          <span class="kanban-card__total">${Utils.currency(p.total)}</span>
          ${this._serverMode && this._canWrite && OrderPrinter.canReopen(p.status)
            ? `<button type="button" class="btn btn-sm btn-ghost" data-action="comanda" data-id="${p.id}">Comanda</button>` : ''}
          ${this._canWrite && next
            ? `<button type="button" class="btn btn-sm btn-primary" data-action="avancar" data-id="${p.id}">${Utils.escapeHtml(nextLabel)}</button>`
            : ['Entregue', 'Concluído'].includes(p.status) ? '<span class="kanban-card__done">✓ Concluído</span>' : ''}
        </div>
      </div>`;
  },

  _elapsed(dataCriacao) {
    try {
      const mins = Math.floor((Date.now() - new Date(dataCriacao).getTime()) / 60000);
      if (!Number.isFinite(mins)) return '';
      if (mins < 1)  return 'agora';
      if (mins < 60) return `${mins}min`;
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return `${h}h${m > 0 ? m + 'min' : ''}`;
    } catch {
      return '';
    }
  },

  /* ── Ações ────────────────────────────────────────────────── */

  _bindCardActions() {
    document.querySelectorAll('.kanban-card [data-action="comanda"]').forEach(btn => {
      btn.addEventListener('click', () => OrderPrinter.reopen(btn.dataset.id));
    });
    document.querySelectorAll('.kanban-card [data-action="avancar"]').forEach(btn => {
      btn.addEventListener('click', () => this._avancar(btn.dataset.id));
    });
  },

  _bindToolbar() {
    document.getElementById('production-print-sample')?.addEventListener('click', () => OrderPrinter.sample());
    document.querySelectorAll('[data-production-view]').forEach(button => button.addEventListener('click', () => { this._view = button.dataset.productionView; this._render(); }));
    const search=document.getElementById('production-search');
    if(search) search.addEventListener('input',()=>{this._search=search.value;this._refreshKanban();});
    document.getElementById('production-pause')?.addEventListener('click',async()=>{
      if(!this._serverMode){this._paused=!this._paused;this._render();return UI.toast(this._paused?'Loja pausada para novos pedidos.':'Loja retomada.','success');}
      const nextOpen=this._paused;
      try { await API.saveServerSettings({'storefront.isOpen':nextOpen}); this._paused=!nextOpen; this._render(); UI.toast(this._paused?'Loja pausada para novos pedidos.':'Loja retomada.','success'); }
      catch { UI.toast('Não foi possível alterar o estado da loja.','danger'); }
    });
    document.getElementById('production-demand')?.addEventListener('click',async()=>{
      if(!this._serverMode){this._highDemand=!this._highDemand;return UI.toast(this._highDemand?'Alta demanda informada à equipe.':'Aviso de alta demanda removido.','success');}
      const next=!this._highDemand;
      try { await API.saveServerSettings({'storefront.highDemand':next}); this._highDemand=next; this._render(); UI.toast(this._highDemand?'Alta demanda informada à equipe.':'Aviso de alta demanda removido.','success'); }
      catch { UI.toast('Não foi possível atualizar a alta demanda.','danger'); }
    });
    document.getElementById('production-report')?.addEventListener('click',()=>UI.toast('Relatório diário disponível na aba Relatórios.','success'));
  },

  async _avancar(pedidoId) {
    const pedidos = this._pedidos();
    const pedido  = pedidos.find(p => p.id === pedidoId);
    if (!pedido) return;

    const novo = nextStatus(pedido.status,pedido);
    if (!novo) return;
    const printWindow = this._serverMode && novo === 'Em Produção' && typeof OrderPrinter !== 'undefined' ? OrderPrinter.prepareAcceptance() : null;

    if (this._serverMode) {
      ++this._activeOrderWrites;
      ++this._orderRevision;
      try {
        const updated = await API.updateServerOrderStatus(pedidoId, novo);
        const idx = this._orders.findIndex(order => order.id === pedidoId);
        if (idx >= 0) this._orders[idx] = this._mapServerOrder(updated);
        if (updated.printTicket && typeof OrderPrinter !== 'undefined') OrderPrinter.showAccepted(updated.printTicket, printWindow);
        else printWindow?.close?.();
        UI.toast(`#${pedido.numeroPedido} → ${novo}`, 'success');
        this._render();
      } catch (error) {
        printWindow?.close?.();
        UI.toast(error.code === 'insufficient_stock' ? 'Estoque insuficiente para concluir o pedido.' : 'Não foi possível avançar o pedido.', 'danger');
      } finally {
        --this._activeOrderWrites;
      }
      return;
    }

    pedido.status          = novo;
    pedido.dataAtualizacao = new Date().toISOString();
    Stores.pedidos.set(pedidos);

    const eventMap = {
      'Pago':              EVENTS.PEDIDO_PAGO,
      'Em Produção':       EVENTS.PEDIDO_EM_PRODUCAO,
      'Pronto':            EVENTS.PEDIDO_PRONTO,
      'Saiu para Entrega': EVENTS.PEDIDO_SAIU_ENTREGA,
      'Entregue':          EVENTS.PEDIDO_ENTREGUE,
    };
    EventBus.emit(eventMap[novo] || EVENTS.PEDIDO_ATUALIZADO, { pedido });

    if (novo === 'Entregue') {
      if (typeof EstoqueService   !== 'undefined') EstoqueService.baixarEstoque(pedido.id, pedido.itens);
      if (typeof FinanceiroService !== 'undefined') FinanceiroService.registrarVenda(pedido);
    }

    UI.toast(`#${pedido.numeroPedido} → ${novo}`, 'success');
    this._render();
  },

  /* ── Auto-refresh ─────────────────────────────────────────── */

  _renderSyncStatus() {
    const status = document.getElementById('production-sync');
    if (!status) return;
    const time = this._lastRefreshAt?.toLocaleTimeString('pt-BR');
    status.textContent = this._refreshFailed
      ? (time ? `Sem atualização · Última sincronização: ${time}` : 'Não sincronizado')
      : (time ? `Sincronizado às ${time}` : 'Aguardando sincronização');
  },

  _refreshOrders() {
    if (this._activeOrderWrites) return Promise.resolve();
    if (this._refreshInFlight) return this._refreshInFlight;

    const revision = this._orderRevision;
    const refresh = Promise.resolve().then(async () => {
      if (revision !== this._orderRevision) return;
      const orders = await API.getServerOrders();
      if (revision !== this._orderRevision) return;

      const mappedOrders = orders.map(order => this._mapServerOrder(order));
      this._lastRefreshAt = new Date();
      this._refreshFailed = false;
      this._renderSyncStatus();
      if (JSON.stringify(this._orders) === JSON.stringify(mappedOrders)) {
        if (this._view === 'kanban') {
          document.getElementById('production-columns')?.querySelectorAll('[data-created-at]').forEach(elapsed => {
            const label = this._elapsed(elapsed.dataset.createdAt);
            if (label !== elapsed.textContent) elapsed.textContent = label;
          });
        }
        return;
      }
      this._orders = mappedOrders;
      if (this._view === 'kanban') this._refreshKanban();
    }).catch(error => {
      if (revision !== this._orderRevision) return;
      this._refreshFailed = true;
      this._renderSyncStatus();
      throw error;
    }).finally(() => { this._refreshInFlight = null; });
    this._refreshInFlight = refresh;
    return refresh;
  },

  _bindRefresh() {
    const btn = document.getElementById('btn-refresh-board');
    btn?.addEventListener('click', async () => {
      if (!this._serverMode || this._view === 'routing') { this._render(); return; }
      if (this._view === 'mapa') { this._map = null; this._mapEmbedUrl = ''; this._render(); return; }
      try {
        await this._refreshOrders();
      } catch {
        UI.toast('Não foi possível atualizar a produção. Os últimos pedidos exibidos foram mantidos.', 'danger');
      }
    });
    if (!this._serverMode) return;

    const tick = () => {
      if (!document.hidden && this._view === 'kanban') {
        // Keep the last successful order list and let the next tick retry.
        this._refreshOrders().catch(() => {});
      }
    };
    const stop = () => {
      if (this._refreshTimer !== null) clearInterval(this._refreshTimer);
      this._refreshTimer = null;
    };
    const start = () => {
      if (this._refreshTimer === null && !document.hidden) {
        this._refreshTimer = setInterval(tick, this._refreshIntervalMs);
      }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { stop(); return; }
      tick();
      start();
    });
    start();
  },
};
