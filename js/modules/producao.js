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

    board.innerHTML = `
      <div class="production-toolbar">
        <div class="production-tabs"><button class="production-tab is-active" data-production-view="kanban">Kanban</button><button class="production-tab" data-production-view="routing">Roteirização</button></div>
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

  async _renderRouting(board) {
    const revision = ++this._routingRequest;
    const tabs = '<div class="production-tabs"><button class="production-tab" data-production-view="kanban">Kanban</button><button class="production-tab is-active" data-production-view="routing">Roteirização</button></div>';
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
