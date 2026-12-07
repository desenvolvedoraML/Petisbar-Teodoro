/* ============================================================
   Petisbar Teodoro — FinanceiroModule
   Extrato, DRE e lançamentos manuais. Lê state.finance[] do
   Storage legado + escreve via FinanceiroService quando possível.
   ============================================================ */

const FinanceiroModule = {
  _tab: 'extrato',
  _filtroTipo: 'todos',
  _filtroCategoria: 'todos',
  _serverMode: false,
  _canWrite: true,
  _entries: [],
  _saving: false,
  _indirectCosts: [],
  _editingCost: null,
  _costFormOpen: false,
  _savingCost: false,

  async init() {
    this._serverMode = API.isServerMode();
    this._canWrite = !this._serverMode || API.hasPermission('finance.write');
    if (this._serverMode) {
      const el = document.getElementById('financeiro-content');
      if (el) el.innerHTML = '<div class="empty-state"><p>Carregando financeiro…</p></div>';
      try {
        this._entries = await API.getServerFinanceEntries();
      } catch {
        UI.toast('Falha ao carregar financeiro do servidor.', 'danger');
        this._entries = [];
      }
      try {
        this._indirectCosts = await API.getServerIndirectCosts();
      } catch {
        UI.toast('Falha ao carregar custos indiretos do servidor.', 'danger');
        this._indirectCosts = [];
      }
    }
    this._render();
    this._bindEvents();
  },

  _getFinance() {
    return this._serverMode ? this._entries : (Storage.getState().finance || []);
  },

  _kpis(finance) {
    const mes = Utils.currentMonth();
    const d   = finance.filter(f => String(f.date || '').startsWith(mes));
    const rec = d.filter(f => f.type === 'Entrada').reduce((s, f) => s + (f.value || 0), 0);
    const des = d.filter(f => f.type === 'Saída').reduce((s, f) => s + Math.abs(f.value || 0), 0);
    const cmv = d.reduce((s, f) => s + (f.category === 'CMV' && f.type === 'Saída' ? Math.abs(f.value || 0)
      : f.category === 'Estorno de CMV' && f.type === 'Entrada' ? -Math.abs(f.value || 0) : 0), 0);
    const netSales = d.reduce((s, f) => s + (f.category === 'Vendas' && f.type === 'Entrada' ? Math.abs(f.value || 0)
      : f.category === 'Estorno de vendas' && f.type === 'Saída' ? -Math.abs(f.value || 0) : 0), 0);
    return { rec, des, lucro: rec - des, cmvPct: netSales > 0 ? ((cmv / netSales) * 100).toFixed(1) : null };
  },

  _render() {
    const el = document.getElementById('financeiro-content');
    if (!el) return;
    const finance = this._getFinance();
    const { rec, des, lucro, cmvPct } = this._kpis(finance);
    const cmvMeta = Number(Stores.config.get().metas?.cmvMeta ?? 35);

    el.innerHTML = `
      <div class="kpi-row" style="margin-bottom:var(--sp-5)">
        <article class="kpi-card">
          <span class="kpi-card__label">Entradas registradas</span>
          <strong class="kpi-card__value">${Utils.currency(rec)}</strong>
          <small class="kpi-card__sub">este mês</small>
        </article>
        <article class="kpi-card ${des > rec ? 'kpi-card--warn' : ''}">
          <span class="kpi-card__label">Despesas</span>
          <strong class="kpi-card__value">${Utils.currency(des)}</strong>
          <small class="kpi-card__sub">este mês</small>
        </article>
        <article class="kpi-card ${lucro < 0 ? 'kpi-card--warn' : 'kpi-card--ok'}">
          <span class="kpi-card__label">Resultado registrado</span>
          <strong class="kpi-card__value">${Utils.currency(lucro)}</strong>
          <small class="kpi-card__sub">entradas menos saídas; não é lucro contábil</small>
        </article>
        <article class="kpi-card ${Number(cmvPct) > cmvMeta ? 'kpi-card--warn' : cmvPct === null ? '' : 'kpi-card--ok'}">
          <span class="kpi-card__label">CMV</span>
          <strong class="kpi-card__value">${cmvPct === null ? '—' : `${cmvPct}%`}</strong>
          <small class="kpi-card__sub">${cmvPct === null ? 'sem vendas líquidas no mês' : `meta ${cmvMeta}% · sobre vendas líquidas`}</small>
        </article>
      </div>

      <div class="module-tabs">
        <button class="tab-btn ${this._tab === 'extrato' ? 'active' : ''}" data-fin-tab="extrato">Extrato</button>
        <button class="tab-btn ${this._tab === 'dre' ? 'active' : ''}" data-fin-tab="dre">Resumo por categoria</button>
        <button class="tab-btn ${this._tab === 'custos' ? 'active' : ''}" data-fin-tab="custos">Custos indiretos</button>
        ${this._canWrite ? `<button class="tab-btn ${this._tab === 'lancamento' ? 'active' : ''}" data-fin-tab="lancamento">+ Lançamento</button>` : ''}
      </div>

      <div id="fin-tab-body">
        ${this._renderTab(finance)}
      </div>
    `;
  },

  _renderTab(finance) {
    if (this._tab === 'dre')        return this._renderDRE(finance);
    if (this._tab === 'lancamento') return this._renderForm();
    if (this._tab === 'custos')     return this._renderIndirectCosts();
    return this._renderExtrato(finance);
  },

  _renderIndirectCosts() {
    if (!this._serverMode) {
      return '<div class="empty-state"><p>O cadastro de custos indiretos precisa do ERP conectado ao servidor para manter os dados compartilhados.</p></div>';
    }

    const costs = [...this._indirectCosts].sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name, 'pt-BR'));
    const recurringCount = costs.filter(cost => cost.isActive && cost.costType === 'recurring').length;
    const pendingCount = costs.filter(cost => cost.isActive && ['reported', 'needs_confirmation', 'reconcile'].includes(cost.status)).length;
    const creditCount = costs.filter(cost => ['credit_balance', 'credit_purchase'].includes(cost.costType)).length;
    const statusLabels = {
      verified: 'Conferido',
      reported: 'Informado',
      needs_confirmation: 'Confirmar valor atual',
      reconcile: 'Reconciliar',
      not_configured: 'Não configurado',
    };
    const typeLabels = {
      recurring: 'Recorrente',
      usage_based: 'Variável por uso',
      credit_balance: 'Saldo de crédito',
      credit_purchase: 'Crédito informado',
    };
    const cadenceLabels = { monthly: 'por mês', variable: 'por uso', once: 'uma vez' };
    const formatAmount = cost => {
      if (cost.amount === null || cost.amount === undefined) return 'Sem valor';
      if (!cost.currency) return `${Number(cost.amount).toFixed(2).replace('.', ',')} · moeda pendente`;
      try {
        return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: cost.currency }).format(Number(cost.amount));
      } catch {
        return `${Number(cost.amount).toFixed(2)} ${cost.currency}`;
      }
    };
    const formatDate = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR') : '—';

    if (this._costFormOpen) return this._renderIndirectCostForm();

    return `
      <div class="kpi-row" style="margin-bottom:var(--sp-5)">
        <article class="kpi-card"><span class="kpi-card__label">Custos recorrentes ativos</span><strong class="kpi-card__value">${recurringCount}</strong><small class="kpi-card__sub">valores cadastrados à parte do extrato</small></article>
        <article class="kpi-card"><span class="kpi-card__label">Precisam de conferência</span><strong class="kpi-card__value">${pendingCount}</strong><small class="kpi-card__sub">valores informados ou divergentes</small></article>
        <article class="kpi-card"><span class="kpi-card__label">Registros de crédito</span><strong class="kpi-card__value">${creditCount}</strong><small class="kpi-card__sub">não entram nas despesas pagas</small></article>
      </div>
      <p style="margin:0 0 var(--sp-4);color:var(--text-muted)">Este cadastro acompanha custos recorrentes, uso variável e créditos. Ele não gera saídas no extrato nem altera o resultado financeiro.</p>
      <div class="module-toolbar">
        <span style="flex:1"></span>
        ${this._canWrite ? '<button class="btn btn-primary" data-cost-action="new">+ Novo cadastro</button>' : ''}
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Item</th><th>Natureza</th><th>Valor</th><th>Status</th><th>Validade/conferência</th><th>Fonte e observações</th><th></th></tr></thead>
          <tbody>${costs.length ? costs.map(cost => `
            <tr>
              <td>${Utils.escapeHtml(cost.name)}${cost.isActive ? '' : '<br><small>Inativo</small>'}</td>
              <td>${Utils.escapeHtml(typeLabels[cost.costType] || cost.costType)}${cost.cadence ? `<br><small>${Utils.escapeHtml(cadenceLabels[cost.cadence] || cost.cadence)}</small>` : ''}</td>
              <td>${Utils.escapeHtml(formatAmount(cost))}</td>
              <td><span class="badge badge-neutral">${Utils.escapeHtml(statusLabels[cost.status] || cost.status)}</span></td>
              <td>${cost.expiresOn ? `Expira ${formatDate(cost.expiresOn)}` : '—'}${cost.verifiedOn ? `<br><small>Conferido em ${formatDate(cost.verifiedOn)}</small>` : ''}</td>
              <td style="min-width:240px;white-space:normal">${Utils.escapeHtml(cost.note || '—')}</td>
              <td>${this._canWrite ? `<button class="btn btn-ghost" data-cost-action="edit" data-cost-id="${Utils.escapeHtml(cost.id)}">Editar</button>` : ''}</td>
            </tr>`).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:32px">Nenhum custo indireto cadastrado.</td></tr>'}</tbody>
        </table>
      </div>
    `;
  },

  _renderIndirectCostForm() {
    const cost = this._editingCost || {};
    const esc = value => Utils.escapeHtml(value ?? '');
    const selected = (field, value) => (cost[field] ?? '') === value ? 'selected' : '';
    const checked = cost.isActive !== false ? 'checked' : '';
    return `
      <div style="max-width:760px">
        <div style="background:var(--bg-surface);border:1px solid var(--border-default);border-radius:var(--radius-lg);padding:var(--sp-6)">
          <h3 style="font-family:var(--font-display);letter-spacing:.04em;margin-bottom:var(--sp-5)">${cost.id ? 'Editar custo indireto' : 'Novo custo indireto'}</h3>
          <div class="form-row">
            <div class="form-group"><label class="form-label" for="cost-name">Descrição</label><input class="form-input" id="cost-name" maxlength="160" value="${esc(cost.name)}" required></div>
            <div class="form-group"><label class="form-label" for="cost-type">Natureza</label><select class="form-input" id="cost-type">
              <option value="recurring" ${selected('costType', 'recurring')}>Recorrente</option>
              <option value="usage_based" ${selected('costType', 'usage_based')}>Variável por uso</option>
              <option value="credit_balance" ${selected('costType', 'credit_balance')}>Saldo de crédito</option>
              <option value="credit_purchase" ${selected('costType', 'credit_purchase')}>Crédito informado</option>
            </select></div>
          </div>
          <div class="form-row">
            <div class="form-group"><label class="form-label" for="cost-amount">Valor</label><input class="form-input" id="cost-amount" type="number" min="0" step="0.01" value="${cost.amount ?? ''}" placeholder="Deixe vazio se ainda não souber"></div>
            <div class="form-group"><label class="form-label" for="cost-currency">Moeda</label><select class="form-input" id="cost-currency">
              <option value="" ${selected('currency', '')}>Não confirmada</option>
              <option value="BRL" ${selected('currency', 'BRL')}>BRL — Real</option>
              <option value="USD" ${selected('currency', 'USD')}>USD — Dólar americano</option>
              <option value="EUR" ${selected('currency', 'EUR')}>EUR — Euro</option>
              <option value="GBP" ${selected('currency', 'GBP')}>GBP — Libra esterlina</option>
            </select></div>
          </div>
          <div class="form-row">
            <div class="form-group"><label class="form-label" for="cost-cadence">Frequência</label><select class="form-input" id="cost-cadence">
              <option value="monthly" ${selected('cadence', 'monthly')}>Mensal</option>
              <option value="variable" ${selected('cadence', 'variable')}>Variável por uso</option>
              <option value="once" ${selected('cadence', 'once')}>Uma vez / saldo</option>
              <option value="" ${selected('cadence', '')}>Sem frequência</option>
            </select></div>
            <div class="form-group"><label class="form-label" for="cost-status">Conferência</label><select class="form-input" id="cost-status">
              <option value="verified" ${selected('status', 'verified')}>Conferido</option>
              <option value="reported" ${selected('status', 'reported')}>Informado, sem comprovante</option>
              <option value="needs_confirmation" ${selected('status', 'needs_confirmation')}>Confirmar valor atual</option>
              <option value="reconcile" ${selected('status', 'reconcile')}>Reconciliar divergência</option>
              <option value="not_configured" ${selected('status', 'not_configured')}>Não configurado</option>
            </select></div>
          </div>
          <div class="form-row">
            <div class="form-group"><label class="form-label" for="cost-starts-on">Início (se conhecido)</label><input class="form-input" id="cost-starts-on" type="date" value="${esc(cost.startsOn)}"></div>
            <div class="form-group"><label class="form-label" for="cost-expires-on">Validade/crédito (se aplicável)</label><input class="form-input" id="cost-expires-on" type="date" value="${esc(cost.expiresOn)}"></div>
          </div>
          <div class="form-group"><label class="form-label" for="cost-verified-on">Conferido em</label><input class="form-input" id="cost-verified-on" type="date" value="${esc(cost.verifiedOn)}"></div>
          <div class="form-group"><label class="form-label" for="cost-note">Fonte e observações</label><textarea class="form-input" id="cost-note" rows="4" maxlength="2000">${esc(cost.note)}</textarea></div>
          <label style="display:flex;gap:10px;align-items:center;margin:var(--sp-4) 0"><input id="cost-active" type="checkbox" ${checked}> Cadastro ativo</label>
          <div style="display:flex;gap:var(--sp-3);margin-top:var(--sp-4)">
            <button class="btn btn-primary" id="btn-save-indirect-cost" ${this._savingCost ? 'disabled' : ''}>Salvar cadastro</button>
            <button class="btn btn-ghost" data-cost-action="cancel">Cancelar</button>
          </div>
        </div>
      </div>
    `;
  },

  _renderExtrato(finance) {
    let data = [...finance].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    if (this._filtroTipo !== 'todos')      data = data.filter(f => f.type === this._filtroTipo);
    if (this._filtroCategoria !== 'todos') data = data.filter(f => f.category === this._filtroCategoria);
    const cats = [...new Set(finance.map(f => f.category))].sort();

    return `
      <div class="module-toolbar">
        <select class="form-input toolbar-filter" id="fin-tipo">
          <option value="todos" ${this._filtroTipo === 'todos' ? 'selected' : ''}>Todos os tipos</option>
          <option value="Entrada" ${this._filtroTipo === 'Entrada' ? 'selected' : ''}>Entradas</option>
          <option value="Saída" ${this._filtroTipo === 'Saída' ? 'selected' : ''}>Saídas</option>
        </select>
        <select class="form-input toolbar-filter" id="fin-cat">
          <option value="todos">Todas as categorias</option>
          ${cats.map(c => `<option value="${Utils.escapeHtml(c)}" ${this._filtroCategoria === c ? 'selected' : ''}>${Utils.escapeHtml(c)}</option>`).join('')}
        </select>
        <span style="flex:1"></span>
        ${this._canWrite ? '<button class="btn btn-primary" data-fin-tab="lancamento">+ Lançamento</button>' : ''}
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Data</th>
              <th>Descrição</th>
              <th>Categoria</th>
              <th>Tipo</th>
              <th style="text-align:right">Valor</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${data.length ? data.map(f => this._row(f)).join('') :
              '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:32px">Nenhum lançamento encontrado.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  },

  _row(f) {
    const pos   = f.type === 'Entrada';
    const color = pos ? 'var(--color-success)' : 'var(--color-danger)';
    return `
      <tr>
        <td style="white-space:nowrap;color:var(--text-muted);font-size:var(--text-sm)">${Utils.formatShortDate(f.date)}</td>
        <td>${Utils.escapeHtml(f.description || '—')}</td>
        <td><span class="badge badge-neutral">${Utils.escapeHtml(f.category || '—')}</span></td>
        <td><span style="font-size:var(--text-xs);font-weight:600;color:${color}">${f.type}</span></td>
        <td style="text-align:right;font-weight:700;color:${color}">${pos ? '+' : ''}${Utils.currency(Math.abs(f.value || 0))}</td>
        <td>
          <div class="row-actions">
            ${this._canWrite && !f.effectKey ? `<button class="btn-icon btn-icon--danger" data-fin-del="${f.id}" title="Excluir">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6"/><path d="M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
            </button>` : ''}
          </div>
        </td>
      </tr>
    `;
  },

  _renderDRE(finance) {
    const mes  = Utils.currentMonth();
    const data = finance.filter(f => String(f.date || '').startsWith(mes));
    const groups = Object.create(null);
    for (const f of data) {
      if (!groups[f.category]) groups[f.category] = { e: 0, s: 0 };
      if (f.type === 'Entrada') groups[f.category].e += (f.value || 0);
      else                      groups[f.category].s += Math.abs(f.value || 0);
    }
    const rec = data.filter(f => f.type === 'Entrada').reduce((s, f) => s + (f.value || 0), 0);
    const des = data.filter(f => f.type === 'Saída').reduce((s, f) => s + Math.abs(f.value || 0), 0);
    const luc = rec - des;
    const mesLabel = new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' });

    return `
      <div style="max-width:600px">
        <div style="background:var(--bg-surface);border:1px solid var(--border-default);border-radius:var(--radius-lg);overflow:hidden">
          <div style="padding:var(--sp-4) var(--sp-5);border-bottom:1px solid var(--border-default);display:flex;align-items:center;justify-content:space-between">
            <strong style="font-family:var(--font-display);letter-spacing:.04em;font-size:var(--text-lg)">Resumo gerencial — ${mesLabel}</strong>
            <button class="btn btn-ghost" onclick="window.print()" style="font-size:var(--text-sm)">↓ Imprimir</button>
          </div>
          <p style="padding:16px">Resumo dos lançamentos; não substitui DRE ou apuração contábil. Compras de estoque e CMV são fatos distintos e não devem ser somados para apurar o lucro.</p><table class="data-table" style="border:none;border-radius:0">
            <thead>
              <tr>
                <th>Categoria</th>
                <th style="text-align:right">Entradas</th>
                <th style="text-align:right">Saídas</th>
              </tr>
            </thead>
            <tbody>
              ${Object.entries(groups).map(([cat, { e, s }]) => `
                <tr>
                  <td style="color:var(--text-secondary);font-size:var(--text-sm)">${Utils.escapeHtml(cat)}</td>
                  <td style="text-align:right;color:${e > 0 ? 'var(--color-success)' : 'var(--text-muted)'}">${e > 0 ? Utils.currency(e) : '—'}</td>
                  <td style="text-align:right;color:${s > 0 ? 'var(--color-danger)' : 'var(--text-muted)'}">  ${s > 0 ? `(${Utils.currency(s)})` : '—'}</td>
                </tr>
              `).join('')}
            </tbody>
            <tfoot>
              <tr style="border-top:2px solid var(--border-strong)">
                <td style="font-weight:700">Receita Total</td>
                <td style="text-align:right;font-weight:700;color:var(--color-success)">${Utils.currency(rec)}</td>
                <td></td>
              </tr>
              <tr>
                <td style="font-weight:700">Despesas Totais</td>
                <td></td>
                <td style="text-align:right;font-weight:700;color:var(--color-danger)">(${Utils.currency(des)})</td>
              </tr>
              <tr style="background:var(--bg-raised)">
                <td style="font-weight:700;font-size:var(--text-lg)">Resultado</td>
                <td colspan="2" style="text-align:right;font-weight:700;font-size:var(--text-lg);color:${luc >= 0 ? 'var(--color-success)' : 'var(--color-danger)'}">${Utils.currency(luc)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    `;
  },

  _renderForm() {
    return `
      <div style="max-width:520px">
        <div style="background:var(--bg-surface);border:1px solid var(--border-default);border-radius:var(--radius-lg);padding:var(--sp-6)">
          <h3 style="font-family:var(--font-display);letter-spacing:.04em;margin-bottom:var(--sp-5)">Novo Lançamento</h3>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Tipo</label>
              <select class="form-input" id="lan-tipo">
                <option value="Entrada">Entrada</option>
                <option value="Saída">Saída</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Data</label>
              <input type="date" class="form-input" id="lan-data" value="${Utils.today()}">
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Descrição</label>
            <input type="text" class="form-input" id="lan-desc" placeholder="Ex: Vendas do dia · 10/07">
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Categoria</label>
              <select class="form-input" id="lan-cat">
                <optgroup label="Entradas"><option>Vendas</option><option>Outros</option></optgroup>
                <optgroup label="Saídas"><option>CMV</option><option>Fornecedores</option><option>Fixo</option><option>Operacional</option><option>Marketing</option><option>Folha</option><option>Outros</option></optgroup>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Valor (R$)</label>
              <input type="number" class="form-input" id="lan-valor" min="0.01" step="0.01" placeholder="0,00">
            </div>
          </div>
          <div style="display:flex;gap:var(--sp-3);margin-top:var(--sp-4)">
            <button class="btn btn-primary" id="btn-salvar-lan">Salvar</button>
            <button class="btn btn-ghost" data-fin-tab="extrato">Cancelar</button>
          </div>
        </div>
      </div>
    `;
  },

  _bindEvents() {
    const el = document.getElementById('financeiro-content');
    if (!el) return;
    if (el.dataset.financeEventsBound === 'true') return;
    el.dataset.financeEventsBound = 'true';
    el.addEventListener('click', e => {
      const tab = e.target.closest('[data-fin-tab]');
      if (tab) { this._tab = tab.dataset.finTab; this._render(); this._bindEvents(); return; }

      const costAction = e.target.closest('[data-cost-action]');
      if (costAction) {
        const action = costAction.dataset.costAction;
        if (action === 'new') this._editingCost = {
          costType: 'recurring', currency: '', cadence: 'monthly', status: 'reported', isActive: true,
          startsOn: '', expiresOn: '', verifiedOn: '', note: '',
        };
        if (action === 'edit') this._editingCost = this._indirectCosts.find(cost => cost.id === costAction.dataset.costId) || null;
        if (action === 'cancel') this._editingCost = null;
        this._costFormOpen = ['new', 'edit'].includes(action) && (action !== 'edit' || Boolean(this._editingCost));
        this._render(); this._bindEvents(); return;
      }

      if (e.target.closest('#btn-save-indirect-cost')) { this._saveIndirectCost(); return; }

      if (e.target.closest('#btn-salvar-lan')) { this._salvar(); return; }

      const del = e.target.closest('[data-fin-del]');
      if (del) { this._excluir(del.dataset.finDel); return; }
    });

    el.addEventListener('change', e => {
      if (e.target.id === 'fin-tipo') { this._filtroTipo = e.target.value; this._render(); this._bindEvents(); }
      if (e.target.id === 'fin-cat')  { this._filtroCategoria = e.target.value; this._render(); this._bindEvents(); }
    });
  },

  async _salvar() {
    if (!this._canWrite || this._saving) return;
    const tipo = document.getElementById('lan-tipo')?.value;
    const data = document.getElementById('lan-data')?.value;
    const desc = document.getElementById('lan-desc')?.value?.trim();
    const cat  = document.getElementById('lan-cat')?.value;
    const val  = parseFloat(document.getElementById('lan-valor')?.value || 0);

    if (!data || !desc || !val || val <= 0) { UI.toast('Preencha todos os campos.', 'error'); return; }

    if (this._serverMode) {
      const button = document.getElementById('btn-salvar-lan');
      this._saving = true;
      if (button) button.disabled = true;
      try {
        const saved = await API.createServerFinanceEntry({ date: data, description: desc, category: cat, type: tipo, value: val });
        this._entries.unshift(saved);
        UI.toast('Lançamento salvo.', 'success');
        this._tab = 'extrato';
        this._render();
        this._bindEvents();
      } catch {
        UI.toast('Não foi possível salvar o lançamento.', 'danger');
      } finally {
        this._saving = false;
        if (button) button.disabled = false;
      }
      return;
    }

    const state = Storage.getState();
    const maxId = state.finance.reduce((m, f) => Math.max(m, Number(f.id) || 0), 0);
    state.finance.unshift({ id: maxId + 1, date: data, description: desc, category: cat, type: tipo, value: tipo === 'Entrada' ? val : -val });
    Storage.setState(state);
    UI.toast('Lançamento salvo.', 'success');
    this._tab = 'extrato';
    this._render();
    this._bindEvents();
  },

  async _saveIndirectCost() {
    if (!this._serverMode || !this._canWrite || this._savingCost) return;
    const rawAmount = document.getElementById('cost-amount')?.value.trim() ?? '';
    const cost = {
      ...(this._editingCost?.id ? { id: this._editingCost.id } : {}),
      name: document.getElementById('cost-name')?.value.trim() ?? '',
      costType: document.getElementById('cost-type')?.value,
      amount: rawAmount === '' ? null : Number(rawAmount),
      currency: document.getElementById('cost-currency')?.value || null,
      cadence: document.getElementById('cost-cadence')?.value || null,
      status: document.getElementById('cost-status')?.value,
      startsOn: document.getElementById('cost-starts-on')?.value || null,
      expiresOn: document.getElementById('cost-expires-on')?.value || null,
      verifiedOn: document.getElementById('cost-verified-on')?.value || null,
      note: document.getElementById('cost-note')?.value.trim() ?? '',
      isActive: Boolean(document.getElementById('cost-active')?.checked),
    };
    if (!cost.name) { UI.toast('Informe uma descrição para o custo.', 'error'); return; }
    if (cost.status === 'not_configured' && cost.amount !== null) { UI.toast('Um item não configurado não pode ter valor.', 'error'); return; }
    if (cost.startsOn && cost.expiresOn && cost.expiresOn < cost.startsOn) { UI.toast('A validade deve ser posterior à data inicial.', 'error'); return; }

    this._savingCost = true;
    this._render(); this._bindEvents();
    try {
      const saved = cost.id ? await API.updateServerIndirectCost(cost) : await API.createServerIndirectCost(cost);
      this._indirectCosts = cost.id
        ? this._indirectCosts.map(item => item.id === saved.id ? saved : item)
        : [...this._indirectCosts, saved];
      this._editingCost = null;
      this._costFormOpen = false;
      UI.toast('Custo indireto salvo.', 'success');
    } catch {
      UI.toast('Não foi possível salvar o custo indireto.', 'danger');
      this._costFormOpen = true;
    } finally {
      this._savingCost = false;
      this._render(); this._bindEvents();
    }
  },

  async _excluir(id) {
    if (!confirm('Excluir este lançamento?')) return;
    if (this._serverMode) {
      try {
        await API.deleteServerFinanceEntry(id);
        this._entries = this._entries.filter(f => f.id !== id);
        this._render();
        this._bindEvents();
      } catch (error) {
        UI.toast(error.code === 'system_entry_locked' ? 'Lançamentos automáticos não podem ser excluídos.' : 'Não foi possível excluir o lançamento.', 'danger');
      }
      return;
    }
    const state = Storage.getState();
    state.finance = state.finance.filter(f => String(f.id) !== String(id));
    Storage.setState(state);
    this._render();
    this._bindEvents();
  },
};
