/* ============================================================
   Petisbar Teodoro — ConfiguracoesModule
   Dados do restaurante, metas, horário e integrações.
   ============================================================ */

const ConfiguracoesModule = {
  _tab: 'restaurante',
  _storefront: null,
  _ifoodStatus: null,
  _integrationStatus: null,
  _ifoodStatusUnavailable: false,
  _eventsBound: false,
  _storefrontDraftKey: 'petisbar-storefront-draft-v1',

  _readStorefrontDraft() {
    try { return JSON.parse(localStorage.getItem(this._storefrontDraftKey) || 'null'); }
    catch { return null; }
  },

  _captureStorefrontDraft(form) {
    const data = new FormData(form);
    const draft = {
      minimumOrder: String(data.get('minimumOrder') ?? ''),
      deliveryTime: String(data.get('deliveryTime') ?? ''),
      hours: String(data.get('hours') ?? ''),
      isOpen: data.get('isOpen') === 'on',
      paymentMethods: [...form.querySelectorAll('[data-payment]:checked')].map(input => input.dataset.payment),
      promotion: String(data.get('promotion') ?? ''),
      whatsapp: String(data.get('whatsapp') ?? ''),
    };
    try { localStorage.setItem(this._storefrontDraftKey, JSON.stringify(draft)); }
    catch { UI.toast('Não foi possível guardar o rascunho neste navegador.', 'error'); }
  },

  async init() {
    if (API.isServerMode() && API.hasPermission('settings.manage')) {
      const results = await Promise.allSettled([API.getServerSettings(), API.getServerIfoodStatus(),API._request('/settings/integrations')]);
      if (results[0].status === 'fulfilled') {
        const remote = results[0].value;
        this._storefront = remote;
        if (remote && Object.keys(remote).length) Stores.config.set({ ...Stores.config.get(), ...remote });
      } else console.warn('Configurações remotas indisponíveis', results[0].reason);
      if (results[1].status === 'fulfilled') this._ifoodStatus = results[1].value;
      else { this._ifoodStatusUnavailable = true; console.warn('Taxas do iFood indisponíveis', results[1].reason); }
      if(results[2].status==='fulfilled')this._integrationStatus=results[2].value.data;
    }
    this._render();
    this._bindEvents();
  },

  _render() {
    const el = document.getElementById('config-content');
    if (!el) return;
    const cfg = Stores.config.get();

    el.innerHTML = `
      <div class="module-tabs">
        <button class="tab-btn ${this._tab === 'restaurante' ? 'active' : ''}" data-cfg-tab="restaurante">Restaurante</button>
        <button class="tab-btn ${this._tab === 'cardapio' ? 'active' : ''}" data-cfg-tab="cardapio">Cardápio online</button>
        <button class="tab-btn ${this._tab === 'metas' ? 'active' : ''}" data-cfg-tab="metas">Metas</button>
        <button class="tab-btn ${this._tab === 'entrega' ? 'active' : ''}" data-cfg-tab="entrega">Entrega</button>
        <button class="tab-btn ${this._tab === 'horario' ? 'active' : ''}" data-cfg-tab="horario">Horário</button>
        <button class="tab-btn ${this._tab === 'integracoes' ? 'active' : ''}" data-cfg-tab="integracoes">Integrações</button>
        <button class="tab-btn ${this._tab === 'seguranca' ? 'active' : ''}" data-cfg-tab="seguranca">Segurança</button>
      </div>
      <div id="cfg-tab-body">
        ${this._renderTab(cfg)}
      </div>
    `;
  },

  async _persist(cfg) {
    if (API.isServerMode()) {
      await API.saveServerSettings(cfg);
      cfg=await API.getServerSettings();this._storefront=cfg;
    }
    Stores.config.set(cfg);
  },

  _renderTab(cfg) {
    if (this._tab === 'cardapio')    return this._renderStorefront();
    if (this._tab === 'metas')       return this._renderMetas(cfg);
    if (this._tab === 'entrega')     return this._renderEntrega(cfg);
    if (this._tab === 'horario')     return this._renderHorario(cfg);
    if (this._tab === 'integracoes') return this._renderIntegracoes(cfg);
    if (this._tab === 'seguranca')   return this._renderSeguranca();
    return this._renderRestaurante(cfg);
  },

  _renderStorefront() {
    if (!API.isServerMode()) return '<p>Abra o ERP no VPS para configurar o cardápio do cliente.</p>';
    if (!API.hasPermission('settings.manage')) return '<p>Você não tem permissão para alterar o cardápio online.</p>';
    const s = this._storefront;
    if (!s) return '<p>Não foi possível carregar as configurações do VPS. Recarregue a página antes de editar.</p>';
    const draft = this._readStorefrontDraft();
    const payment = draft?.paymentMethods ?? s['storefront.paymentMethods'] ?? [];
    const promotion = (s['storefront.promotions'] || [])[0] || {};
    const testMode = s['storefront.allowOrdersWithoutStockForTesting'] === true;
    return `<section style="max-width:620px;margin-bottom:var(--sp-4);padding:var(--sp-5);background:var(--bg-surface);border:1px solid ${testMode ? 'var(--color-warning)' : 'var(--border-default)'};border-radius:var(--radius-lg)" aria-labelledby="cfg-test-mode-title">
      <h3 id="cfg-test-mode-title" style="margin:0 0 var(--sp-2)">Modo de teste do cardápio</h3>
      <p>Estado: <strong>${testMode ? 'ATIVO' : 'Desativado'}</strong></p>
      <p style="color:var(--text-muted)">${testMode ? 'O checkout apenas simula o pedido. Nenhum pedido ou movimento será gravado no ERP.' : 'Ative para testar o checkout sem criar pedidos no ERP. Os produtos ficam disponíveis mesmo sem estoque.'}</p>
      <button class="btn ${testMode ? 'btn-ghost' : 'btn-primary'}" id="cfg-test-mode-toggle" type="button" aria-pressed="${testMode}">${testMode ? 'Desativar modo de teste' : 'Ativar modo de teste'}</button>
    </section>
    <form id="cfg-storefront" style="max-width:620px;display:flex;flex-direction:column;gap:var(--sp-4)">
      <p>Estas informações são publicadas no cardápio do cliente. A aba aberta se atualiza automaticamente em até 15 segundos.</p>
      ${draft ? '<p role="status">Rascunho deste navegador recuperado. Clique em “Salvar no VPS” para publicá-lo. <button type="button" class="btn btn-ghost" id="cfg-discard-draft">Descartar rascunho</button></p>' : ''}
      <label class="form-group">Pedido mínimo (R$)<input class="form-input" name="minimumOrder" type="number" min="0" step="0.01" required value="${Utils.escapeHtml(draft?.minimumOrder ?? String(s['storefront.minimumOrder'] ?? 20))}"></label>
      <p>A taxa de entrega cobrada do cliente é definida na aba Entrega (padrão R$ 7,90, grátis a partir de R$ 59,90); retirada sem taxa.</p>
      <label class="form-group">Prazo de entrega<input class="form-input" name="deliveryTime" maxlength="80" required value="${Utils.escapeHtml(draft?.deliveryTime ?? s['storefront.deliveryTime'] ?? '')}"></label>
      <label class="form-group">Horário de funcionamento<textarea class="form-input" name="hours" readonly rows="3">${Utils.escapeHtml(s['storefront.hours'] ?? '')}</textarea></label><small>Altere os dias e horários na aba Horário. O cardápio e a aceitação dos pedidos usam essa mesma agenda.</small>
      <label class="form-group"><input name="isOpen" type="checkbox" ${(draft?.isOpen ?? s['storefront.isOpen']) ? 'checked' : ''}> Aceitar pedidos agora</label>
      <fieldset><legend>Formas de pagamento</legend>${['Pix','Dinheiro','Cartão na entrega'].map(method => `<label style="display:block"><input type="checkbox" data-payment="${method}" ${payment.includes(method) ? 'checked' : ''}> ${method}</label>`).join('')}</fieldset>
      <label class="form-group">Texto da promoção<textarea class="form-input" name="promotion" rows="2" maxlength="500">${Utils.escapeHtml(draft?.promotion ?? promotion.description ?? '')}</textarea></label>
      <label class="form-group">WhatsApp do estabelecimento<input class="form-input" name="whatsapp" inputmode="tel" pattern="[0-9]{10,15}" required value="${Utils.escapeHtml(draft?.whatsapp ?? s['storefront.whatsapp'] ?? '')}"></label>
      <button class="btn btn-primary" type="submit">Salvar no VPS</button>
    </form>`;
  },

  async _saveStorefront(form) {
    if (!form.reportValidity()) return;
    const payments = [...form.querySelectorAll('[data-payment]:checked')].map(input => input.dataset.payment);
    if (!payments.length) { UI.toast('Selecione uma forma de pagamento.', 'error'); return; }
    const data = new FormData(form);
    const current = this._storefront || {};
    const promotion = (current['storefront.promotions'] || [])[0] || {};
    const settings = {
      'storefront.minimumOrder': Number(data.get('minimumOrder')),
      'storefront.deliveryTime': String(data.get('deliveryTime')).trim(),
      'storefront.isOpen': data.get('isOpen') === 'on',
      'storefront.paymentMethods': payments,
      'storefront.promotions': [{ ...promotion, description: String(data.get('promotion')).trim() }],
      'storefront.whatsapp': String(data.get('whatsapp')).trim(),
    };
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await API.saveServerSettings(settings);
      this._storefront = { ...current, ...settings };
      Stores.config.set({...Stores.config.get(),...settings});
      try { localStorage.removeItem(this._storefrontDraftKey); } catch { /* O servidor já confirmou a gravação. */ }
      UI.toast('Configurações salvas no VPS.', 'success');
    } catch (error) {
      console.error(error);
      UI.toast('Falha ao salvar no VPS. Os campos continuam nesta tela.', 'error');
    } finally { button.disabled = false; }
  },

  async _setStorefrontTestMode(button) {
    if (!API.isServerMode() || !API.hasPermission('settings.manage')) return;
    const current = this._storefront || {};
    const enabled = current['storefront.allowOrdersWithoutStockForTesting'] !== true;
    button.disabled = true;
    try {
      await API.saveServerSettings({ 'storefront.allowOrdersWithoutStockForTesting': enabled });
      this._storefront = { ...current, 'storefront.allowOrdersWithoutStockForTesting': enabled };
      Stores.config.set({ ...Stores.config.get(), 'storefront.allowOrdersWithoutStockForTesting': enabled });
      UI.toast(enabled ? 'Modo de teste ativado. O checkout não gravará pedidos no ERP.' : 'Modo de teste desativado. O cardápio voltou ao funcionamento normal.', 'success');
      this._render();
    } catch (error) {
      console.error(error);
      UI.toast('Não foi possível salvar o modo de teste no VPS.', 'error');
      button.disabled = false;
    }
  },

  _renderRestaurante(cfg) {
    const r = cfg.restaurante || {};
    return `
      <div style="max-width:560px">
        <div style="background:var(--bg-surface);border:1px solid var(--border-default);border-radius:var(--radius-lg);padding:var(--sp-6)">
          <h3 style="font-family:var(--font-display);letter-spacing:.04em;margin-bottom:var(--sp-5)">Dados do Restaurante</h3>
          <div class="form-row">
            <div class="form-group" style="flex:2">
              <label class="form-label">Nome do Estabelecimento</label>
              <input type="text" class="form-input" id="cfg-nome" value="${Utils.escapeHtml(r.nome || '')}" placeholder="Petisbar Teodoro">
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">CNPJ</label>
              <input type="text" class="form-input" id="cfg-cnpj" value="${Utils.escapeHtml(r.cnpj || '')}" placeholder="00.000.000/0001-00">
            </div>
            <div class="form-group">
              <label class="form-label">Telefone</label>
              <input type="text" class="form-input" id="cfg-tel" value="${Utils.escapeHtml(r.telefone || '')}" placeholder="(11) 9 9999-0000">
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">E-mail</label>
            <input type="email" class="form-input" id="cfg-email" value="${Utils.escapeHtml(r.email || '')}" placeholder="contato@petisbarteodoro.com.br">
          </div>
          <div class="form-group">
            <label class="form-label">Endereço</label>
            <input type="text" class="form-input" id="cfg-end" value="${Utils.escapeHtml(r.endereco || '')}" placeholder="Rua, número, bairro">
          </div>
          <div class="form-row">
            <div class="form-group" style="flex:2">
              <label class="form-label">Cidade</label>
              <input type="text" class="form-input" id="cfg-cidade" value="${Utils.escapeHtml(r.cidade || '')}" placeholder="São Paulo">
            </div>
            <div class="form-group">
              <label class="form-label">Estado</label>
              <input type="text" class="form-input" id="cfg-estado" value="${Utils.escapeHtml(r.estado || '')}" placeholder="SP" maxlength="2">
            </div>
            <div class="form-group">
              <label class="form-label">CEP</label>
              <input type="text" class="form-input" id="cfg-cep" value="${Utils.escapeHtml(r.cep || '')}" placeholder="00000-000">
            </div>
          </div>
          <div style="margin-top:var(--sp-4)">
            <button class="btn btn-primary" id="btn-salvar-restaurante">Salvar Alterações</button>
          </div>
        </div>
      </div>
    `;
  },

  _renderMetas(cfg) {
    const m = cfg.metas || {};
    const t = cfg.taxas || {};
    const ifood = this._ifoodStatus;
    const feeCard = ifood
      ? `<div class="form-row">
          <div class="form-group"><label class="form-label">Comissão publicada do Plano Entrega</label><div class="form-input" aria-readonly="true">${Number(ifood.commissionPercent).toLocaleString('pt-BR')}%</div></div>
          <div class="form-group"><label class="form-label">Taxa publicada para pagamento via iFood</label><div class="form-input" aria-readonly="true">${Number(ifood.paymentFeePercent).toLocaleString('pt-BR')}%</div></div>
          <div class="form-group"><label class="form-label">Total usado na sugestão de preço</label><div class="form-input" aria-readonly="true">${Number(ifood.totalFeePercent).toLocaleString('pt-BR')}%</div></div>
        </div>
        <small style="color:var(--text-muted);font-size:var(--text-xs)">Referência pública: a <a href="https://parceiros.ifood.com.br/restaurante/planos-ifood" target="_blank" rel="noopener noreferrer">página de planos</a> informa 3,2%, enquanto a <a href="https://parceiros.ifood.com.br/restaurante/como-funciona/entregas" target="_blank" rel="noopener noreferrer">página de entregas</a> informa 3,5% para pagamento via iFood. O total configurado no VPS é o percentual que o ERP usa para sugerir preços; não inclui mensalidade. Confira seu contrato no Portal do Parceiro, pois ele prevalece.</small>`
      : `<p role="status" style="color:var(--text-muted)">${this._ifoodStatusUnavailable ? 'Não foi possível consultar as taxas configuradas no VPS. Recarregue a página para tentar novamente.' : 'As taxas do iFood aparecem quando o ERP está conectado ao VPS com acesso às configurações.'}</p>`;
    return `
      <div style="max-width:560px;display:flex;flex-direction:column;gap:var(--sp-4)">
        <div style="background:var(--bg-surface);border:1px solid var(--border-default);border-radius:var(--radius-lg);padding:var(--sp-6)">
          <h3 style="font-family:var(--font-display);letter-spacing:.04em;margin-bottom:var(--sp-5)">Metas Financeiras</h3>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">CMV Meta (%)</label>
              <input type="number" class="form-input" id="cfg-cmv-meta" value="${m.cmvMeta || 35}" min="1" max="100">
              <small style="color:var(--text-muted);font-size:var(--text-xs)">Alerta quando CMV superar este valor</small>
            </div>
            <div class="form-group">
              <label class="form-label">Margem Meta (%)</label>
              <input type="number" class="form-input" id="cfg-margem-meta" value="${m.margemMeta || 60}" min="1" max="100">
            </div>
            <div class="form-group">
              <label class="form-label">Ticket Médio Meta (R$)</label>
              <input type="number" class="form-input" id="cfg-ticket-meta" value="${m.ticketMedioMeta || 60}" min="1">
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Dias para cliente inativo</label>
            <input type="number" class="form-input" id="cfg-inativos-dias" value="${m.clientesInativosDias || 30}" min="1" style="max-width:120px">
            <small style="color:var(--text-muted);font-size:var(--text-xs)">Usado em Marketing → Inativos</small>
          </div>
        </div>

        <div style="background:var(--bg-surface);border:1px solid var(--border-default);border-radius:var(--radius-lg);padding:var(--sp-6)">
          <h3 style="font-family:var(--font-display);letter-spacing:.04em;margin-bottom:var(--sp-5)">Taxas do estabelecimento</h3>
          <div class="form-row">
            <div class="form-group"><label class="form-label">Taxa de Entrega Padrão (R$)</label><input type="number" class="form-input" id="cfg-taxa-entrega" value="${t.taxaEntregaPadrao || 5}" min="0" step="0.50"></div>
          </div>
          <h4 style="font-weight:700;margin:var(--sp-5) 0 var(--sp-3)">Referência de taxas iFood — Plano Entrega</h4>
          ${feeCard}
        </div>

        <button class="btn btn-primary" id="btn-salvar-metas">Salvar Metas</button>
      </div>
    `;
  },

  _renderEntrega(cfg) {
    const remoteZones = cfg['storefront.deliveryZones'];
    const f = remoteZones ? { padrao: remoteZones.defaultFee, zonas: remoteZones.zones || [] } : (cfg.frete || {});
    const zonas = f.zonas || [];
    const minimumOrder = Number(cfg['storefront.minimumOrder'] ?? 20);
    const estimateSettings = {...cfg,frete:{...(cfg.frete||{}),zonas}};
    const estimatedAllocation = Utils.deliveryAllocationEstimate(estimateSettings);
    const savedAllocation = cfg['pricing.deliveryAllocationPercent'];
    const allocation = savedAllocation ?? estimatedAllocation ?? '';
    const averageCost = zonas.map(zone=>Number(zone.valor)).filter(value=>Number.isFinite(value)&&value>=0);
    const averageCostLabel = averageCost.length
      ? Utils.currency(averageCost.reduce((sum,value)=>sum+value,0)/averageCost.length)
      : 'sem valores de custo nas zonas';
    return `
      <div style="max-width:560px;display:flex;flex-direction:column;gap:var(--sp-4)">
        <div style="background:var(--bg-surface);border:1px solid var(--border-default);border-radius:var(--radius-lg);padding:var(--sp-6)">
          <h3 style="font-family:var(--font-display);letter-spacing:.04em;margin-bottom:var(--sp-5)">Áreas de entrega</h3>
          <div class="form-group" style="padding:var(--sp-4);border:1px solid var(--border-color);border-radius:var(--radius-md);margin-bottom:var(--sp-5)">
            <label class="form-label" for="cfg-rateio-entrega">Rateio estimado de entrega no preço comum (%)</label>
            <input type="number" class="form-input" id="cfg-rateio-entrega" value="${allocation}" min="0" max="90" step="0.1" required style="max-width:180px">
            <small style="display:block;color:var(--text-muted);font-size:var(--text-xs);margin-top:8px">Estimativa inicial: média simples dos custos por zona (${averageCostLabel}) ÷ pedido mínimo (${Utils.currency(minimumOrder)}) × 50% de vendas em entrega. ${estimatedAllocation == null ? 'Preencha custos estimados nas zonas para calcular uma sugestão.' : `Sugestão inicial: ${estimatedAllocation}%.`} ${savedAllocation == null ? 'É uma hipótese provisória sem histórico; confirme e salve o percentual.' : 'Percentual salvo; revise quando houver dados reais.'}</small>
            <small style="display:block;color:var(--text-muted);font-size:var(--text-xs);margin-top:8px">Entra apenas no cálculo do preço sugerido do cardápio, igual para retirada e entrega. Não aparece como taxa no checkout e não altera diretamente preços já cadastrados. O preço do iFood continua separado.</small>
          </div>
          <div class="form-group" style="margin-bottom:var(--sp-5)">
            <label class="form-label" for="cfg-taxa-pagamento">Taxa estimada de pagamento no preço comum (%)</label>
            <input type="number" class="form-input" id="cfg-taxa-pagamento" value="${Utils.paymentFeePercent(cfg)}" min="0" max="99.99" step="0.01" required style="max-width:180px">
            <small style="display:block;color:var(--text-muted);margin-top:8px">Taxa provisória de 4,91%. Ajuste conforme as condições contratadas. Usada na sugestão de preço e na margem do preço comum.</small>
          </div>
          <div class="form-group" style="margin-bottom:var(--sp-5)">
            <label class="form-label" for="cfg-taxa-entrega-cliente">Taxa de entrega cobrada do cliente (R$)</label>
            <input type="number" class="form-input" id="cfg-taxa-entrega-cliente" value="${remoteZones?.customerFee ?? 7.9}" min="0" step="0.10" required style="max-width:160px">
            <small style="display:block;color:var(--text-muted);font-size:var(--text-xs);margin-top:8px">Cobrada no checkout de entrega do site; retirada sem taxa. Padrão R$ 7,90.</small>
          </div>
          <div class="form-group" style="margin-bottom:var(--sp-5)">
            <label class="form-label" for="cfg-frete-gratis-acima">Frete grátis a partir de (subtotal R$)</label>
            <input type="number" class="form-input" id="cfg-frete-gratis-acima" value="${remoteZones?.freeAbove ?? 59.9}" min="0.01" step="0.10" required style="max-width:160px">
            <small style="display:block;color:var(--text-muted);font-size:var(--text-xs);margin-top:8px">Pedidos de entrega com subtotal igual ou acima deste valor não pagam taxa. Padrão R$ 59,90.</small>
          </div>
          <div class="form-group">
            <label class="form-label">Referência de custo padrão (uso interno, R$)</label>
            <input type="number" class="form-input" id="cfg-frete-padrao" value="${f.padrao ?? ''}" min="0" step="0.50" style="max-width:160px">
            <small style="color:var(--text-muted);font-size:var(--text-xs)">Não será cobrado do cliente. Deixe em branco para atender somente os CEPs das zonas cadastradas.</small>
          </div>

          <h4 style="font-weight:700;margin:var(--sp-5) 0 var(--sp-3)">Zonas de Entrega por CEP</h4>
          <p style="font-size:var(--text-sm);color:var(--text-muted);margin-bottom:var(--sp-4)">
            Cadastre as regiões atendidas e uma referência interna de custo. O cliente paga a taxa de entrega definida abaixo.
          </p>
          <div id="cfg-zonas-list" style="display:flex;flex-direction:column;gap:var(--sp-2);margin-bottom:var(--sp-3)">
            ${zonas.length ? zonas.map((z, i) => `
              <div class="zona-row" style="display:flex;align-items:center;gap:var(--sp-2)">
                <input type="text" class="form-input zona-nome" placeholder="Nome da zona" value="${Utils.escapeHtml(z.nome || '')}" style="flex:2">
                <input type="text" class="form-input zona-prefixo" placeholder="Prefixo CEP (ex: 0410)" value="${Utils.escapeHtml(z.prefixo || '')}" style="flex:2" maxlength="8">
                <input type="number" class="form-input zona-valor" placeholder="Custo ref. R$" aria-label="Custo estimado interno da zona (não cobrado do cliente)" value="${z.valor ?? ''}" min="0" step="0.50" style="flex:1">
                <button type="button" class="btn btn-ghost btn-rm-zona" style="color:var(--color-danger);flex-shrink:0">✕</button>
              </div>
            `).join('') : '<p style="font-size:var(--text-sm);color:var(--text-muted)">Nenhuma zona configurada.</p>'}
          </div>
          <button type="button" class="btn btn-ghost" id="btn-add-zona" style="font-size:var(--text-sm)">+ Adicionar Zona</button>
        </div>
        <button class="btn btn-primary" id="btn-salvar-entrega">Salvar Entrega</button>
      </div>
    `;
  },

  async _salvarEntrega() {
    const cfg   = Stores.config.get();
    const zonas = [];
    document.querySelectorAll('#cfg-zonas-list .zona-row').forEach(row => {
      const nome     = row.querySelector('.zona-nome')?.value?.trim()    || '';
      const prefixo  = row.querySelector('.zona-prefixo')?.value?.trim() || '';
      const valor    = parseFloat(row.querySelector('.zona-valor')?.value  || 0);
      if (prefixo) zonas.push({ nome, prefixo, valor: isNaN(valor) ? 0 : valor });
    });
    const defaultValue = document.getElementById('cfg-frete-padrao')?.value?.trim();
    const rateioValue = document.getElementById('cfg-rateio-entrega')?.value?.trim();
    const deliveryAllocationPercent = Number(rateioValue);
    const paymentFeeValue = document.getElementById('cfg-taxa-pagamento')?.value?.trim();
    const paymentFeePercent = Number(paymentFeeValue);
    const customerFeeValue = Number(document.getElementById('cfg-taxa-entrega-cliente')?.value);
    if (!Number.isFinite(customerFeeValue) || customerFeeValue < 0) throw new Error('Informe uma taxa de entrega do cliente válida.');
    const freeAboveValue = Number(document.getElementById('cfg-frete-gratis-acima')?.value);
    if (!Number.isFinite(freeAboveValue) || freeAboveValue <= 0) throw new Error('Informe um valor válido para frete grátis.');
    const deliveryZones = { defaultFee: defaultValue === '' ? null : parseFloat(defaultValue), customerFee: customerFeeValue, freeAbove: freeAboveValue, zones: zonas };
    cfg.frete = { padrao: deliveryZones.defaultFee, zonas };
    if (zonas.some(z=>!/^\d{1,8}$/.test(z.prefixo)||!Number.isFinite(z.valor)||z.valor<0)) throw new Error('Revise os prefixos e valores das zonas.');
    if (rateioValue === '' || !Number.isFinite(deliveryAllocationPercent) || deliveryAllocationPercent < 0 || deliveryAllocationPercent > 90) throw new Error('Informe um rateio de entrega entre 0% e 90%.');
    if (!paymentFeeValue || !Number.isFinite(paymentFeePercent) || paymentFeePercent < 0 || paymentFeePercent >= 100) throw new Error('Informe uma taxa de pagamento entre 0% e 99,99%.');
    await this._persist({...cfg,'storefront.deliveryZones':deliveryZones,'pricing.deliveryAllocationPercent':deliveryAllocationPercent,'pricing.paymentFeePercent':paymentFeePercent});
    UI.toast('Taxa, custos de entrega e rateio salvos.', 'success');
  },

  _adicionarZona() {
    const list = document.getElementById('cfg-zonas-list');
    if (!list) return;
    const pEl = list.querySelector('p');
    if (pEl) pEl.remove();
    const div = document.createElement('div');
    div.className = 'zona-row';
    div.style.cssText = 'display:flex;align-items:center;gap:var(--sp-2)';
    div.innerHTML = `
      <input type="text" class="form-input zona-nome" placeholder="Nome da zona" style="flex:2">
      <input type="text" class="form-input zona-prefixo" placeholder="Prefixo CEP (ex: 0410)" style="flex:2" maxlength="8">
      <input type="number" class="form-input zona-valor" placeholder="R$" min="0" step="0.50" style="flex:1">
      <button type="button" class="btn btn-ghost btn-rm-zona" style="color:var(--color-danger);flex-shrink:0">✕</button>
    `;
    list.appendChild(div);
  },

  _renderHorario(cfg) {
    const h   = cfg.horario || {};
    const dias = [
      { key: 'segunda', label: 'Segunda-feira' },
      { key: 'terca',   label: 'Terça-feira'   },
      { key: 'quarta',  label: 'Quarta-feira'   },
      { key: 'quinta',  label: 'Quinta-feira'   },
      { key: 'sexta',   label: 'Sexta-feira'    },
      { key: 'sabado',  label: 'Sábado'         },
      { key: 'domingo', label: 'Domingo'        },
    ];
    return `
      <div style="max-width:480px">
        <div style="background:var(--bg-surface);border:1px solid var(--border-default);border-radius:var(--radius-lg);padding:var(--sp-6)">
          <h3 style="font-family:var(--font-display);letter-spacing:.04em;margin-bottom:var(--sp-5)">Horário de Funcionamento</h3>
          ${dias.map(d => `
            <div style="display:flex;align-items:center;gap:var(--sp-4);margin-bottom:var(--sp-3)">
              <span style="width:130px;font-size:var(--text-sm);color:var(--text-secondary)">${d.label}</span>
              <input type="text" class="form-input" id="cfg-hr-${d.key}" value="${Utils.escapeHtml(h[d.key] || 'Fechado')}" placeholder="18:00 – 23:00 ou Fechado">
            </div>
          `).join('')}
          <button class="btn btn-primary" id="btn-salvar-horario" style="margin-top:var(--sp-2)">Salvar Horário</button>
        </div>
      </div>
    `;
  },

  _renderIntegracoes(cfg) {
    const int = cfg.integracoes || {};
    const integracoes = [
      { key: 'whatsapp',  icon: '💬', nome: 'WhatsApp Business API', desc: 'Receber pedidos e enviar atualizações automáticas via WhatsApp.', status: int.whatsapp },
      { key: 'pix',       icon: '💳', nome: 'PIX / Mercado Pago',    desc: 'Gerar cobranças PIX e confirmar pagamentos automaticamente.', status: int.pix },
      { key: 'impressora',icon: '🖨', nome: 'Impressora Térmica',    desc: 'Imprimir comandas na cozinha via PrinterService.', status: int.impressora },
      { key: 'ifood',     icon: '🛵', nome: 'iFood',                 desc: 'Receber pedidos do iFood diretamente no sistema.', status: int.ifood },
      { key: 'ocr',       icon: '🔍', nome: 'OCR / Leitura de NF-e', desc: 'Ler XML de NF-e e cupons fiscais automaticamente.', status: int.ocr },
    ];

    return `
      <div style="max-width:600px">
        <p style="color:var(--text-muted);font-size:var(--text-sm);margin-bottom:var(--sp-5)">
          Situação informada pelo servidor. Um botão não configura credenciais nem comprova uma integração. Teste o fluxo antes de liberar aos clientes.
        </p>
        <div style="display:flex;flex-direction:column;gap:var(--sp-3)">
          ${integracoes.map(i => `
            <div style="background:var(--bg-surface);border:1px solid var(--border-default);border-radius:var(--radius-lg);padding:var(--sp-4) var(--sp-5);display:flex;align-items:center;gap:var(--sp-4)">
              <span style="font-size:28px">${i.icon}</span>
              <div style="flex:1">
                <div style="font-weight:700">${i.nome}</div>
                <div style="font-size:var(--text-sm);color:var(--text-muted)">${i.desc}</div>
              </div>
              <span style="font-size:var(--text-sm);max-width:220px">${Utils.escapeHtml(this._integrationStatus?.[i.key]||'Situação não consultada')}</span>
            </div>
          `).join('')}
        </div>
        <p style="margin-top:var(--sp-5);font-size:var(--text-sm);color:var(--text-muted)">
          Para ativar uma integração, entre em contato com o suporte técnico ou configure via API.
        </p>
      </div>
    `;
  },

  _renderSeguranca() {
    if(API.isServerMode())return `<section style="max-width:680px"><h3>Segurança e liberação</h3><p>ERP conectado ao PostgreSQL do servidor, com login individual e permissões por função. Os dados operacionais não ficam limitados a este navegador.</p><p>A publicação do código não comprova a prontidão comercial. Antes de divulgar o link, valide:</p><ul><li>HTTPS, domínio e acesso de clientes.</li><li>Estoque físico, fichas, preços e área de entrega.</li><li>Mercado Pago em produção e recebimento conciliado.</li><li>Entrega de e-mails de autenticação.</li><li>Backup externo e restauração testada.</li><li>Política de privacidade e dados de clientes.</li></ul><p>Modo sem estoque: <strong>${this._storefront?.['storefront.allowOrdersWithoutStockForTesting']?'ATIVO — somente testes':'Desativado'}</strong>.</p><p>E-mail: ${Utils.escapeHtml(this._integrationStatus?.email||'Situação não consultada')}.</p><p>Armazenamento: PostgreSQL · versão da interface v0.6.0.</p></section>`;
    return `
      <div style="max-width:620px">
        <div style="background:var(--bg-surface);border:1px solid var(--color-warning);border-radius:var(--radius-lg);padding:var(--sp-6)">
          <h3 style="font-family:var(--font-display);letter-spacing:.04em;margin-bottom:var(--sp-3)">Segurança antes do uso online</h3>
          <p style="color:var(--text-muted);line-height:1.6;margin-bottom:var(--sp-4)">
            Esta versão salva os dados somente neste navegador e ainda não possui login real, banco de dados central nem backup automático. Use para configuração e testes; antes da operação diária, conecte um backend seguro.
          </p>
          <div style="display:flex;flex-direction:column;gap:8px;font-size:var(--text-sm)">
            <div>○ Login individual e controle de acesso</div>
            <div>○ Banco de dados PostgreSQL no servidor</div>
            <div>○ HTTPS e domínio próprio</div>
            <div>○ Backup automático e teste de restauração</div>
            <div>○ Política de privacidade e tratamento de dados de clientes</div>
          </div>
          <a class="btn btn-primary" href="migracao.html" style="margin-top:var(--sp-4)">Abrir assistente de migração</a>
        </div>

        <div style="background:var(--bg-surface);border:1px solid var(--border-default);border-radius:var(--radius-lg);padding:var(--sp-5);margin-top:var(--sp-4)">
          <h4 style="font-weight:700;margin-bottom:var(--sp-3)">Dados do Sistema</h4>
          <div style="font-size:var(--text-sm);color:var(--text-muted);display:flex;flex-direction:column;gap:6px">
            <div>Versão: <strong>v0.4.0</strong></div>
            <div>Armazenamento atual: <strong>somente neste navegador</strong></div>
            <div>Status: <strong>configuração inicial</strong></div>
          </div>
          <button class="btn btn-ghost" id="btn-reset-dados" style="margin-top:var(--sp-4);color:var(--color-danger);font-size:var(--text-sm)">
            ⚠ Apagar todos os dados locais
          </button>
        </div>
      </div>
    `;
  },

  _bindEvents() {
    const el = document.getElementById('config-content');
    if (!el || this._eventsBound) return;
    this._eventsBound = true;

    el.addEventListener('submit', e => {
      if (e.target.id !== 'cfg-storefront') return;
      e.preventDefault();
      this._saveStorefront(e.target);
    });

    const saveDraft = e => { const form = e.target.closest('#cfg-storefront'); if (form) this._captureStorefrontDraft(form); };
    el.addEventListener('input', saveDraft);
    el.addEventListener('change', saveDraft);

    el.addEventListener('click', async e => {
      const save=e.target.closest('#btn-salvar-restaurante,#btn-salvar-metas,#btn-salvar-entrega,#btn-salvar-horario');
      if(save){
        if(save.disabled)return;
        save.disabled=true;
        try{const action={'btn-salvar-restaurante':'_salvarRestaurante','btn-salvar-metas':'_salvarMetas','btn-salvar-entrega':'_salvarEntrega','btn-salvar-horario':'_salvarHorario'}[save.id];await this[action]();}
        catch{UI.toast('Não foi possível salvar no servidor. Confira os dados e tente novamente.','danger');}
        finally{save.disabled=false;}
        return;
      }
      if (e.target.closest('#cfg-discard-draft')) { localStorage.removeItem(this._storefrontDraftKey); this._render(); return; }
      const testModeToggle = e.target.closest('#cfg-test-mode-toggle');
      if (testModeToggle) { await this._setStorefrontTestMode(testModeToggle); return; }
      const tab = e.target.closest('[data-cfg-tab]');
      if (tab) { this._tab = tab.dataset.cfgTab; this._render(); this._bindEvents(); return; }

      if (e.target.closest('#btn-salvar-restaurante')) { this._salvarRestaurante(); return; }
      if (e.target.closest('#btn-salvar-metas'))       { this._salvarMetas(); return; }
      if (e.target.closest('#btn-salvar-entrega'))     { this._salvarEntrega(); return; }
      if (e.target.closest('#btn-add-zona'))           { this._adicionarZona(); return; }
      if (e.target.closest('.btn-rm-zona'))            { e.target.closest('.zona-row').remove(); return; }
      if (e.target.closest('#btn-salvar-horario'))     { this._salvarHorario(); return; }
      if (e.target.closest('#btn-reset-dados')) {
        if (!confirm('ATENÇÃO: Todos os dados deste navegador serão apagados. Esta ação é irreversível. Confirmar?')) return;
        ['distrito-os-v5','distrito-produtos-v1','distrito-ingredientes-v1','distrito-fichas-v1','distrito-pedidos-v1','distrito-clientes-v1','distrito-fornecedores-v1','distrito-compras-v1','distrito-movimentacoes-v1','distrito-cupons-v1','distrito-documentos-v1','distrito-config-v1'].forEach(k => localStorage.removeItem(k));
        UI.toast('Dados resetados. Recarregando…', 'success');
        setTimeout(() => location.reload(), 1500);
        return;
      }
    });

    // Integrations toggles
    el.addEventListener('change', e => {
      const toggle = e.target.closest('.cfg-int-toggle');
      if (toggle) {
        const cfg = Stores.config.get();
        if (!cfg.integracoes) cfg.integracoes = {};
        cfg.integracoes[toggle.dataset.cfgInt] = e.target.checked;
        this._persist(cfg);
        UI.toast(`Integração ${e.target.checked ? 'ativada' : 'desativada'}.`, 'success');
        this._render();
        this._bindEvents();
      }
    });
  },

  async _salvarRestaurante() {
    const cfg = Stores.config.get();
    cfg.restaurante = {
      nome:     document.getElementById('cfg-nome')?.value?.trim()   || '',
      cnpj:     document.getElementById('cfg-cnpj')?.value?.trim()   || '',
      telefone: document.getElementById('cfg-tel')?.value?.trim()    || '',
      email:    document.getElementById('cfg-email')?.value?.trim()  || '',
      endereco: document.getElementById('cfg-end')?.value?.trim()    || '',
      cidade:   document.getElementById('cfg-cidade')?.value?.trim() || '',
      estado:   document.getElementById('cfg-estado')?.value?.trim() || '',
      cep:      document.getElementById('cfg-cep')?.value?.trim()    || '',
    };
    await this._persist(cfg);
    UI.toast('Dados do restaurante salvos.', 'success');
  },

  async _salvarMetas() {
    const cfg = Stores.config.get();
    cfg.metas = {
      cmvMeta:              parseFloat(document.getElementById('cfg-cmv-meta')?.value || 35),
      margemMeta:           parseFloat(document.getElementById('cfg-margem-meta')?.value || 60),
      ticketMedioMeta:      parseFloat(document.getElementById('cfg-ticket-meta')?.value || 60),
      clientesInativosDias: parseInt(document.getElementById('cfg-inativos-dias')?.value || 30),
    };
    cfg.taxas = {
      ...(cfg.taxas || {}),
      taxaEntregaPadrao: parseFloat(document.getElementById('cfg-taxa-entrega')?.value || 5),
    };
    await this._persist(cfg);
    UI.toast('Metas e taxas salvas.', 'success');
  },

  async _salvarHorario() {
    const cfg  = Stores.config.get();
    const dias = ['segunda','terca','quarta','quinta','sexta','sabado','domingo'];
    cfg.horario = {};
    for (const d of dias) {
      cfg.horario[d] = document.getElementById(`cfg-hr-${d}`)?.value?.trim() || 'Fechado';
    }
    await this._persist(cfg);
    UI.toast('Horário salvo.', 'success');
  },
};
