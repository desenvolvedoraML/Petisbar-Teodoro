/* ============================================================
   Petisbar Teodoro — UI
   Carregamento de componentes, notificações, modal.
   Nunca contém regras de negócio — só apresentação.
   ============================================================ */

const UI = {
  /* ── Component Loader ────────────────────────────────────────── */

  // Detecta o prefixo correto de acordo com a profundidade da página
  _componentBase() {
    // Funciona tanto no subdiretório do GitHub Pages quanto em domínio próprio.
    return window.location.pathname.includes('/pages/') ? '../' : './';
  },

  async loadComponent(slotId, componentPath) {
    const el = document.getElementById(slotId);
    if (!el) return;
    try {
      const base = this._componentBase();
      const res  = await fetch(`${base}${componentPath}`);
      if (!res.ok) throw new Error(`HTTP ${res.status} — ${componentPath}`);
      el.innerHTML = await res.text();
    } catch (err) {
      console.error('[UI] loadComponent:', err);
    }
  },

  async loadSidebar() {
    await this.loadComponent('sidebar-slot', 'components/sidebar.html');
  },

  async loadHeader() {
    await this.loadComponent('header-slot', 'components/header.html');
  },

  initResponsiveNavigation() {
    const toggle = document.getElementById('mobile-menu-toggle');
    const sidebarSlot = document.getElementById('sidebar-slot');
    if (!toggle || !sidebarSlot) return;

    let backdrop = document.getElementById('sidebar-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('button');
      backdrop.id = 'sidebar-backdrop';
      backdrop.className = 'sidebar-backdrop';
      backdrop.type = 'button';
      backdrop.setAttribute('aria-label', 'Fechar menu');
      document.body.appendChild(backdrop);
    }

    const setOpen = (open) => {
      document.body.classList.toggle('mobile-menu-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
    };

    toggle.addEventListener('click', () => setOpen(!document.body.classList.contains('mobile-menu-open')));
    backdrop.addEventListener('click', () => setOpen(false));
    sidebarSlot.addEventListener('click', (event) => {
      if (event.target.closest('.nav-item')) setOpen(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') setOpen(false);
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 768) setOpen(false);
    });
  },

  /* ── Navigation ──────────────────────────────────────────────── */

  setActiveNav(page) {
    document.querySelectorAll('.nav-item[data-page]').forEach(el => {
      el.classList.toggle('active', el.dataset.page === page);
    });
  },

  initFunctionSearch() {
    const form = document.getElementById('header-search');
    const links = document.querySelectorAll('.sidebar-nav a.nav-item[href]');
    if (!form || !links.length) return;

    const input = form.querySelector('input');
    const results = form.querySelector('.header-search__results');
    const status = results.querySelector('[role="status"]');
    const list = results.querySelector('ul');
    const normalize = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
    const entries = Array.from(links, link => {
      const label = link.title || link.textContent.trim();
      return { label, href: link.href, searchText: normalize(label) };
    });

    const render = () => {
      const query = normalize(input.value.trim());
      results.hidden = !query;
      list.replaceChildren();
      if (!query) {
        status.textContent = '';
        return;
      }

      const terms = query.split(/\s+/);
      const matches = entries.filter(entry => terms.every(term => entry.searchText.includes(term)));
      for (const { label, href } of matches) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.textContent = label;
        link.href = href;
        item.append(link);
        list.append(item);
      }
      status.textContent = matches.length ? '' : 'Nenhuma função encontrada.';
    };

    input.addEventListener('input', render);
    input.addEventListener('focus', render);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!results.hidden) list.querySelector('a')?.click();
    });
    form.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !results.hidden) {
        event.preventDefault();
        input.focus();
        results.hidden = true;
      }
      if (event.key === 'ArrowDown' && event.target === input && !results.hidden) {
        const firstLink = list.querySelector('a');
        if (!firstLink) return;
        event.preventDefault();
        firstLink.focus();
      }
    });
    form.addEventListener('focusout', event => {
      if (!form.contains(event.relatedTarget)) results.hidden = true;
    });
    form.hidden = false;
  },

  setHeaderTitle(title) {
    const el = document.getElementById('header-title');
    if (el) el.textContent = title;
  },

  setHeaderDate() {
    const el = document.getElementById('header-date');
    if (el) el.textContent = Utils.fullDate();
  },

  setUserInfo(name = 'Administrador', role = '') {
    const initEl = document.getElementById('user-initials');
    const nameEl = document.getElementById('user-name');
    const roleEl = document.getElementById('user-role');
    if (initEl) initEl.textContent = Utils.initials(name);
    if (nameEl) nameEl.textContent = name;
    if (roleEl) roleEl.textContent = role || 'Usuário';
  },

  showTransitionNotice() {
    const main = document.getElementById('page-content');
    if (!main || document.getElementById('data-source-notice')) return;
    const notice = document.createElement('aside');
    notice.id = 'data-source-notice';
    notice.className = 'data-source-notice';
    notice.textContent = document.body.dataset.page === 'configuracoes'
      ? 'A aba Cardápio online salva no VPS. As demais configurações ainda estão em migração.'
      : document.body.dataset.page === 'marketing'
        ? 'Promoções e combos são salvos no ERP. Cupons e indicadores de clientes desta tela ainda usam dados locais.'
        : 'Tela em migração: os dados exibidos aqui ainda são locais e não representam a base oficial do servidor.';
    main.prepend(notice);
  },

  /* ── Toast Notifications ─────────────────────────────────────── */

  _toastContainer() {
    let el = document.getElementById('toast-container');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast-container';
      document.body.appendChild(el);
    }
    return el;
  },

  toast(message, type = 'success', duration = 3500) {
    const icons = {
      success: '✓',
      danger:  '✕',
      warning: '⚠',
      info:    'ℹ',
    };

    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;
    const icon = document.createElement('span'), text = document.createElement('span');
    icon.textContent = icons[type] || '•'; text.textContent = String(message ?? '');
    toast.append(icon, text);

    const container = this._toastContainer();
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(20px)';
      toast.style.transition = 'all 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, duration);
  },

  /* ── Modal ───────────────────────────────────────────────────── */

  _activeModal: null,

  openModal({ title, body, onConfirm, confirmLabel = 'Salvar', confirmClass = 'btn-primary', size = '' }) {
    this.closeModal();

    const sizeClass = size === 'wide' ? 'modal--wide' : size === 'small' ? 'modal--small' : '';

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal ${sizeClass}" role="dialog" aria-modal="true" aria-label="${Utils.escapeHtml(title)}">
        <div class="modal__header">
          <h2 class="modal__title">${Utils.escapeHtml(title)}</h2>
          <button class="modal__close" id="modal-close" aria-label="Fechar">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M18 6L6 18M6 6l12 12"/>
            </svg>
          </button>
        </div>
        <div class="modal__body" id="modal-body">
          ${body}
        </div>
        <div class="modal__footer">
          <button class="btn btn-ghost" id="modal-cancel">Cancelar</button>
          <button class="btn ${confirmClass}" id="modal-confirm">${confirmLabel}</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    this._activeModal = overlay;
    overlay.querySelectorAll('.form-group').forEach((group,index)=>{
      const label=group.querySelector('label.form-label'),field=group.querySelector('input:not([type="hidden"]),select,textarea');
      if(label&&field&&!label.htmlFor){if(!field.id)field.id=`modal-field-${index}`;label.htmlFor=field.id;}
    });
    overlay.querySelectorAll('form').forEach(form=>form.addEventListener('submit',e=>{e.preventDefault();overlay.querySelector('#modal-confirm').click();}));
    overlay.addEventListener('keydown',e=>{
      if(e.key!=='Tab')return;
      const fields=[...overlay.querySelectorAll('button,input,select,textarea,a[href]')].filter(x=>!x.disabled&&x.getClientRects().length);
      const first=fields[0],last=fields.at(-1);
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
    });

    // Focus trap
    const firstInput = overlay.querySelector('input, select, textarea');
    if (firstInput) setTimeout(() => firstInput.focus(), 50);

    // Close handlers
    overlay.querySelector('#modal-close').addEventListener('click', () => this.closeModal());
    overlay.querySelector('#modal-cancel').addEventListener('click', () => this.closeModal());
    overlay.addEventListener('click', e => { if (e.target === overlay) this.closeModal(); });

    // Confirm handler
    if (onConfirm) {
      overlay.querySelector('#modal-confirm').addEventListener('click', async () => {
        const button = overlay.querySelector('#modal-confirm');
        if (button.disabled) return;
        const form = overlay.querySelector('form');
        if (form && !form.reportValidity()) return;
        const data = form ? Object.fromEntries(new FormData(form)) : {};
        button.disabled = true;
        try { await onConfirm(data); }
        catch (error) { console.error('Falha ao salvar formulário', error); this.toast('Não foi possível salvar. Confira os dados e tente novamente.', 'danger'); }
        finally { if (button.isConnected) button.disabled = false; }
      });
    }

    // Escape key
    this._escHandler = e => { if (e.key === 'Escape') this.closeModal(); };
    document.addEventListener('keydown', this._escHandler);
  },

  closeModal() {
    if (this._activeModal) {
      this._activeModal.remove();
      this._activeModal = null;
    }
    if (this._escHandler) {
      document.removeEventListener('keydown', this._escHandler);
      this._escHandler = null;
    }
  },

  /* ── Loading ─────────────────────────────────────────────────── */

  setLoading(el, loading) {
    if (!el) return;
    if (loading) {
      el.dataset.originalText = el.textContent;
      el.textContent = '';
      el.classList.add('btn-loading');
      el.disabled = true;
    } else {
      el.textContent = el.dataset.originalText || el.textContent;
      el.classList.remove('btn-loading');
      el.disabled = false;
    }
  },
};
