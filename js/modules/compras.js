/* ============================================================
   Petisbar Teodoro — ComprasModule
   Pedidos de compra: criação, aprovação, recebimento.
   Ao receber: atualiza estoque + custo + registra despesa.
   Gera automaticamente pedidos para ingredientes críticos.
   ============================================================ */

const ComprasModule = {
  _tab: 'compras',
  _filtroStatus: 'todos',
  _serverMode: false,
  _canWrite: true,
  _compras: [],
  _ingredientes: [],
  _produtos: [],
  _fornecedores: [],

  async init() {
    this._serverMode = API.isServerMode();
    this._canWrite = !this._serverMode || API.hasPermission('purchases.manage');
    if (this._serverMode) {
      const el = document.getElementById('compras-content');
      if (el) el.innerHTML = '<div class="empty-state"><p>Carregando compras…</p></div>';
      try {
        const [compras, ingredientes, produtos, fornecedores] = await Promise.all([
          API.getServerPurchases(),
          API.getServerIngredients(),
          API.getServerProducts(),
          API.getServerSuppliers(),
        ]);
        this._compras = compras;
        this._ingredientes = ingredientes;
        this._produtos = produtos;
        this._fornecedores = fornecedores;
      } catch {
        UI.toast('Falha ao carregar compras do servidor.', 'danger');
        this._compras = [];
        this._ingredientes = [];
        this._produtos = [];
        this._fornecedores = [];
      }
    } else {
      this._gerarSolicitacoesAutomaticas();
    }
    this._render();
    this._bindEvents();
  },

  _getCompras() { return this._serverMode ? this._compras : Stores.compras.get(); },
  _getIngredientes() { return this._serverMode ? this._ingredientes : Stores.ingredientes.get(); },
  _getProdutos() { return this._serverMode ? this._produtos : Stores.produtos.get(); },
  _getFornecedores() { return this._serverMode ? this._fornecedores : Stores.fornecedores.get(); },

  _render() {
    const el = document.getElementById('compras-content');
    if (!el) return;
    const compras = this._getCompras();
    const pendentes = compras.filter(c => ['Rascunho', 'Aprovado'].includes(c.status)).length;
    const totalMes  = compras.filter(c => c.status === 'Recebido' && (c.dataRecebimento || '').startsWith(Utils.currentMonth())).reduce((s, c) => s + (c.total || 0), 0);

    el.innerHTML = `
      <div class="kpi-row" style="margin-bottom:var(--sp-5)">
        <article class="kpi-card ${pendentes > 0 ? 'kpi-card--warn' : 'kpi-card--ok'}">
          <span class="kpi-card__label">Pendentes</span>
          <strong class="kpi-card__value">${pendentes}</strong>
          <small class="kpi-card__sub">aguardando ação</small>
        </article>
        <article class="kpi-card">
          <span class="kpi-card__label">Compras no Mês</span>
          <strong class="kpi-card__value">${compras.filter(c => c.status === 'Recebido' && (c.dataRecebimento || '').startsWith(Utils.currentMonth())).length}</strong>
          <small class="kpi-card__sub">pedidos recebidos</small>
        </article>
        <article class="kpi-card">
          <span class="kpi-card__label">Gasto no Mês</span>
          <strong class="kpi-card__value">${Utils.currency(totalMes)}</strong>
          <small class="kpi-card__sub">em compras</small>
        </article>
        <article class="kpi-card">
          <span class="kpi-card__label">Total Pedidos</span>
          <strong class="kpi-card__value">${compras.length}</strong>
          <small class="kpi-card__sub">registrados</small>
        </article>
      </div>

      <div class="module-tabs">
        <button class="tab-btn ${this._tab === 'compras' ? 'active' : ''}" data-cmp-tab="compras">
          Pedidos de Compra ${pendentes > 0 ? `<span class="count-badge">${pendentes}</span>` : ''}
        </button>
        <button class="tab-btn ${this._tab === 'historico' ? 'active' : ''}" data-cmp-tab="historico">Histórico</button>
      </div>

      <div id="cmp-tab-body">
        ${this._renderTab(compras)}
      </div>
    `;
  },

  _renderTab(compras) {
    if (this._tab === 'historico') return this._renderHistorico(compras);
    return this._renderCompras(compras);
  },

  _renderCompras(compras) {
    let data = compras.filter(c => c.status !== 'Recebido' && c.status !== 'Cancelado');
    if (this._filtroStatus !== 'todos') data = data.filter(c => c.status === this._filtroStatus);
    const automaticDrafts = compras.filter(c => String(c.tipo).toLowerCase() === 'automatico' && c.status === 'Rascunho');

    return `
      <div class="module-toolbar">
        <select class="form-input toolbar-filter" id="cmp-status-filter">
          <option value="todos" ${this._filtroStatus === 'todos' ? 'selected' : ''}>Todos os status</option>
          ${STATUS_COMPRA.slice(0,-1).map(s => `<option value="${s}" ${this._filtroStatus === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
        <span style="flex:1"></span>
        ${this._canWrite ? '<button class="btn btn-ghost" id="btn-importar-cupom">📷 Importar Comprovante</button>' : ''}
        ${this._canWrite && automaticDrafts.length ? `<button class="btn btn-ghost" id="btn-cancelar-automaticos">Cancelar ${automaticDrafts.length} rascunho(s) automático(s)</button>` : ''}
        ${this._canWrite ? '<button class="btn btn-primary" id="btn-nova-compra">+ Nova Compra</button>' : ''}
      </div>
      <div style="display:flex;flex-direction:column;gap:var(--sp-3)">
        ${data.length ? data.map(c => this._cardCompra(c)).join('') :
          '<div class="empty-state"><p>Nenhum pedido pendente.</p></div>'}
      </div>
    `;
  },

  _renderHistorico(compras) {
    const data = [...compras].filter(c => c.status === 'Recebido' || c.status === 'Cancelado').sort((a, b) => (b.dataCompra || '').localeCompare(a.dataCompra || ''));
    return `
      <div class="table-wrap" style="margin-top:var(--sp-2)">
        <table class="data-table">
          <thead>
            <tr><th>#</th><th>Fornecedor</th><th>Data</th><th>Tipo</th><th>Itens</th><th style="text-align:right">Total</th><th>Status</th></tr>
          </thead>
          <tbody>
            ${data.length ? data.map(c => `
              <tr>
                <td style="color:var(--text-muted);font-size:var(--text-sm)">#${c.numeroPedidoCompra}</td>
                <td style="font-weight:600">${Utils.escapeHtml(c.fornecedorNome)}</td>
                <td style="color:var(--text-muted);font-size:var(--text-sm)">${Utils.formatShortDate(c.dataCompra)}</td>
                <td><span class="badge ${c.tipo === 'automatico' ? 'badge-gold' : 'badge-neutral'}">${c.tipo}</span></td>
                <td style="font-size:var(--text-sm)">${c.itens.length} item(ns)</td>
                <td style="text-align:right;font-weight:700">${Utils.currency(c.total)}</td>
                <td><span class="badge ${c.status === 'Recebido' ? 'badge-success' : 'badge-danger'}">${c.status}</span></td>
                <td><button class="btn btn-ghost" data-cmp-action="detalhes" data-cmp-id="${c.id}">Ver detalhes</button></td>
              </tr>
            `).join('') :
              '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:32px">Sem histórico ainda.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  },

  _cardCompra(c) {
    const statusColor = { Rascunho: 'badge-neutral', Aprovado: 'badge-gold', Pedido: 'badge-warning' };
    const importedReceipt = String(c.tipo).toLowerCase() === 'automatico'
      && Boolean(c.notaFiscal || String(c.observacoes || '').startsWith('Importado via'));
    const acoes = {
      Rascunho: `<button class="btn btn-ghost" data-cmp-action="editar" data-cmp-id="${c.id}">Editar itens e vínculos</button> <button class="btn ${importedReceipt ? 'btn-primary' : 'btn-ghost'}" data-cmp-action="aprovar" data-cmp-id="${c.id}">${importedReceipt ? 'Aprovar e lançar entrada' : 'Aprovar'}</button> <button class="btn btn-ghost" data-cmp-action="cancelar" data-cmp-id="${c.id}">Cancelar</button>`,
      Aprovado: `<button class="btn btn-ghost" data-cmp-action="editar" data-cmp-id="${c.id}">Editar compra</button> <button class="btn btn-primary" data-cmp-action="pedido" data-cmp-id="${c.id}">Marcar como Pedido</button> <button class="btn btn-ghost" data-cmp-action="cancelar" data-cmp-id="${c.id}">Cancelar</button>`,
      Pedido:   `<button class="btn btn-ghost" data-cmp-action="editar" data-cmp-id="${c.id}">Editar compra</button> <button class="btn btn-primary" data-cmp-action="receber" data-cmp-id="${c.id}">Confirmar Recebimento</button>`,
    };

    return `
      <div style="background:var(--bg-surface);border:1px solid var(--border-default);border-radius:var(--radius-lg);padding:var(--sp-4) var(--sp-5)">
        <div style="display:flex;align-items:center;gap:var(--sp-3);margin-bottom:var(--sp-3)">
          <span style="font-weight:700">#${c.numeroPedidoCompra} — ${Utils.escapeHtml(c.fornecedorNome)}</span>
          <span class="badge ${statusColor[c.status] || 'badge-neutral'}">${c.status}</span>
          ${c.tipo === 'automatico' ? '<span class="badge badge-gold">⚡ automático</span>' : ''}
          <span style="flex:1"></span>
          <span style="font-weight:700;font-size:var(--text-lg)">${Utils.currency(c.total)}</span>
        </div>
        <div style="margin-bottom:var(--sp-3)">
          ${c.itens.map(i => `
            <div style="display:flex;justify-content:space-between;font-size:var(--text-sm);padding:4px 0;border-bottom:1px solid var(--border-subtle)">
              <span>${Utils.escapeHtml(i.nome)}</span>
              <span style="color:var(--text-muted)">${i.quantidade} ${i.unidade} × ${Utils.currency(i.custoUnitario)} = <strong>${Utils.currency(i.subtotal)}</strong></span>
            </div>
          `).join('')}
        </div>
        ${c.observacoes ? `<p style="font-size:var(--text-sm);color:var(--text-muted);margin-bottom:var(--sp-3)">${Utils.escapeHtml(c.observacoes)}</p>` : ''}
        <div style="display:flex;gap:var(--sp-2)">
          ${acoes[c.status] || ''}
        </div>
      </div>
    `;
  },

  _bindEvents() {
    const el = document.getElementById('compras-content');
    if (!el) return;
    // The view is re-rendered frequently. Keep one delegated listener per
    // container; otherwise each refresh makes a click execute N times.
    if (this._boundComprasEvents === el) return;
    this._boundComprasEvents = el;

    el.addEventListener('click', e => {
      const tab = e.target.closest('[data-cmp-tab]');
      if (tab) { this._tab = tab.dataset.cmpTab; this._render(); this._bindEvents(); return; }

      if (e.target.closest('#btn-nova-compra'))      { if (this._canWrite) this._abrirModalNovaCompra(); return; }
      if (e.target.closest('#btn-importar-cupom'))  { if (this._canWrite) this._importarCupom(); return; }
      if (e.target.closest('#btn-cancelar-automaticos')) { if (this._canWrite) this._cancelarRascunhosAutomaticos(); return; }
      if (e.target.closest('#btn-gerar-automatico')) { this._gerarSolicitacoesAutomaticas(true); return; }

      const action = e.target.closest('[data-cmp-action]');
      if (action) { this._executarAcao(action.dataset.cmpId, action.dataset.cmpAction); return; }
    });

    el.addEventListener('change', e => {
      if (e.target.id === 'cmp-status-filter') { this._filtroStatus = e.target.value; this._render(); this._bindEvents(); }
    });
  },

  async _cancelarRascunhosAutomaticos() {
    const drafts=this._compras.filter(c=>String(c.tipo).toLowerCase()==='automatico'&&c.status==='Rascunho');
    if(!drafts.length)return;
    if(!confirm(`Cancelar os ${drafts.length} rascunhos automáticos?`))return;
    const button=document.getElementById('btn-cancelar-automaticos');if(button)button.disabled=true;
    try {
      if(this._serverMode){
        const updated=await Promise.all(drafts.map(c=>API.updateServerPurchaseStatus(c.id,'Cancelado')));
        const byId=new Map(updated.map(c=>[c.id,c]));
        this._compras=this._compras.map(c=>byId.get(c.id)||c);
      } else {
        const ids=new Set(drafts.map(c=>c.id));
        this._compras=this._compras.map(c=>ids.has(c.id)?{...c,status:'Cancelado'}:c);
        Stores.compras.set(this._compras);
      }
      this._render();this._bindEvents();UI.toast(`${drafts.length} rascunho(s) automático(s) cancelado(s).`,'success');
    }catch(error){UI.toast('Não foi possível cancelar todos os rascunhos automáticos.','danger');}
    finally{if(button)button.disabled=false;}
  },

  async _executarAcao(id, action) {
    const compraAtual = this._compras.find(c => c.id === id);
    if (action === 'detalhes') {
      if (compraAtual) this._abrirModalDetalhesCompra(compraAtual);
      return;
    }
    if (action === 'editar') {
      if (compraAtual) this._abrirModalEditarCompra(compraAtual);
      return;
    }
    if (this._serverMode) {
      const compra = compraAtual;
      if (!compra) return;
      const importedReceipt = String(compra.tipo).toLowerCase() === 'automatico'
        && Boolean(compra.notaFiscal || String(compra.observacoes || '').startsWith('Importado via'));
      const nextStatus = action === 'aprovar' ? (importedReceipt ? 'Recebido' : 'Aprovado')
        : action === 'pedido' ? 'Pedido'
          : action === 'cancelar' ? 'Cancelado'
            : action === 'receber' ? 'Recebido'
              : compra.status;
      if (action === 'cancelar' && String(compra.tipo).toLowerCase() !== 'automatico' && !confirm('Cancelar este pedido?')) return;
      let updated;
      try {
        updated = await API.updateServerPurchaseStatus(id, nextStatus);
      } catch (error) {
        const message = error.code === 'received_purchase_locked'
          ? 'Compra recebida não pode voltar status.'
          : error.code === 'incompatible_units'
            ? (error.message || 'Há um item com unidade incompatível; revise o peso/volume do item.')
            : 'Não foi possível atualizar a compra.';
        UI.toast(message, 'danger');
        return;
      }
      const idx = this._compras.findIndex(c => c.id === id);
      if (idx >= 0) this._compras[idx] = updated;
      UI.toast(nextStatus === 'Recebido'
        ? (importedReceipt ? 'NF aprovada. Compra recebida.' : 'Compra recebida.')
        : `Compra marcada como ${nextStatus}.`, 'success');
      this._render();
      this._bindEvents();
      if (nextStatus === 'Recebido') {
        try {
          this._ingredientes = await API.getServerIngredients();
          this._render();
          this._bindEvents();
        } catch {
          UI.toast('A compra foi recebida, mas a lista de insumos não sincronizou. Atualize a página para conferir.', 'warning');
        }
      }
      return;
    }

    const compras = Stores.compras.get();
    const compra  = compras.find(c => c.id === id);
    if (!compra) return;

    if (action === 'aprovar') {
      const importedReceipt = String(compra.tipo).toLowerCase() === 'automatico'
        && Boolean(compra.notaFiscal || String(compra.observacoes || '').startsWith('Importado via'));
      if (importedReceipt) { this._confirmarRecebimento(compra); return; }
      compra.status = 'Aprovado';
    }
    if (action === 'pedido')   compra.status = 'Pedido';
    if (action === 'cancelar') { if (String(compra.tipo).toLowerCase() !== 'automatico' && !confirm('Cancelar este pedido?')) return; compra.status = 'Cancelado'; }
    if (action === 'receber')  { this._confirmarRecebimento(compra); return; }

    Stores.compras.set(compras);
    this._render();
    this._bindEvents();
  },

  _abrirModalDetalhesCompra(compra) {
    const ingredientes = new Map(this._getIngredientes().map(i => [i.id, i]));
    const produtos = new Map(this._getProdutos().map(p => [p.id, p]));
    const itens = (compra.itens || []).map(item => {
      const vinculo = item.ingredienteId ? ingredientes.get(item.ingredienteId) : item.produtoId ? produtos.get(item.produtoId) : null;
      const vinculoTexto = vinculo ? `${item.ingredienteId ? 'Ingrediente' : 'Produto'}: ${vinculo.nome}` : 'Não vinculado';
      return `<tr><td>${Utils.escapeHtml(item.nome || 'Item sem descrição')}</td><td>${item.quantidade} ${Utils.escapeHtml(item.unidade || 'un')}</td><td>${Utils.currency(item.custoUnitario)}</td><td>${Utils.currency(item.subtotal)}</td><td style="color:var(--text-muted);font-size:var(--text-xs)">${Utils.escapeHtml(vinculoTexto)}</td></tr>`;
    }).join('');
    UI.openModal({
      title: `Detalhes da compra #${compra.numeroPedidoCompra}`,
      size: 'wide',
      body: `
        <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:16px">
          <div><span class="form-label">Status</span><strong>${Utils.escapeHtml(compra.status)}</strong></div>
          <div><span class="form-label">Fornecedor</span><strong>${Utils.escapeHtml(compra.fornecedorNome || 'Não informado')}</strong></div>
          <div><span class="form-label">Data da compra</span><strong>${Utils.escapeHtml(Utils.formatShortDate(compra.dataCompra))}</strong></div>
          <div><span class="form-label">Nota fiscal</span><strong>${Utils.escapeHtml(compra.notaFiscal || 'Não informada')}</strong></div>
        </div>
        <div class="table-wrap"><table class="data-table"><thead><tr><th>Descrição da nota</th><th>Quantidade</th><th>Custo unitário</th><th>Subtotal</th><th>Vínculo no ERP</th></tr></thead><tbody>${itens || '<tr><td colspan="5">Nenhum item registrado.</td></tr>'}</tbody></table></div>
        <div style="text-align:right;font-size:var(--text-lg);font-weight:700;margin-top:14px">Total: ${Utils.currency(compra.total)}</div>
        ${compra.observacoes ? `<p style="font-size:var(--text-sm);color:var(--text-muted);margin-top:12px">${Utils.escapeHtml(compra.observacoes)}</p>` : ''}
      `,
      confirmLabel: 'Fechar',
      onConfirm: () => UI.closeModal(),
    });
  },

  _confirmarRecebimento(compra) {
    compra.status = 'Recebido';
    compra.dataRecebimento = new Date().toISOString().slice(0, 10);

    const ings    = this._getIngredientes();
    const movs    = Stores.movimentacoes.get();
    const alertas = []; // itens com alta ≥ 20%

    for (const item of compra.itens) {
      const ing = ings.find(i => i.id === item.ingredienteId);

      if (ing) {
        const custoAntigo = ing.custoUnitario;
        const custoNovo   = item.custoUnitario;
        const variacao    = custoAntigo > 0 ? (custoNovo - custoAntigo) / custoAntigo : 0;

        if (custoNovo < custoAntigo) {
          // Preço caiu: NÃO atualiza custo, registra streak de compras baratas
          ing._streakBarata = (ing._streakBarata || 0) + 1;
        } else {
          // Preço igual ou subiu: atualiza custo, reseta streak
          ing._streakBarata = 0;
          ing.custoUnitario = custoNovo;

          if (variacao >= 0.20) {
            // Alta significativa: salva alerta persistente no ingrediente
            ing._alertaCusto = {
              custoAnterior: custoAntigo,
              custoNovo,
              variacao,
              data: compra.dataRecebimento,
            };
            alertas.push({ ing: { ...ing, custoUnitario: custoAntigo }, custoAntigo, custoNovo, variacao, unidade: ing.unidade });
          } else if (ing._alertaCusto && custoNovo <= ing._alertaCusto.custoAnterior * 1.15) {
            // Preço voltou a nível aceitável: remove alerta
            delete ing._alertaCusto;
          }
        }

        ing.estoqueAtual += item.quantidade;
      }

      const maxMovId = movs.reduce((m, v) => Math.max(m, parseInt(v.id?.replace('mov-', '') || 0)), 0);
      movs.unshift({ id: `mov-${String(maxMovId + 1).padStart(3, '0')}`, tipo: 'entrada', ingredienteId: item.ingredienteId, ingredienteNome: item.nome, quantidade: item.quantidade, unidade: item.unidade, motivo: 'compra', referencia: compra.id, data: compra.dataRecebimento, usuario: 'admin' });
    }

    Stores.ingredientes.set(ings);
    Stores.movimentacoes.set(movs);
    this._recalcularCMV(ings);

    // Registra despesa no financeiro
    const state = Storage.getState();
    const maxId = state.finance.reduce((m, f) => Math.max(m, Number(f.id) || 0), 0);
    state.finance.unshift({ id: maxId + 1, date: compra.dataRecebimento, description: `Compra #${compra.numeroPedidoCompra} · ${compra.fornecedorNome}`, category: 'Fornecedores', type: 'Saída', value: -compra.total });
    Storage.setState(state);

    const compras = Stores.compras.get();
    const idx = compras.findIndex(c => c.id === compra.id);
    if (idx >= 0) compras[idx] = compra;
    Stores.compras.set(compras);

    if (typeof EventBus !== 'undefined') EventBus.emit('compra.recebida', { compraId: compra.id, fornecedor: compra.fornecedorNome, total: compra.total });

    if (alertas.length) {
      this._mostrarAlertaCusto(alertas, compra.numeroPedidoCompra);
    } else {
      UI.toast(`Compra #${compra.numeroPedidoCompra} recebida! Estoque e financeiro atualizados.`, 'success');
    }

    this._render();
    this._bindEvents();
  },

  _mostrarAlertaCusto(alertas, numPedido) {
    const fichas   = Stores.fichas.get();
    const produtos = Stores.produtos.get();
    const ings     = Stores.ingredientes.get();

    const secoes = alertas.map(a => {
      // Produtos afetados via fichas técnicas
      const fichasAfetadas = fichas.filter(f => f.itens.some(i => i.ingredienteId === a.ing.id));
      const produtosAfetados = fichasAfetadas.map(f => {
        const produto = produtos.find(p => p.id === f.produtoId);
        if (!produto) return null;
        let custoAntes = 0, custoDepois = 0;
        for (const fi of f.itens) {
          const ing = ings.find(i => i.id === fi.ingredienteId);
          if (!ing) continue;
          const fator = (typeof convertUnits === 'function' ? convertUnits(fi.unidade, ing.unidade) : null) ?? 1;
          const custoBase = fi.ingredienteId === a.ing.id ? a.custoAntigo : ing.custoUnitario;
          const custoAtual = fi.ingredienteId === a.ing.id ? a.custoNovo  : ing.custoUnitario;
          custoAntes  += fi.quantidade * fator * custoBase;
          custoDepois += fi.quantidade * fator * custoAtual;
        }
        const pv = produto.precoVenda || 0;
        return {
          nome:        produto.nome,
          precoVenda:  pv,
          custoAntes,
          custoDepois,
          margemAntes:  pv > 0 ? (1 - custoAntes  / pv) * 100 : 0,
          margemDepois: pv > 0 ? (1 - custoDepois / pv) * 100 : 0,
        };
      }).filter(Boolean);

      const tabelaProdutos = produtosAfetados.length ? `
        <div style="overflow-x:auto;margin-top:var(--sp-3)">
          <table class="data-table" style="font-size:var(--text-sm)">
            <thead>
              <tr><th>Produto</th><th style="text-align:right">Preço Venda</th><th style="text-align:right">Custo Antes</th><th style="text-align:right">Custo Agora</th><th style="text-align:right">Margem Antes</th><th style="text-align:right">Margem Agora</th></tr>
            </thead>
            <tbody>
              ${produtosAfetados.map(p => `
                <tr>
                  <td style="font-weight:600">${Utils.escapeHtml(p.nome)}</td>
                  <td style="text-align:right">${Utils.currency(p.precoVenda)}</td>
                  <td style="text-align:right;color:var(--text-muted)">${Utils.currency(p.custoAntes)}</td>
                  <td style="text-align:right;font-weight:700;color:var(--color-danger)">${Utils.currency(p.custoDepois)}</td>
                  <td style="text-align:right">${p.margemAntes.toFixed(1)}%</td>
                  <td style="text-align:right;font-weight:700;color:${p.margemDepois < 40 ? 'var(--color-danger)' : 'var(--color-success)'}">${p.margemDepois.toFixed(1)}%</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : `<p style="font-size:var(--text-sm);color:var(--text-muted);margin-top:var(--sp-2)">Nenhuma ficha técnica usa este insumo.</p>`;

      return `
        <div style="background:var(--bg-surface);border:1px solid var(--color-danger);border-radius:var(--radius-lg);padding:var(--sp-4) var(--sp-5);margin-bottom:var(--sp-4)">
          <div style="display:flex;align-items:center;gap:var(--sp-3);margin-bottom:var(--sp-2)">
            <span style="font-size:20px">🚨</span>
            <span style="font-weight:700;font-size:var(--text-lg)">${Utils.escapeHtml(a.ing.nome)}</span>
            <span class="badge badge-danger">+${Math.round(a.variacao * 100)}%</span>
            <span style="color:var(--text-muted);font-size:var(--text-sm)">${Utils.currency(a.custoAntigo)}/${a.unidade} → <strong>${Utils.currency(a.custoNovo)}/${a.unidade}</strong></span>
          </div>
          ${tabelaProdutos}
        </div>
      `;
    });

    UI.openModal({
      title: '🚨 Alerta de Custo — Alta Significativa',
      size: 'wide',
      body: `
        <p style="color:var(--text-muted);font-size:var(--text-sm);margin-bottom:var(--sp-4)">
          A compra <strong>#${numPedido}</strong> registrou insumos com aumento ≥ 20%. Confira o impacto nas margens e avalie se precisa reajustar preços.
        </p>
        ${secoes.join('')}
        <p style="font-size:var(--text-xs);color:var(--text-muted);margin-top:var(--sp-2)">
          Este alerta também aparece no Dashboard enquanto o custo estiver elevado.
        </p>
      `,
      confirmLabel: 'Entendido',
      onConfirm: () => {},
    });
  },

  _recalcularCMV(ings) {
    // Quando o custo de um ingrediente muda, recalcula o custo de produção de produtos vinculados
    if (typeof Stores === 'undefined') return;
    // Fichas técnicas: custo é calculado em tempo real no FichasModule via calcIngredienteCost
    // Aqui apenas emitimos o evento para quem quiser reagir
    if (typeof EventBus !== 'undefined') EventBus.emit('estoque.custoAtualizado', { ingredientes: ings.length });
  },

  async _gerarSolicitacoesAutomaticas(mostrarFeedback = false) {
    const ings    = this._getIngredientes();
    const criticos = ings.filter(i => i.ativo && i.estoqueAtual <= i.estoqueMinimo);
    if (!criticos.length) {
      if (mostrarFeedback) UI.toast('Nenhum ingrediente abaixo do mínimo.', 'success');
      return;
    }

    const compras = this._getCompras();
    const pendentes = compras.filter(c => c.status !== 'Recebido' && c.status !== 'Cancelado');
    let gerados = 0;
    const novas = [];

    for (const ing of criticos) {
      const jaExiste = pendentes.some(p => p.itens.some(i => i.ingredienteId === ing.id));
      if (jaExiste) continue;

      const fornecedores = this._getFornecedores();
      const forn = fornecedores.find(f => f.nome === ing.fornecedor) || fornecedores[0];
      const maxNum = compras.reduce((m, c) => Math.max(m, c.numeroPedidoCompra || 0), 0);
      const qtdSugerida = Math.max(ing.estoqueMinimo * 2 - ing.estoqueAtual, ing.estoqueMinimo);

      const nova = {
        id: `cmp-auto-${Date.now()}-${ing.id}`,
        numeroPedidoCompra: maxNum + 1 + gerados,
        fornecedorId: forn?.id || '',
        fornecedorNome: forn?.nome || ing.fornecedor || 'A definir',
        status: 'Rascunho',
        tipo: 'automatico',
        itens: [{ ingredienteId: ing.id, nome: ing.nome, quantidade: qtdSugerida, unidade: ing.unidade, custoUnitario: ing.custoUnitario, subtotal: qtdSugerida * ing.custoUnitario }],
        total: qtdSugerida * ing.custoUnitario,
        observacoes: `Gerado automaticamente — estoque crítico (${ing.estoqueAtual} ${ing.unidade})`,
        dataCompra: new Date().toISOString().slice(0, 10),
        dataRecebimento: '',
        notaFiscal: '',
        formaPagamento: forn?.condicoesPagamento || 'À vista',
      };
      novas.unshift(nova);
      if (!this._serverMode) compras.unshift(nova);
      gerados++;
    }

    if (gerados > 0) {
      if (this._serverMode) {
        try {
          const saved = await Promise.all(novas.map(purchase => API.createServerPurchase(purchase)));
          this._compras.unshift(...saved);
          if (mostrarFeedback) UI.toast(`${saved.length} solicitação(ões) gerada(s) automaticamente.`, 'success');
        } catch {
          UI.toast('Não foi possível gerar as solicitações automáticas.', 'danger');
        }
      } else {
        Stores.compras.set(compras);
        if (mostrarFeedback) UI.toast(`${gerados} solicitação(ões) gerada(s) automaticamente.`, 'success');
      }
      this._render();
      this._bindEvents();
    } else if (mostrarFeedback) {
      UI.toast('Todas as solicitações já foram criadas.', 'success');
    }
  },

  _abrirModalNovaCompra() {
    const fornecedores = this._getFornecedores().filter(f => f.ativo);
    const ings = this._getIngredientes().filter(i => i.ativo);
    const produtos = this._getProdutos().filter(p => p.ativo);
    const opcoes = [
      ...ings.map(i => ({ ...i, tipo: 'ingrediente', chave: `i:${i.id}`, unidadeBase: i.unidade, custoBase: i.custoUnitario })),
      ...produtos.map(p => ({ ...p, tipo: 'produto', chave: `p:${p.id}`, unidadeBase: 'un', custoBase: p.custoCompra || 0 })),
    ];
    let itens  = [];

    const normalizarBusca = texto => String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim();
    const novoItem = () => ({ chave: '', nome: '', quantidade: 1, unidade: 'un', custoUnitario: 0 });

    const renderItens = () => {
      const cont = document.getElementById('cmp-itens');
      if (!cont) return;
      cont.innerHTML = itens.map((it, idx) => `
        <div style="display:grid;grid-template-columns:minmax(160px,1fr) 80px 60px 90px 28px;gap:6px;align-items:start;margin-bottom:12px">
          <div style="position:relative;min-width:0">
            <input class="form-input" data-cmp-it-item="${idx}" value="${Utils.escapeHtml(it.nome)}" placeholder="Digite para buscar um item" autocomplete="off" role="combobox" aria-label="Buscar ingrediente ou produto" aria-autocomplete="list" aria-expanded="false" aria-controls="cmp-resultados-${idx}">
            <div id="cmp-resultados-${idx}" role="listbox" hidden style="position:absolute;z-index:20;top:100%;left:0;right:0;max-height:220px;overflow:auto;background:var(--bg-card, #1d1d1d);border:1px solid #666;border-radius:6px;box-shadow:0 8px 20px #0008"></div>
          </div>
          <input type="number" class="form-input" data-cmp-it-qty="${idx}" min="0.001" step="0.001" value="${it.quantidade}" placeholder="Qtd" aria-label="Quantidade">
          <input type="text" class="form-input" data-cmp-it-un="${idx}" value="${Utils.escapeHtml(it.unidade)}" placeholder="un" aria-label="Unidade">
          <input type="number" class="form-input" data-cmp-it-custo="${idx}" min="0" step="0.01" value="${it.custoUnitario}" placeholder="R$/un" aria-label="Preço por unidade">
          <button class="btn-icon btn-icon--danger" data-cmp-it-del="${idx}" type="button" aria-label="Remover item"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
        </div>
      `).join('') + `<button class="btn btn-ghost" id="cmp-add-item" type="button" style="font-size:var(--text-sm)">+ Adicionar item</button>`;

      cont.querySelectorAll('[data-cmp-it-item]').forEach(input => {
        const idx = Number(input.dataset.cmpItItem);
        const resultados = document.getElementById(`cmp-resultados-${idx}`);
        let correspondencias = [];
        let ativo = -1;
        const fechar = () => { resultados.hidden = true; input.setAttribute('aria-expanded', 'false'); };
        const escolher = option => {
          itens[idx] = { ...itens[idx], chave: option.chave, ingredienteId: option.tipo === 'ingrediente' ? option.id : undefined, produtoId: option.tipo === 'produto' ? option.id : undefined, nome: option.nome, unidade: option.unidadeBase, custoUnitario: option.custoBase };
          renderItens();
        };
        const buscar = () => {
          const termo = normalizarBusca(input.value);
          correspondencias = opcoes.filter(o => normalizarBusca(o.nome).includes(termo)).slice(0, 20);
          ativo = -1;
          resultados.innerHTML = correspondencias.length ? correspondencias.map((o, n) => `<button type="button" role="option" data-cmp-resultado="${n}" style="display:block;width:100%;padding:10px 12px;text-align:left;background:transparent;color:inherit;border:0;cursor:pointer">${Utils.escapeHtml(o.nome)} <small style="opacity:.65">${o.tipo === 'produto' ? 'Produto' : 'Ingrediente'} · ${Utils.escapeHtml(o.unidadeBase)}</small></button>`).join('') : '<div style="padding:12px;opacity:.75">Nenhum item encontrado.</div>';
          resultados.hidden = false;
          input.setAttribute('aria-expanded', 'true');
          resultados.querySelectorAll('[data-cmp-resultado]').forEach(botao => {
            botao.addEventListener('mousedown', e => e.preventDefault());
            botao.addEventListener('click', () => escolher(correspondencias[Number(botao.dataset.cmpResultado)]));
          });
        };
        input.addEventListener('focus', buscar);
        input.addEventListener('input', () => {
          itens[idx] = { ...itens[idx], chave: '', ingredienteId: undefined, produtoId: undefined, nome: input.value };
          buscar();
        });
        input.addEventListener('blur', fechar);
        input.addEventListener('keydown', e => {
          if (e.key === 'Escape') { fechar(); return; }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (resultados.hidden) buscar();
            if (!correspondencias.length) return;
            ativo = e.key === 'ArrowDown' ? (ativo + 1) % correspondencias.length : (ativo <= 0 ? correspondencias.length - 1 : ativo - 1);
            resultados.querySelectorAll('[data-cmp-resultado]').forEach((botao, n) => { botao.style.background = n === ativo ? '#5a4a27' : 'transparent'; botao.setAttribute('aria-selected', n === ativo ? 'true' : 'false'); });
          } else if (e.key === 'Enter' && !resultados.hidden && correspondencias.length) {
            e.preventDefault();
            escolher(correspondencias[ativo < 0 ? 0 : ativo]);
          }
        });
      });
      cont.querySelectorAll('[data-cmp-it-qty]').forEach(el => el.addEventListener('input', e => { itens[parseInt(e.target.dataset.cmpItQty)].quantidade = parseFloat(e.target.value) || 0; }));
      cont.querySelectorAll('[data-cmp-it-un]').forEach(el => el.addEventListener('input', e => { itens[parseInt(e.target.dataset.cmpItUn)].unidade = e.target.value; }));
      cont.querySelectorAll('[data-cmp-it-custo]').forEach(el => el.addEventListener('input', e => { itens[parseInt(e.target.dataset.cmpItCusto)].custoUnitario = parseFloat(e.target.value) || 0; }));
      cont.querySelectorAll('[data-cmp-it-del]').forEach(btn => btn.addEventListener('click', e => { itens.splice(parseInt(e.target.closest('[data-cmp-it-del]').dataset.cmpItDel), 1); renderItens(); }));
      const addBtn = cont.querySelector('#cmp-add-item');
      if (addBtn) addBtn.addEventListener('click', () => { itens.push(novoItem()); renderItens(); });
    };

    UI.openModal({
      title: 'Nova Compra',
      size: 'wide',
      body: `
        <div class="form-row">
          <div class="form-group" style="flex:2">
            <label class="form-label" for="cmp-forn">Fornecedor</label>
            <input class="form-input" id="cmp-forn" list="cmp-forn-list" placeholder="Digite ou selecione um fornecedor" maxlength="200" autocomplete="off">
            <datalist id="cmp-forn-list">
              ${fornecedores.map(f => `<option value="${Utils.escapeHtml(f.nome)}"></option>`).join('')}
            </datalist>
            <small class="purchase-form__hint">Opcional. Você pode digitar o nome mesmo sem cadastro.</small>
          </div>
          <div class="form-group">
            <label class="form-label">Data</label>
            <input type="date" class="form-input" id="cmp-data" value="${new Date().toISOString().slice(0,10)}">
          </div>
          <div class="form-group">
            <label class="form-label">Pagamento</label>
            <input type="text" class="form-input" id="cmp-pgto" placeholder="À vista, 30 dias…">
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Itens da Compra</label>
          <div id="cmp-itens"></div>
        </div>
        <div class="form-group">
          <label class="form-label">Observações</label>
          <input type="text" class="form-input" id="cmp-obs" placeholder="Opcional">
        </div>
      `,
      confirmLabel: 'Criar Pedido',
      onConfirm: async () => {
        const fornecedorNome = document.getElementById('cmp-forn')?.value?.trim() || '';
        const forn = fornecedores.find(f => f.nome.trim().toLocaleLowerCase('pt-BR') === fornecedorNome.toLocaleLowerCase('pt-BR'));
        const fornId = forn?.id || null;
        const data     = document.getElementById('cmp-data')?.value;
        const pgto     = document.getElementById('cmp-pgto')?.value?.trim();
        const obs      = document.getElementById('cmp-obs')?.value?.trim();
        if (!itens.length) { UI.toast('Adicione pelo menos um item.', 'warning'); return; }
        if (itens.some(item => !item.chave)) { UI.toast('Pesquise e selecione um item em cada linha.', 'warning'); return; }
        if (itens.some(item => !Number.isFinite(item.quantidade) || item.quantidade <= 0 || !item.unidade.trim() || !Number.isFinite(item.custoUnitario) || item.custoUnitario < 0)) {
          UI.toast('Confira a quantidade, a unidade e o preço dos itens.', 'warning');
          return;
        }

        // Calculate subtotals and total
        const itensFinal = itens.map(it => {
          const option = opcoes.find(o => o.chave === it.chave) || opcoes.find(o => o.id === it.ingredienteId) || opcoes.find(o => o.id === it.produtoId);
          const sub = it.quantidade * it.custoUnitario;
          return { ...it, nome: option?.nome || it.nome || '?', subtotal: sub };
        });
        const total = itensFinal.reduce((s, i) => s + i.subtotal, 0);

        if (this._serverMode) {
          try {
            const saved = await API.createServerPurchase({
              fornecedorId: fornId,
              fornecedorNome: forn?.nome || fornecedorNome || 'Fornecedor não informado',
              status: 'Aprovado',
              tipo: 'manual',
              itens: itensFinal,
              observacoes: obs,
              dataCompra: data,
              notaFiscal: '',
              formaPagamento: pgto,
            });
            this._compras.unshift(saved);
            UI.closeModal();
            UI.toast('Pedido de compra criado!', 'success');
            this._render();
            this._bindEvents();
          } catch (error) {
            console.error('Falha ao criar compra:', error);
            const message = error.status === 400 ? 'Confira os dados da compra e tente novamente.'
              : error.status === 403 ? 'Sua conta não tem permissão para registrar compras.'
              : 'Não foi possível criar a compra. Verifique a conexão e tente novamente.';
            UI.toast(message, 'danger');
          }
          return;
        }

        const compras = Stores.compras.get();
        const maxNum  = compras.reduce((m, c) => Math.max(m, c.numeroPedidoCompra || 0), 0);
        compras.unshift({ id: `cmp-${Date.now()}`, numeroPedidoCompra: maxNum + 1, fornecedorId: fornId, fornecedorNome: forn?.nome || fornecedorNome || 'Fornecedor não informado', status: 'Aprovado', tipo: 'manual', itens: itensFinal, total, observacoes: obs, dataCompra: data, dataRecebimento: '', notaFiscal: '', formaPagamento: pgto });
        Stores.compras.set(compras);
        UI.closeModal();
        UI.toast('Pedido de compra criado!', 'success');
        this._render();
        this._bindEvents();
      },
    });

    // Start with one empty item
    itens = [novoItem()];
    setTimeout(() => renderItens(), 50);
  },

  _abrirModalEditarCompra(compra) {
    if (!compra || !['Rascunho', 'Aprovado', 'Pedido'].includes(compra.status)) return;
    const fornecedores = this._getFornecedores().filter(f => f.ativo || f.id === compra.fornecedorId);
    const ings = this._getIngredientes().filter(i => i.ativo);
    const produtos = this._getProdutos().filter(p => p.ativo);
    const opcoes = [
      ...ings.map(i => ({ ...i, tipo: 'ingrediente', chave: `i:${i.id}`, unidadeBase: i.unidade, custoBase: i.custoUnitario })),
      ...produtos.map(p => ({ ...p, tipo: 'produto', chave: `p:${p.id}`, unidadeBase: 'un', custoBase: p.custoCompra || 0 })),
    ];
    let itens = (compra.itens || []).map(item => {
      const chave = item.ingredienteId ? `i:${item.ingredienteId}` : item.produtoId ? `p:${item.produtoId}` : '';
      const option = opcoes.find(o => o.chave === chave);
      return {
        ...item,
        chave,
        nome: item.nome || option?.nome || '',
        quantidade: Number(item.quantidade) || 0,
        unidade: item.unidade || option?.unidadeBase || 'un',
        custoUnitario: Number(item.custoUnitario) || 0,
      };
    });
    let autosaveTimer = null;
    let autosaveBusy = false;
    let autosaveQueued = false;
    let autosavePendingClose = false;

    const setAutosaveStatus = (text, tone = 'muted') => {
      const status = document.getElementById('cmp-edit-autosave-status');
      if (!status) return;
      status.textContent = text;
      status.style.color = tone === 'error' ? 'var(--danger)' : tone === 'success' ? 'var(--success)' : 'var(--text-muted)';
    };

    const collectPayload = () => {
      const fornId = document.getElementById('cmp-edit-forn')?.value || '';
      const forn = fornecedores.find(f => f.id === fornId);
      const data = document.getElementById('cmp-edit-data')?.value || '';
      const pgto = document.getElementById('cmp-edit-pgto')?.value?.trim() || '';
      const obs = document.getElementById('cmp-edit-obs')?.value?.trim() || '';
      const itensFinal = itens.filter(it => it.nome && it.quantidade > 0).map(it => ({
        ingredienteId: it.ingredienteId,
        produtoId: it.produtoId,
        nome: it.nome,
        quantidade: it.quantidade,
        unidade: it.unidade || 'un',
        custoUnitario: it.custoUnitario,
      }));
      if (!itensFinal.length) return null;
      return {
        fornecedorId: fornId || null,
        fornecedorNome: forn?.nome || compra.fornecedorNome || 'Fornecedor a confirmar',
        observacoes: obs,
        dataCompra: data || null,
        notaFiscal: compra.notaFiscal || '',
        formaPagamento: pgto,
        itens: itensFinal,
      };
    };

    const syncCatalogedLinks = saved => {
      const available = (saved?.itens || []).map(item => ({ ...item }));
      let linkedCount = 0;
      itens.forEach((item, index) => {
        if (item.ingredienteId || item.produtoId) return;
        const matchIndex = available.findIndex(candidate => candidate.nome === item.nome
          && Number(candidate.quantidade) === Number(item.quantidade)
          && Number(candidate.custoUnitario) === Number(item.custoUnitario)
          && (candidate.ingredienteId || candidate.produtoId));
        if (matchIndex < 0) return;
        const match = available.splice(matchIndex, 1)[0];
        const chave = match.ingredienteId ? `i:${match.ingredienteId}` : `p:${match.produtoId}`;
        const option = {
          id: match.ingredienteId || match.produtoId,
          nome: match.nome || item.nome,
          tipo: match.ingredienteId ? 'ingrediente' : 'produto',
          chave,
          unidadeBase: match.unidade || item.unidade || 'un',
          custoBase: Number(match.custoUnitario) || Number(item.custoUnitario) || 0,
        };
        if (!opcoes.some(candidate => candidate.chave === chave)) opcoes.push(option);
        itens[index] = { ...item, chave, ingredienteId: match.ingredienteId, produtoId: match.produtoId };
        const select = document.querySelector(`[data-cmp-edit-item="${index}"]`);
        if (select) {
          if (![...select.options].some(candidate => candidate.value === chave)) {
            const newOption = document.createElement('option');
            newOption.value = chave;
            newOption.textContent = `${option.tipo === 'produto' ? 'Produto · ' : ''}${option.nome}`;
            select.appendChild(newOption);
          }
          select.value = chave;
        }
        linkedCount += 1;
      });
      return linkedCount;
    };

    const persistDraft = async ({ close = false, manual = false } = {}) => {
      if (!document.getElementById('cmp-edit-itens')) return;
      if (autosaveBusy) {
        autosaveQueued = true;
        autosavePendingClose ||= close;
        return;
      }
      const payload = collectPayload();
      if (!payload) {
        if (manual) UI.toast('Mantenha pelo menos um item válido.', 'error');
        setAutosaveStatus('Preencha pelo menos um item válido.', 'error');
        return;
      }
      autosaveBusy = true;
      setAutosaveStatus(close ? 'Salvando alterações…' : 'Salvando automaticamente…');
      try {
        const saved = this._serverMode
          ? await API.updateServerPurchase(compra.id, payload)
          : { ...compra, ...payload, itens: payload.itens, total: payload.itens.reduce((sum, item) => sum + item.quantidade * item.custoUnitario, 0) };
        const idx = this._compras.findIndex(c => c.id === compra.id);
        if (idx >= 0) this._compras[idx] = saved;
        if (!this._serverMode) Stores.compras.set(this._compras);
        Object.assign(compra, saved);
        const catalogedCount = syncCatalogedLinks(saved);
        const catalogMessage = catalogedCount ? ` ${catalogedCount} item(ns) novo(s) foram cadastrados como insumo pendente.` : '';
        setAutosaveStatus(`Salvo automaticamente às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.${catalogMessage}`, 'success');
        if (close) {
          UI.closeModal();
          this._render();
          this._bindEvents();
          UI.toast('Rascunho atualizado com os vínculos escolhidos.', 'success');
        }
      } catch (error) {
        setAutosaveStatus('Não foi possível salvar; tente novamente.', 'error');
        if (manual) UI.toast(error.code === 'purchase_not_editable' ? 'Só rascunhos podem ser editados.' : 'Não foi possível salvar as alterações.', 'danger');
      } finally {
        autosaveBusy = false;
        if (autosaveQueued && document.getElementById('cmp-edit-itens')) {
          const shouldClose = autosavePendingClose;
          autosaveQueued = false;
          autosavePendingClose = false;
          void persistDraft({ close: shouldClose, manual: shouldClose });
        }
      }
    };

    const scheduleAutosave = (immediate = false) => {
      clearTimeout(autosaveTimer);
      setAutosaveStatus('Alteração pendente…');
      if (immediate) {
        void persistDraft();
        return;
      }
      autosaveTimer = setTimeout(() => { void persistDraft(); }, 450);
    };

    const renderItens = () => {
      const cont = document.getElementById('cmp-edit-itens');
      if (!cont) return;
      cont.innerHTML = itens.map((it, idx) => `
        <div style="display:grid;grid-template-columns:1fr 80px 60px 90px 28px;gap:6px;align-items:center;margin-bottom:6px">
          <select class="form-input" data-cmp-edit-item="${idx}">
            <option value="" ${!it.chave ? 'selected' : ''}>— Não vincular (manter nome) —</option>
            ${opcoes.map(o => `<option value="${o.chave}" ${o.chave === it.chave ? 'selected' : ''}>${o.tipo === 'produto' ? 'Produto · ' : ''}${Utils.escapeHtml(o.nome)}</option>`).join('')}
          </select>
          <input type="number" class="form-input" data-cmp-edit-qty="${idx}" min="0.001" step="0.001" value="${it.quantidade}" aria-label="Quantidade">
          <input type="text" class="form-input" data-cmp-edit-un="${idx}" value="${Utils.escapeHtml(it.unidade)}" aria-label="Unidade">
          <input type="number" class="form-input" data-cmp-edit-custo="${idx}" min="0" step="0.01" value="${it.custoUnitario}" aria-label="Custo unitário">
          <button class="btn-icon btn-icon--danger" data-cmp-edit-del="${idx}" type="button" aria-label="Remover item"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
        </div>
        <div style="font-size:var(--text-xs);color:var(--text-muted);margin:-2px 0 8px 2px">${Utils.escapeHtml(it.nome || 'Item sem descrição')}</div>
      `).join('');
      cont.querySelectorAll('[data-cmp-edit-item]').forEach(sel => sel.addEventListener('change', e => {
        const idx = Number(e.target.dataset.cmpEditItem);
        const option = opcoes.find(o => o.chave === e.target.value);
        itens[idx] = option
          ? { ...itens[idx], chave: option.chave, ingredienteId: option.tipo === 'ingrediente' ? option.id : undefined, produtoId: option.tipo === 'produto' ? option.id : undefined }
          : { ...itens[idx], chave: '', ingredienteId: undefined, produtoId: undefined };
        renderItens();
        scheduleAutosave(true);
      }));
      cont.querySelectorAll('[data-cmp-edit-qty]').forEach(el => el.addEventListener('input', e => { itens[Number(e.target.dataset.cmpEditQty)].quantidade = parseFloat(e.target.value) || 0; scheduleAutosave(); }));
      cont.querySelectorAll('[data-cmp-edit-un]').forEach(el => el.addEventListener('input', e => { itens[Number(e.target.dataset.cmpEditUn)].unidade = e.target.value; scheduleAutosave(); }));
      cont.querySelectorAll('[data-cmp-edit-custo]').forEach(el => el.addEventListener('input', e => { itens[Number(e.target.dataset.cmpEditCusto)].custoUnitario = parseFloat(e.target.value) || 0; scheduleAutosave(); }));
      cont.querySelectorAll('[data-cmp-edit-del]').forEach(btn => btn.addEventListener('click', e => { itens.splice(Number(e.target.closest('[data-cmp-edit-del]').dataset.cmpEditDel), 1); renderItens(); scheduleAutosave(true); }));
    };

    UI.openModal({
      title: `Editar compra #${compra.numeroPedidoCompra}`,
      size: 'wide',
      body: `
        <div class="form-row">
          <div class="form-group" style="flex:2">
            <label class="form-label">Fornecedor</label>
            <select class="form-input" id="cmp-edit-forn">
              <option value="${Utils.escapeHtml(compra.fornecedorId || '')}" selected>${Utils.escapeHtml(compra.fornecedorNome || 'Fornecedor a confirmar')}</option>
              ${fornecedores.filter(f => f.id !== compra.fornecedorId).map(f => `<option value="${f.id}">${Utils.escapeHtml(f.nome)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Data</label>
            <input type="date" class="form-input" id="cmp-edit-data" value="${Utils.escapeHtml(compra.dataCompra || new Date().toISOString().slice(0,10))}">
          </div>
          <div class="form-group">
            <label class="form-label">Pagamento</label>
            <input type="text" class="form-input" id="cmp-edit-pgto" value="${Utils.escapeHtml(compra.formaPagamento || '')}" placeholder="À vista, 30 dias…">
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Itens e vínculos</label>
          <div id="cmp-edit-autosave-status" style="font-size:var(--text-xs);margin:-2px 0 10px;color:var(--text-muted)">As alterações são salvas automaticamente. Itens sem cadastro viram insumos pendentes de classificação.</div>
          <p style="font-size:var(--text-sm);color:var(--text-muted);margin:0 0 10px">Escolha o ingrediente ou produto correspondente em cada linha. “Não vincular” mantém o item no pedido sem movimentar estoque.</p>
          <div id="cmp-edit-itens"></div>
        </div>
        <div class="form-group">
          <label class="form-label">Observações</label>
          <input type="text" class="form-input" id="cmp-edit-obs" value="${Utils.escapeHtml(compra.observacoes || '')}" placeholder="Opcional">
        </div>
      `,
      confirmLabel: 'Salvar alterações',
      onConfirm: async () => {
        clearTimeout(autosaveTimer);
        await persistDraft({ close: true, manual: true });
      },
    });
    ['cmp-edit-forn', 'cmp-edit-data', 'cmp-edit-pgto', 'cmp-edit-obs'].forEach(id => {
      document.getElementById(id)?.addEventListener('input', () => scheduleAutosave());
      document.getElementById(id)?.addEventListener('change', () => scheduleAutosave(true));
    });
    setTimeout(renderItens, 50);
  },

  _importarCupom() {
    if (typeof OcrService === 'undefined') {
      UI.toast('OCR não disponível nesta página.', 'error');
      return;
    }
    const abrirSeletor = capture => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = 'image/*';
      if (!capture) input.multiple = true;
      if (capture) input.setAttribute('capture', 'environment');
      input.onchange = e => {
        const files = [...(e.target.files || [])];
        if (files.length) { UI.toast(`${files.length} foto(s) recebida(s). Iniciando leitura…`, 'success'); this._processarCupomOCR(files); }
        else UI.toast('Nenhuma foto foi selecionada.', 'warning');
      };
      input.click();
    };
    UI.openModal({
      title: 'Importar comprovante',
      body: '<p>Escolha como deseja enviar a nota fiscal:</p><div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:16px"><button type="button" class="btn btn-primary" id="ocr-tirar-foto">📷 Tirar foto</button><button type="button" class="btn btn-ghost" id="ocr-enviar-foto">🖼️ Escolher foto</button></div>',
      confirmLabel: 'Fechar',
      onConfirm: () => UI.closeModal(),
    });
    document.getElementById('ocr-tirar-foto')?.addEventListener('click', () => { UI.closeModal(); abrirSeletor(true); });
    document.getElementById('ocr-enviar-foto')?.addEventListener('click', () => { UI.closeModal(); abrirSeletor(false); });
  },

  async _processarCupomOCR(inputFiles) {
    const files = Array.isArray(inputFiles) ? inputFiles : [inputFiles];
    // Overlay de progresso
    const overlay = document.createElement('div');
    overlay.id = 'ocr-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;color:#fff;font-family:var(--font-body)';
    overlay.innerHTML = `
      <div id="ocr-status" style="font-size:18px;font-weight:600">Procurando QR Code…</div>
      <div style="width:260px;height:8px;background:rgba(255,255,255,.2);border-radius:4px;overflow:hidden">
        <div id="ocr-bar" style="height:100%;width:0%;background:var(--color-brand);transition:width .2s"></div>
      </div>
      <div id="ocr-pct" style="font-size:13px;color:rgba(255,255,255,.7)">0%</div>
    `;
    document.body.appendChild(overlay);

    try {
      const statusEl = document.getElementById('ocr-status');
      if (statusEl && files.length > 1) statusEl.textContent = `Lendo ${files.length} fotos…`;
      let qr = null;
      let servidorErro = '';
      const textos = [];
      let ultimoProgresso = 0;
      const atualizarProgresso = (indice, pct) => {
        const calculado = Math.round(((indice + Math.max(0, Math.min(100, pct)) / 100) / files.length) * 100);
        const progress = Math.max(ultimoProgresso, calculado);
        ultimoProgresso = progress;
        const bar = document.getElementById('ocr-bar');
        const pctEl = document.getElementById('ocr-pct');
        if (bar) bar.style.width = progress + '%';
        if (pctEl) pctEl.textContent = progress + '%';
      };
      for (let i = 0; i < files.length; i++) {
        if (!qr) qr = await OcrService.lerQr(files[i]).catch(() => null);
        try {
          const progresso = pct => atualizarProgresso(i, pct);
          const texto = await this._processarOcrServidor(files[i], progresso).catch(async error => {
            servidorErro = error?.message || 'falha não identificada';
            if (statusEl) statusEl.textContent = `Servidor indisponível. Lendo foto ${i + 1} localmente…`;
            return Promise.race([
              OcrService.processar(files[i], progresso),
              // O OCR local pode carregar o modelo e processar uma foto
              // grande em celulares mais lentos. O limite precisa ser maior
              // que o timeout interno do Tesseract para não gerar texto vazio.
              new Promise((_, reject) => setTimeout(() => reject(new Error('Leitura local excedeu 95 segundos')), 95000)),
            ]);
          });
          textos.push(texto);
        } catch (error) {
          textos.push('');
          if (statusEl) statusEl.textContent = `Não foi possível ler a foto ${i + 1}. Continuando…`;
        }
      }
      if (statusEl) statusEl.textContent = qr ? 'QR Code encontrado. Lendo os itens…' : 'Lendo os itens do cupom…';
      const texto = textos.join('\n');
      const resultado = OcrService.parsearCupom(texto);
      const { itens, total } = resultado;
      // Em celulares, o QR pode ficar pequeno ou inclinado. Se a câmera não
      // conseguir decodificá-lo, a chave impressa na NFC-e ainda permite
      // identificar a nota e abrir a consulta oficial da Sefaz-RJ.
      const chave = qr?.chaveAcesso || resultado.chaveAcesso || '';
      const qrFallback = !qr && chave.length === 44 && /fazenda\.rj\.gov\.br/i.test(texto)
        ? { conteudo: chave, chaveAcesso: chave, url: `https://www.fazenda.rj.gov.br/nfce/consulta?chNFe=${chave}` }
        : null;
      const fiscal = { qr: qr || qrFallback, cnpj: resultado.cnpj, chaveAcesso: chave };
      document.body.removeChild(overlay);

      if (!itens.length) {
        const dica = qr ? 'O QR foi encontrado, mas os itens precisam de uma foto mais nítida.' : 'Enquadre o cupom inteiro, inclusive o QR Code.';
        const diagnosticoServidor = servidorErro
          ? `<p style="color:#f3c969"><strong>OCR do servidor:</strong> ${Utils.escapeHtml(servidorErro)}</p>`
          : '';
        UI.openModal({
          title: 'Leitura concluída sem itens',
          size: 'wide',
          body: `<div class="empty-state" style="padding:12px 0;text-align:left">
            <p><strong>Não foi possível transformar as fotos em itens.</strong></p>
            <p>${Utils.escapeHtml(dica)} O texto lido foi preservado abaixo para diagnóstico; nenhuma compra foi criada.</p>
            ${diagnosticoServidor}
            <textarea class="form-input" rows="10" readonly style="width:100%;font-family:monospace;font-size:12px">${Utils.escapeHtml(texto || '(nenhum texto retornado pelo OCR)')}</textarea>
          </div>`,
          confirmLabel: 'Fechar',
        });
        return;
      }

      // Auto-match ingredientes
      const ings = this._getIngredientes().filter(i => i.ativo !== false);
      itens.forEach(it => {
        const match = OcrService.matchIngrediente(it.nome, ings);
        if (match) it.ingredienteId = match.id;
      });

      this._mostrarRevisaoCupom(itens, total, fiscal, texto);
    } catch (err) {
      if (document.getElementById('ocr-overlay')) document.body.removeChild(overlay);
      const detalhe = err?.message || (typeof err === 'string' ? err : JSON.stringify(err)) || 'erro desconhecido';
      UI.toast('Erro ao processar imagem: ' + detalhe, 'error');
    }
  },

  async _processarOcrServidor(file, onProgress) {
    onProgress?.(10);
    // Reduzir a foto antes do POST evita ultrapassar o limite de 10 MB do
    // Fastify (e de 8 MB do endpoint) em celulares. A imagem continua nítida
    // o suficiente para o DOCUMENT_TEXT_DETECTION do Google Vision.
    let dataUrl;
    try {
      const canvas = await OcrService.prepararImagem(file);
      dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    } catch (_) {
      dataUrl = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
    }
    const imageBase64 = String(dataUrl).split(',')[1] || '';
    if (!imageBase64) throw new Error('não foi possível preparar a foto');
    onProgress?.(25);
    const controller = new AbortController();
    // O servidor do Petisbar aguarda até 30 s pelo Google Vision. O cliente
    // não pode abortar em 12 s, pois isso sempre força o OCR local antes de
    // a resposta da nuvem chegar em celulares/conexões mais lentas.
    const timeout = setTimeout(() => controller.abort(), 40000);
    let response;
    try {
      const endpoint = new URL('/api/v1/purchases/ocr', window.location.origin).href;
      response = await fetch(endpoint, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ imageBase64 }), signal: controller.signal });
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error('OCR do servidor demorou mais de 40 segundos');
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const mensagens = {
        ocr_not_configured: 'OCR do servidor ainda não configurado',
        image_too_large: 'a foto ainda ficou grande demais para o servidor',
        invalid_image: 'o servidor recusou o formato da foto',
        ocr_provider_timeout: 'o Google Vision excedeu o tempo limite',
        ocr_provider_unavailable: 'não foi possível conectar ao Google Vision',
        ocr_provider_error: 'o Google Vision recusou a imagem',
      };
      throw new Error(mensagens[payload.error] || `${payload.error || 'falha no OCR do servidor'} (HTTP ${response.status})`);
    }
    onProgress?.(100);
    return payload.data?.text || '';
  },

  _mostrarRevisaoCupom(itens, total, fiscal = {}, textoOcr = '') {
    const ings = this._getIngredientes().filter(i => i.ativo !== false);
    const fornecedores = this._getFornecedores().filter(f => f.ativo !== false);
    const somenteNumeros = value => String(value || '').replace(/\D/g, '');
    const cnpjFiscal = somenteNumeros(fiscal.cnpj);
    const fornecedorFiscal = cnpjFiscal
      ? fornecedores.find(f => somenteNumeros(f.cnpj) === cnpjFiscal)
      : null;

    const optsIng = `<option value="">— Não vincular —</option>` +
      ings.map(i => `<option value="${i.id}">${Utils.escapeHtml(i.nome)}</option>`).join('');

    const renderLinhas = (its) => its.map((it, idx) => `
      <tr>
        <td style="padding:4px 6px">
          <input type="text" class="form-input" style="font-size:var(--text-sm)" data-ocr-nome="${idx}" value="${Utils.escapeHtml(it.nome)}">
        </td>
        <td style="padding:4px 6px">
          <input type="number" class="form-input" style="font-size:var(--text-sm);width:80px" data-ocr-qty="${idx}" value="${it.quantidade}" min="0.001" step="0.001">
        </td>
        <td style="padding:4px 6px">
          <input type="text" class="form-input" style="font-size:var(--text-sm);width:60px" data-ocr-un="${idx}" value="${it.unidade}">
        </td>
        <td style="padding:4px 6px">
          <input type="number" class="form-input" style="font-size:var(--text-sm);width:90px" data-ocr-cu="${idx}" value="${it.custoUnitario}" min="0" step="0.01">
        </td>
        <td style="padding:4px 6px">
          <select class="form-input" style="font-size:var(--text-sm)" data-ocr-ing="${idx}">
            ${optsIng.replace(`value="${it.ingredienteId}"`, `value="${it.ingredienteId}" selected`)}
          </select>
        </td>
        <td style="padding:4px 6px;text-align:center">
          <button type="button" class="btn-icon btn-icon--danger" data-ocr-del="${idx}">✕</button>
        </td>
      </tr>
    `).join('');

    UI.openModal({
      title: '📷 Revisão do Cupom Fiscal',
      size: 'wide',
      body: `
        ${fiscal.qr ? `
          <div style="padding:var(--sp-3);margin-bottom:var(--sp-3);border:1px solid var(--color-success);border-radius:var(--radius-md);background:var(--color-success-muted);font-size:var(--text-sm)">
            <strong>✓ QR Code fiscal identificado</strong>
            ${fiscal.chaveAcesso ? `<div style="margin-top:4px;color:var(--text-muted)">Chave: ${Utils.escapeHtml(fiscal.chaveAcesso)}</div>` : ''}
            ${fiscal.qr.url ? `<a href="${Utils.escapeHtml(fiscal.qr.url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:4px;color:var(--color-gold);text-decoration:underline">Abrir consulta oficial</a>` : ''}
          </div>` : ''}
        <p style="color:var(--text-muted);font-size:var(--text-sm);margin-bottom:var(--sp-3)">
          Confira e corrija os itens detectados antes de importar. Vincule cada item a um ingrediente do estoque.
        </p>
        ${textoOcr ? `
          <details style="margin-bottom:var(--sp-3)">
            <summary style="cursor:pointer;color:var(--text-muted);font-size:var(--text-sm)">Diagnóstico da leitura (texto reconhecido)</summary>
            <textarea class="form-input" rows="8" readonly style="width:100%;margin-top:var(--sp-2);font-family:monospace;font-size:12px">${Utils.escapeHtml(textoOcr)}</textarea>
          </details>` : ''}
        <div style="overflow-x:auto;margin-bottom:var(--sp-4)">
          <table class="data-table" id="ocr-table">
            <thead>
              <tr>
                <th>Descrição</th><th>Qtd</th><th>Un</th><th>R$/un</th><th>Ingrediente</th><th></th>
              </tr>
            </thead>
            <tbody id="ocr-tbody">
              ${renderLinhas(itens)}
            </tbody>
          </table>
        </div>
        ${total > 0 ? `<p style="text-align:right;font-weight:700;margin-bottom:var(--sp-3)">Total do cupom: ${Utils.currency(total)}</p>` : ''}
        <div class="form-row" style="margin-bottom:var(--sp-3)">
          <div class="form-group" style="flex:2">
            <label class="form-label">Fornecedor</label>
            <input class="form-input" id="ocr-forn-nome" list="ocr-forn-list" value="${Utils.escapeHtml(fornecedorFiscal?.nome || '')}" placeholder="Ex.: Shopee / vendedor">
            <datalist id="ocr-forn-list">${fornecedores.map(f => `<option value="${Utils.escapeHtml(f.nome)}">`).join('')}</datalist>
          </div>
          <div class="form-group">
            <label class="form-label">Data da Compra</label>
            <input type="date" class="form-input" id="ocr-data" value="${new Date().toISOString().slice(0,10)}">
          </div>
        </div>
        <div class="form-group" style="margin-bottom:var(--sp-3)">
          <label class="form-label">Link do comprovante no Drive (opcional)</label>
          <input type="url" class="form-input" id="ocr-drive-url" placeholder="Cole o link da pasta ou arquivo do Drive">
        </div>
      `,
      onConfirm: () => {
        // Coleta dados revisados da tabela
        const tbody = document.getElementById('ocr-tbody');
        if (!tbody) return;
        const linhas = tbody.querySelectorAll('tr');
        const itensFinal = [];
        linhas.forEach((tr, idx) => {
          const nome   = tr.querySelector(`[data-ocr-nome="${idx}"]`)?.value?.trim() || '';
          const qty    = parseFloat(tr.querySelector(`[data-ocr-qty="${idx}"]`)?.value || 0);
          const un     = tr.querySelector(`[data-ocr-un="${idx}"]`)?.value?.trim() || 'un';
          const cu     = parseFloat(tr.querySelector(`[data-ocr-cu="${idx}"]`)?.value || 0);
          const ingId  = tr.querySelector(`[data-ocr-ing="${idx}"]`)?.value || '';
          if (nome && qty > 0) {
            itensFinal.push({ ingredienteId: ingId, nome, quantidade: qty, unidade: un, custoUnitario: cu, subtotal: qty * cu });
          }
        });

        if (!itensFinal.length) { UI.toast('Nenhum item válido para importar.', 'error'); return; }

        const fornNome = document.getElementById('ocr-forn-nome')?.value?.trim() || '';
        const forn     = fornecedores.find(f => f.nome === fornNome);
        const fornId   = forn?.id || '';
        const data     = document.getElementById('ocr-data')?.value || new Date().toISOString().slice(0,10);
        const driveUrl = document.getElementById('ocr-drive-url')?.value?.trim() || '';
        const totalFinal = itensFinal.reduce((s, i) => s + i.subtotal, 0);

        const compras  = this._getCompras();
        const maxNum   = compras.reduce((m, c) => Math.max(m, c.numeroPedidoCompra || 0), 0);
        const novaCompra = {
          id: `cmp-ocr-${Date.now()}`,
          numeroPedidoCompra: maxNum + 1,
          fornecedorId: fornId,
          fornecedorNome: fornNome || 'Fornecedor a confirmar',
          status: 'Rascunho',
          tipo: 'automatico',
          itens: itensFinal,
          total: totalFinal,
          observacoes: `${fiscal.qr ? 'Importado via QR Code + leitura do cupom fiscal' : 'Importado via leitura do comprovante'}${driveUrl ? ` · Comprovante no Drive: ${driveUrl}` : ''}`,
          dataCompra: data,
          dataRecebimento: '',
          notaFiscal: fiscal.chaveAcesso || '',
          formaPagamento: 'À vista',
        };
        if (this._serverMode) {
          API.createServerPurchase({
            fornecedorId: fornId || null,
            fornecedorNome: novaCompra.fornecedorNome,
            tipo: 'automatico', status: 'Rascunho',
            observacoes: novaCompra.observacoes,
            dataCompra: data, notaFiscal: fiscal.chaveAcesso || '', formaPagamento: 'À vista',
            itens: itensFinal,
          }).then(saved => {
            this._compras.unshift(saved);
            this._render(); this._bindEvents();
            UI.toast('NF importada como rascunho. Revise os vínculos; depois use “Aprovar e lançar entrada”.', 'success');
          }).catch(error => UI.toast(error.message || 'Falha ao salvar o rascunho.', 'error'));
        } else {
          compras.unshift(novaCompra);
          Stores.compras.set(compras);
          UI.toast(`${itensFinal.length} item(ns) importados como rascunho.`, 'success');
        }
      },
    });

    // Bind delete em linhas da tabela após renderizar
    setTimeout(() => {
      document.getElementById('ocr-tbody')?.addEventListener('click', e => {
        const btn = e.target.closest('[data-ocr-del]');
        if (btn) btn.closest('tr').remove();
      });
    }, 50);
  },
};
