/* ============================================================
   Petisbar Teodoro — EstoqueModule
   Gestão de estoque de ingredientes: visualização, movimentações
   manuais (entrada, saída, ajuste), histórico e alertas.
   ============================================================ */

const EstoqueModule = {
  _tab: 'ingredientes',
  _busca: '',
  _filtroStatus: 'todos',
  _serverMode: false,
  _canWrite: true,
  _canEditProdutos: true,
  _ingredientes: [],
  _produtos: [],
  _movimentacoes: [],
  _movementPending: false,
  _movementKeys: new Map(),

  _movementRequestKey(fingerprint) {
    if (this._movementKeys.has(fingerprint)) return this._movementKeys.get(fingerprint);
    let key;
    try { key = sessionStorage.getItem(fingerprint); } catch {}
    key ||= crypto.randomUUID();
    this._movementKeys.set(fingerprint, key);
    try { sessionStorage.setItem(fingerprint, key); } catch {}
    return key;
  },

  _forgetMovementRequest(fingerprint) {
    this._movementKeys.delete(fingerprint);
    try { sessionStorage.removeItem(fingerprint); } catch {}
  },

  async init() {
    this._serverMode = API.isServerMode();
    this._canWrite = !this._serverMode || API.hasPermission('stock.write');
    this._canEditProdutos = !this._serverMode || API.hasPermission('catalog.write');
    if (this._serverMode) {
      const el = document.getElementById('estoque-content');
      if (el) el.innerHTML = '<div class="empty-state"><p>Carregando estoque…</p></div>';
      try {
        const [ingredientes, produtos, movimentacoes] = await Promise.all([
          API.getServerIngredients(),
          API.getServerProducts(),
          API.getServerStockMovements(),
        ]);
        this._ingredientes = ingredientes;
        this._produtos = produtos;
        this._movimentacoes = movimentacoes;
      } catch {
        UI.toast('Falha ao carregar estoque do servidor.', 'danger');
        this._ingredientes = [];
        this._produtos = [];
        this._movimentacoes = [];
      }
    } else {
      this._produtos = Stores.produtos.get();
    }
    this._render();
    this._bindEvents();
    this._verificarAlertasAutomaticos();
  },

  _getIngredientes() {
    return this._serverMode ? this._ingredientes : Stores.ingredientes.get();
  },

  _getMovimentacoes() {
    return this._serverMode ? this._movimentacoes : Stores.movimentacoes.get();
  },

  _getProdutos() {
    return this._serverMode ? this._produtos : Stores.produtos.get();
  },

  _pontoPedido(item) {
    const minimo = Number(item.estoqueMinimo) || 0;
    const consumoNoPrazo = (Number(item.consumoMedioDiario) || 0) * (Number(item.prazoReposicaoDias) || 0);
    return Math.max(minimo, consumoNoPrazo);
  },

  _precisaComprar(item) {
    return Number(item.estoqueAtual) < this._pontoPedido(item);
  },

  _render() {
    const el = document.getElementById('estoque-content');
    if (!el) return;
    const ings = this._getIngredientes();
    const criticos = ings.filter(i => i.ativo && this._precisaComprar(i)).length;
    const valorTotal = ings.filter(i => i.ativo).reduce((s, i) => s + (i.estoqueAtual * i.custoUnitario), 0);

    el.innerHTML = `
      <div class="kpi-row" style="margin-bottom:var(--sp-5)">
        <article class="kpi-card ${criticos > 0 ? 'kpi-card--warn' : 'kpi-card--ok'}">
          <span class="kpi-card__label">Alertas</span>
          <strong class="kpi-card__value">${criticos}</strong>
          <small class="kpi-card__sub">${criticos > 0 ? 'compras antecipadas' : 'tudo ok'}</small>
        </article>
        <article class="kpi-card">
          <span class="kpi-card__label">Ingredientes</span>
          <strong class="kpi-card__value">${ings.filter(i => i.ativo).length}</strong>
          <small class="kpi-card__sub">cadastrados</small>
        </article>
        <article class="kpi-card">
          <span class="kpi-card__label">Valor em Estoque</span>
          <strong class="kpi-card__value">${Utils.currency(valorTotal)}</strong>
          <small class="kpi-card__sub">custo total</small>
        </article>
        <article class="kpi-card">
          <span class="kpi-card__label">Movimentações</span>
          <strong class="kpi-card__value">${this._getMovimentacoes().length}</strong>
          <small class="kpi-card__sub">registradas</small>
        </article>
      </div>

      <div class="module-tabs">
        <button class="tab-btn ${this._tab === 'ingredientes' ? 'active' : ''}" data-est-tab="ingredientes">Ingredientes</button>
        <button class="tab-btn ${this._tab === 'produtos' ? 'active' : ''}" data-est-tab="produtos">Produtos</button>
        <button class="tab-btn ${this._tab === 'movimentacoes' ? 'active' : ''}" data-est-tab="movimentacoes">Movimentações</button>
        <button class="tab-btn ${this._tab === 'alertas' ? 'active' : ''}" data-est-tab="alertas">
          Alertas ${criticos > 0 ? `<span class="count-badge">${criticos}</span>` : ''}
        </button>
      </div>

      <div id="est-tab-body">
        ${this._renderTab(ings)}
      </div>
    `;
  },

  _renderTab(ings) {
    if (this._tab === 'produtos') return this._renderProdutos();
    if (this._tab === 'movimentacoes') return this._renderMovimentacoes();
    if (this._tab === 'alertas')       return this._renderAlertas(ings);
    return this._renderIngredientes(ings);
  },

  _normalizarBusca(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  },

  _renderProdutos() {
    let data = this._getProdutos().filter(p => p.ativo);
    if (this._busca) {
      const b = this._normalizarBusca(this._busca);
      data = data.filter(p => this._normalizarBusca(`${p.nome} ${p.categoria} ${p.descricao || ''}`).includes(b));
    }
    if (this._filtroStatus === 'critico') data = data.filter(p => p.estoqueAtual !== null && Number(p.estoqueAtual) <= Number(p.estoqueMinimo || 0));
    if (this._filtroStatus === 'ok') data = data.filter(p => p.estoqueAtual === null || Number(p.estoqueAtual) > Number(p.estoqueMinimo || 0));
    return `
      <div class="module-toolbar">
        <input type="text" class="form-input toolbar-search" id="est-busca" placeholder="Buscar produto…" value="${Utils.escapeHtml(this._busca)}">
        <select class="form-input toolbar-filter" id="est-status">
          <option value="todos" ${this._filtroStatus === 'todos' ? 'selected' : ''}>Todos</option>
          <option value="critico" ${this._filtroStatus === 'critico' ? 'selected' : ''}>Estoque crítico</option>
          <option value="ok" ${this._filtroStatus === 'ok' ? 'selected' : ''}>Estoque OK</option>
        </select>
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Produto</th><th>Categoria</th><th>Descrição</th><th style="text-align:right">Estoque Atual</th><th>Status</th>${this._canEditProdutos ? '<th>Ações</th>' : ''}</tr></thead>
        <tbody>${data.length ? data.map(p => {
          const tracked = p.estoqueAtual !== null && p.estoqueAtual !== undefined;
          const qty = tracked ? Number(p.estoqueAtual) : null;
          const critical = tracked && qty <= Number(p.estoqueMinimo || 0);
          return `<tr class="${critical ? 'row--alert' : ''}"><td style="font-weight:600">${Utils.escapeHtml(p.nome)}<div style="font-size:var(--text-xs);color:var(--text-muted)">${Utils.escapeHtml(p.codigo || p.sku || '')}</div></td><td style="color:var(--text-muted)">${Utils.escapeHtml(Utils.displayCategory(p.categoria))}</td><td style="color:var(--text-muted);font-size:var(--text-sm)">${Utils.escapeHtml(p.descricao || '—')}</td><td style="text-align:right;font-weight:700;color:${critical ? 'var(--color-danger)' : 'var(--text-primary)'}">${tracked ? `${qty} un` : 'Sob demanda'}</td><td>${critical ? '<span class="badge badge-danger">Crítico</span>' : '<span class="badge badge-success">OK</span>'}</td>${this._canEditProdutos ? `<td><button class="btn btn-secondary btn-sm" data-est-edit="${Utils.escapeHtml(p.id)}">Editar</button></td>` : ''}</tr>`;
        }).join('') : `<tr><td colspan="${this._canEditProdutos ? 6 : 5}" style="text-align:center;color:var(--text-muted);padding:32px">Nenhum produto encontrado.</td></tr>`}</tbody>
      </table></div>`;
  },

  _abrirModalEdicaoProduto(id) {
    if (!this._canEditProdutos) return;
    const item = this._getProdutos().find(p => p.id === id);
    if (!item) return;
    const categorias = [...new Set([...(typeof CATEGORIAS_PRODUTO !== 'undefined' ? CATEGORIAS_PRODUTO : []), item.categoria])].filter(Boolean);
    UI.openModal({
      title: 'Editar produto',
      size: 'wide',
      body: `<form id="form-estoque-produto" autocomplete="off">
        <div class="form-group"><label class="form-label">Nome</label><input class="form-input" name="nome" required maxlength="160" value="${Utils.escapeHtml(item.nome || '')}"></div>
        <div class="form-group"><label class="form-label">Categoria</label><select class="form-input" name="categoria" required>${categorias.map(c => `<option value="${Utils.escapeHtml(c)}" ${c === item.categoria ? 'selected' : ''}>${Utils.escapeHtml(c)}</option>`).join('')}</select></div>
        <div class="form-group"><label class="form-label">Descrição</label><textarea class="form-input" name="descricao" rows="4" maxlength="1000">${Utils.escapeHtml(item.descricao || '')}</textarea></div>
      </form>`,
      confirmLabel: 'Salvar',
      onConfirm: async data => {
        const updated = {
          id: item.id, codigo: item.codigo || item.sku || '', nome: String(data.nome || '').trim(),
          categoria: String(data.categoria || '').trim(), descricao: String(data.descricao || '').trim(),
          precoVenda: Number(item.precoVenda) || 0, precoIfood: item.precoIfood ?? null,
          ativoIfood: Boolean(item.ativoIfood), custoCompra: item.custoCompra ?? null,
          ativo: item.ativo !== false, tempoPreparo: Number(item.tempoPreparo) || 0,
          ...(item.peso == null ? {} : { peso: Number(item.peso) }), estoqueAtual: item.estoqueAtual ?? null,
          estoqueMinimo: item.estoqueMinimo ?? null, foto: item.foto || '',
          optionGroups: Array.isArray(item.optionGroups) ? item.optionGroups.map(group => ({
            key: group.key, label: group.label, type: group.type || 'radio', required: Boolean(group.required),
            options: (group.options || []).map(option => ({
              value: option.value, label: option.label, priceMode: option.priceMode || 'base',
              stockMode: option.stockMode || 'none', priceProductId: option.priceProductId || null,
              fulfillmentType: option.fulfillmentType || null,
            })),
          })) : [],
        };
        if (!updated.nome || !updated.categoria) { UI.toast('Nome e categoria são obrigatórios.', 'warning'); return; }
        if (this._serverMode) {
          const saved = await API.saveServerProduct(updated);
          this._produtos = this._produtos.map(p => p.id === saved.id ? saved : p);
        } else {
          this._produtos = this._produtos.map(p => p.id === updated.id ? updated : p);
          Stores.produtos.set(this._produtos);
        }
        UI.closeModal();
        this._render();
        this._bindEvents();
        UI.toast('Produto atualizado.', 'success');
      },
    });
  },

  _renderIngredientes(ings) {
    let data = ings.filter(i => i.ativo);
    if (this._busca) {
      const b = this._normalizarBusca(this._busca);
      data = data.filter(i => this._normalizarBusca(`${i.nome} ${i.categoria}`).includes(b));
    }
    if (this._filtroStatus === 'critico') data = data.filter(i => this._precisaComprar(i));
    if (this._filtroStatus === 'ok')      data = data.filter(i => !this._precisaComprar(i));

    return `
      <div class="module-toolbar">
        <input type="text" class="form-input toolbar-search" id="est-busca" placeholder="Buscar ingrediente…" value="${Utils.escapeHtml(this._busca)}">
        <select class="form-input toolbar-filter" id="est-status">
          <option value="todos" ${this._filtroStatus === 'todos' ? 'selected' : ''}>Todos</option>
          <option value="critico" ${this._filtroStatus === 'critico' ? 'selected' : ''}>Comprar agora</option>
          <option value="ok" ${this._filtroStatus === 'ok' ? 'selected' : ''}>OK</option>
        </select>
        <button class="btn btn-secondary" id="btn-lista-compras">Baixar lista de compras (.txt)</button>
        ${this._canWrite ? '<button class="btn btn-primary" id="btn-movimentacao">+ Movimentação</button>' : ''}
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Ingrediente</th>
              <th>Categoria</th>
              <th style="text-align:right">Estoque Atual</th>
              <th style="text-align:right">Ponto de Compra</th>
              <th style="text-align:right">Custo Unit.</th>
              <th style="text-align:right">Valor</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${data.length ? data.map(i => this._rowIng(i)).join('') :
              '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:32px">Nenhum ingrediente encontrado.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  },

  _rowIng(i) {
    const pontoPedido = this._pontoPedido(i);
    const critico = this._precisaComprar(i);
    const pct     = pontoPedido > 0 ? Math.min(100, (i.estoqueAtual / (pontoPedido * 2)) * 100) : 100;
    const barColor = critico ? 'var(--color-danger)' : 'var(--color-success)';
    return `
      <tr class="${critico ? 'row--alert' : ''}">
        <td style="font-weight:600">${Utils.escapeHtml(i.nome)}</td>
        <td style="color:var(--text-muted);font-size:var(--text-sm)">${Utils.escapeHtml(i.categoria)}</td>
        <td style="text-align:right;font-weight:700;color:${critico ? 'var(--color-danger)' : 'var(--text-primary)'}">
          ${i.estoqueAtual} ${i.unidade}
          <div style="margin-top:4px;height:3px;background:var(--bg-raised);border-radius:2px;overflow:hidden">
            <div style="width:${pct}%;height:100%;background:${barColor};border-radius:2px"></div>
          </div>
        </td>
        <td style="text-align:right;color:var(--text-muted)">
          ${Number(pontoPedido.toFixed(3))} ${i.unidade}
          <div style="font-size:var(--text-xs)">mínimo ${i.estoqueMinimo} · prazo ${i.prazoReposicaoDias || 0}d</div>
        </td>
        <td style="text-align:right;color:var(--text-muted);font-size:var(--text-sm)">${Utils.currency(i.custoUnitario)}/${i.unidade}</td>
        <td style="text-align:right;font-size:var(--text-sm)">${Utils.currency(i.estoqueAtual * i.custoUnitario)}</td>
        <td>
          ${critico
            ? '<span class="badge badge-danger">Crítico</span>'
            : '<span class="badge badge-success">OK</span>'}
        </td>
      </tr>
    `;
  },

  _renderMovimentacoes() {
    const movs = [...this._getMovimentacoes()].sort((a, b) => (b.data || '').localeCompare(a.data || ''));
    const tipoColor = { entrada: 'var(--color-success)', saída: 'var(--color-danger)', ajuste: 'var(--color-warning)', perda: 'var(--color-danger)' };

    return `
      <div class="module-toolbar">
        <span style="flex:1"></span>
        ${this._canWrite ? '<button class="btn btn-primary" id="btn-movimentacao">+ Movimentação</button>' : ''}
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Data</th>
              <th>Tipo</th>
              <th>Ingrediente</th>
              <th style="text-align:right">Quantidade</th>
              <th>Motivo</th>
              <th>Referência</th>
              <th>Usuário</th>
            </tr>
          </thead>
          <tbody>
            ${movs.length ? movs.map(m => `
              <tr>
                <td style="white-space:nowrap;color:var(--text-muted);font-size:var(--text-sm)">${Utils.formatShortDate(m.data)}</td>
                <td><span style="font-weight:600;text-transform:capitalize;color:${tipoColor[m.tipo] || 'var(--text-primary)'}">${m.tipo}</span></td>
                <td style="font-weight:600">${Utils.escapeHtml(m.ingredienteNome)}</td>
                <td style="text-align:right">${m.tipo === 'saída' || m.tipo === 'perda' ? '−' : '+'}${m.quantidade} ${m.unidade}</td>
                <td style="color:var(--text-muted);font-size:var(--text-sm)">${Utils.escapeHtml(m.motivo)}</td>
                <td style="color:var(--text-muted);font-size:var(--text-sm)">${Utils.escapeHtml(m.referencia || '—')}</td>
                <td style="color:var(--text-muted);font-size:var(--text-sm)">${Utils.escapeHtml(m.usuario)}</td>
              </tr>
            `).join('') :
              '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:32px">Nenhuma movimentação registrada.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  },

  _renderAlertas(ings) {
    const criticos = ings.filter(i => i.ativo && this._precisaComprar(i));
    if (!criticos.length) {
      return `<div class="empty-state" style="padding:48px 0"><p style="color:var(--color-success);font-weight:600">✓ Todos os ingredientes estão dentro do estoque mínimo.</p></div>`;
    }
    return `
      <div style="display:flex;flex-direction:column;gap:var(--sp-3)">
        ${criticos.map(i => {
          const pontoPedido = this._pontoPedido(i);
          const deficit = Math.max(0, pontoPedido - i.estoqueAtual);
          return `
            <div style="background:var(--bg-surface);border:1px solid rgba(239,68,68,0.30);border-left:3px solid var(--color-danger);border-radius:var(--radius-lg);padding:var(--sp-4) var(--sp-5);display:flex;align-items:center;gap:var(--sp-4)">
              <span style="font-size:20px">⚠</span>
              <div style="flex:1">
                <div style="font-weight:700">${Utils.escapeHtml(i.nome)}</div>
                <div style="font-size:var(--text-sm);color:var(--text-muted)">${i.categoria} · Atual: <strong style="color:var(--color-danger)">${i.estoqueAtual} ${i.unidade}</strong> · Ponto de compra: ${Number(pontoPedido.toFixed(3))} ${i.unidade} · Necessidade: ${Number(deficit.toFixed(3))} ${i.unidade}</div>
              </div>
              <button class="btn btn-primary" data-est-repor="${i.id}" style="font-size:var(--text-sm)">Repor Estoque</button>
            </div>
          `;
        }).join('')}
      </div>
      <p style="margin-top:var(--sp-4);color:var(--text-muted);font-size:var(--text-sm)">
        💡 Vá em <strong>Compras</strong> para gerar um pedido de compra automático para estes ingredientes.
      </p>
    `;
  },

  _bindEvents() {
    const el = document.getElementById('estoque-content');
    if (!el || this._boundElement === el) return;
    this._boundElement = el;

    el.addEventListener('click', e => {
      const tab = e.target.closest('[data-est-tab]');
      if (tab) { this._tab = tab.dataset.estTab; this._render(); this._bindEvents(); return; }

      if (e.target.closest('#btn-movimentacao')) { if (this._canWrite) this._abrirModalMovimentacao(); return; }

      if (e.target.closest('#btn-lista-compras')) { this._baixarListaCompras(); return; }

      const editar = e.target.closest('[data-est-edit]');
      if (editar) { this._abrirModalEdicaoProduto(editar.dataset.estEdit); return; }

      const repor = e.target.closest('[data-est-repor]');
      if (repor) {
        this._abrirModalMovimentacao(repor.dataset.estRepor);
        return;
      }
    });

    el.addEventListener('input', e => {
      if (e.target.id !== 'est-busca') return;
      this._busca = e.target.value;
      this._atualizarResultadosBusca();
    });

    el.addEventListener('change', e => {
      if (e.target.id !== 'est-status') return;
      this._filtroStatus = e.target.value;
      this._atualizarResultadosBusca();
    });
  },

  _atualizarResultadosBusca() {
    const atual = document.querySelector('#est-tab-body .table-wrap');
    if (!atual || !['produtos', 'ingredientes'].includes(this._tab)) return;
    const proximo = document.createElement('div');
    proximo.innerHTML = this._renderTab(this._getIngredientes());
    const tabela = proximo.querySelector('.table-wrap');
    if (tabela) atual.replaceWith(tabela);
  },

  _baixarListaCompras() {
    const itens = this._getIngredientes()
      .filter(i => i.ativo && this._precisaComprar(i))
      .map(i => {
        const deficit = Math.max(0, this._pontoPedido(i) - i.estoqueAtual);
        const pacote = Number(i.quantidadePacote) || 1;
        return { ...i, quantidadeComprar: Math.max(pacote, Math.ceil(deficit / pacote) * pacote) };
      });

    if (!itens.length) {
      UI.toast('Não há itens abaixo do estoque mínimo.', 'info');
      return;
    }

    const linhas = [
      'LISTA DE COMPRAS - PETISBAR TEODORO',
      `Data: ${new Date().toLocaleDateString('pt-BR')}`,
      '',
      ...SECOES_LISTA_COMPRAS.flatMap(secao => {
        const itensSecao = itens.filter(i => secaoListaCompras(i.categoria) === secao);
        return [secao.toUpperCase(), ...(!itensSecao.length ? ['(nenhum item)'] : itensSecao.map(i => {
          const pacote = Number(i.quantidadePacote) || 1;
          const pacotes = Math.ceil(i.quantidadeComprar / pacote);
          const detalhePacote = pacote > 1 ? ` (${pacotes} pacote${pacotes > 1 ? 's' : ''} de ${pacote})` : '';
          return `☐ ${i.nome}: ${Number(i.quantidadeComprar.toFixed(3))} ${i.unidade}${detalhePacote}`;
        })), ''];
      }),
      `Total de itens: ${itens.length}`,
    ];
    const blob = new Blob([`\uFEFF${linhas.join('\r\n')}`], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `lista-compras-petisbar-${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    UI.toast('Lista baixada. O arquivo está pronto para enviar pelo WhatsApp.', 'success');
  },

  _abrirModalMovimentacao(ingredienteId = '') {
    const ings = this._getIngredientes().filter(i => i.ativo);
    const ing  = ingredienteId ? ings.find(i => i.id === ingredienteId) : null;

    UI.openModal({
      title: 'Movimentação de Estoque',
      body: `
        <div class="form-group">
          <label class="form-label">Tipo</label>
          <select class="form-input" id="mov-tipo">
            <option value="entrada">Entrada</option>
            <option value="saída">Saída</option>
            <option value="ajuste">Ajuste</option>
            <option value="perda">Perda</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Ingrediente</label>
          <select class="form-input" id="mov-ing">
            ${ings.map(i => `<option value="${i.id}" ${i.id === ingredienteId ? 'selected' : ''}>${Utils.escapeHtml(i.nome)} (${i.estoqueAtual} ${i.unidade})</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Quantidade</label>
            <input type="number" class="form-input" id="mov-qty" min="0.001" step="0.001" placeholder="0" value="">
          </div>
          <div class="form-group">
            <label class="form-label">Unidade</label>
            <input type="text" class="form-input" id="mov-un" value="${ing ? ing.unidade : ''}" placeholder="kg, L, un…">
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Motivo</label>
          <input type="text" class="form-input" id="mov-motivo" placeholder="Ex: compra, uso, vencimento…">
        </div>
        <div class="form-group">
          <label class="form-label">Data</label>
          <input type="date" class="form-input" id="mov-data" value="${new Date().toISOString().slice(0,10)}">
        </div>
      `,
      confirmLabel: 'Registrar',
      onConfirm: () => this._registrarMovimentacao(),
    });

    if (ing) {
      const unEl = document.getElementById('mov-un');
      if (unEl) unEl.value = ing.unidade;
    }

    document.getElementById('mov-ing')?.addEventListener('change', e => {
      const sel = ings.find(i => i.id === e.target.value);
      if (sel) { const u = document.getElementById('mov-un'); if (u) u.value = sel.unidade; }
    });
  },

  async _registrarMovimentacao() {
    const tipo   = document.getElementById('mov-tipo')?.value;
    const ingId  = document.getElementById('mov-ing')?.value;
    const qty    = parseFloat(document.getElementById('mov-qty')?.value || 0);
    const un     = document.getElementById('mov-un')?.value?.trim();
    const motivo = document.getElementById('mov-motivo')?.value?.trim() || tipo;
    const data   = document.getElementById('mov-data')?.value;

    if (!ingId || !qty || qty <= 0 || !data) { UI.toast('Preencha todos os campos.', 'error'); return; }

    if (this._serverMode) {
      if (this._movementPending) return;
      this._movementPending = true;
      try {
        const input = { tipo, ingredienteId: ingId, quantidade: qty, unidade: un, motivo, data };
        const bytes = new TextEncoder().encode(JSON.stringify([API.currentUser?.id, input]));
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        const fingerprint = 'petisbar-stock-' + Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
        const requestKey = this._movementRequestKey(fingerprint);
        let movement;
        try {
          movement = await API.createServerStockMovement({ ...input, requestKey });
        } catch (error) {
          const messages = {
            ingredient_not_found: 'Ingrediente não encontrado.',
            insufficient_stock: 'Saldo disponível insuficiente. As quantidades reservadas para pedidos não podem ser retiradas.',
            incompatible_units: 'Unidade incompatível com o ingrediente.',
            validation_error: 'Confira os campos da movimentação.',
          };
          if (Object.hasOwn(messages, error.code)) {
            this._forgetMovementRequest(fingerprint);
            UI.toast(messages[error.code], 'danger');
          } else if (error.code === 'stock_request_conflict') {
            UI.toast('Confira o histórico antes de registrar de novo: esta tentativa já foi usada.', 'warning');
          } else {
            UI.toast('Não deu para confirmar se a movimentação foi salva. Tente novamente sem alterar os campos para não duplicar.', 'warning');
          }
          return;
        }
        this._forgetMovementRequest(fingerprint);

        UI.closeModal();
        UI.toast(`Movimentação registrada: ${tipo} de ${qty} ${un || movement.unidade}.`, 'success');
        this._movimentacoes = [movement, ...this._movimentacoes.filter(item => item.id !== movement.id)];

        const [ingredientes, movimentacoes] = await Promise.allSettled([
          API.getServerIngredients(),
          API.getServerStockMovements(),
        ]);
        if (ingredientes.status === 'fulfilled') this._ingredientes = ingredientes.value;
        if (movimentacoes.status === 'fulfilled' && movimentacoes.value.some(item => item.id === movement.id)) {
          this._movimentacoes = movimentacoes.value;
        }
        if (ingredientes.status === 'rejected' || movimentacoes.status === 'rejected') {
          UI.toast('A movimentação foi salva, mas a consulta falhou. Atualize a página para conferir o saldo e o histórico.', 'warning');
        }
        this._render();
        this._bindEvents();
      } finally {
        this._movementPending = false;
      }
      return;
    }

    const ings   = Stores.ingredientes.get();
    const ing    = ings.find(i => i.id === ingId);
    if (!ing) return;

    // Adjust stock
    if (tipo === 'entrada' || tipo === 'ajuste') ing.estoqueAtual += qty;
    else ing.estoqueAtual = Math.max(0, ing.estoqueAtual - qty);
    Stores.ingredientes.set(ings);

    // Register movement
    const movs = Stores.movimentacoes.get();
    const maxId = movs.reduce((m, v) => Math.max(m, parseInt(v.id?.replace('mov-', '') || 0)), 0);
    movs.unshift({ id: `mov-${String(maxId + 1).padStart(3, '0')}`, tipo, ingredienteId: ingId, ingredienteNome: ing.nome, quantidade: qty, unidade: un || ing.unidade, motivo, referencia: '', data, usuario: 'admin' });
    Stores.movimentacoes.set(movs);

    if (typeof EventBus !== 'undefined') EventBus.emit('estoque.movimentado', { tipo, ingredienteId: ingId, quantidade: qty });
    UI.toast(`Movimentação registrada: ${tipo} de ${qty} ${un} de ${ing.nome}.`, 'success');
    this._render();
    this._bindEvents();
  },

  _verificarAlertasAutomaticos() {
    const ings = this._getIngredientes();
    const criticos = ings.filter(i => i.ativo && this._precisaComprar(i));
    if (criticos.length > 0 && typeof EventBus !== 'undefined') {
      EventBus.emit('estoque.alertas', { ingredientes: criticos.map(i => i.nome) });
    }
  },
};
