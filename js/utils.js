/* ============================================================
   Petisbar Teodoro — Utilities
   Funções puras sem side-effects. Nunca acessa DOM, Storage ou API.
   ============================================================ */

const Utils = {
  /* ── Formatters ─────────────────────────────────────────────── */

  currency(value) {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    }).format(value || 0);
  },

  currencyCost(value) {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
    }).format(value || 0);
  },

  pct(ratio) {
    return `${Math.round((ratio || 0) * 100)}%`;
  },

  deliveryAllocationEstimate(settings = {}) {
    const zones = settings['storefront.deliveryZones']?.zones || settings.frete?.zonas || [];
    const costs = zones.map(zone => Number(zone?.valor)).filter(value => Number.isFinite(value) && value >= 0);
    const minimumOrder = Number(settings['storefront.minimumOrder'] ?? 20);
    if (!costs.length || !(minimumOrder > 0)) return null;
    const averageDeliveryCost = costs.reduce((sum, value) => sum + value, 0) / costs.length;
    // Sem histórico, presume metade das vendas em cada modalidade e usa o pedido mínimo como base conservadora.
    return Math.ceil((averageDeliveryCost / minimumOrder * 0.5) * 100);
  },

  deliveryAllocationPercent(settings = {}) {
    const configured = settings['pricing.deliveryAllocationPercent'];
    if (configured !== null && configured !== undefined && configured !== '' && Number.isFinite(Number(configured))) return Number(configured);
    return this.deliveryAllocationEstimate(settings) ?? 0;
  },

  paymentFeePercent(settings = {}) {
    const value = settings['pricing.paymentFeePercent'];
    if (value === null || value === undefined || value === '') return 4.91;
    const percent = Number(value);
    return Number.isFinite(percent) && percent >= 0 && percent < 100 ? percent : 4.91;
  },

  deliveryAllocationCost(salePrice, percent) {
    return Math.round((Number(salePrice) * Number(percent) / 100 + Number.EPSILON) * 100) / 100;
  },

  menuPriceForMargin(cost, targetMarginPercent, deliveryPercent) {
    const remaining = 1 - (Number(targetMarginPercent) + Number(deliveryPercent)) / 100;
    if (!(Number(cost) > 0) || !(remaining > 0)) return null;
    return Math.ceil((Number(cost) / remaining) * 100 - 1e-9) / 100;
  },

  number(value) {
    return new Intl.NumberFormat('pt-BR').format(value || 0);
  },

  /* ── Date Helpers ────────────────────────────────────────────── */

  // Returns "2026-07-09"
  today() {
    return new Date().toLocaleDateString('sv-SE',{timeZone:'America/Sao_Paulo'});
  },

  // Returns "2026-07"
  currentMonth() {
    return this.today().slice(0,7);
  },

  // "2026-07-09" → "09/07/2026"
  formatDate(iso) {
    if (!iso) return '—';
    const [y, m, d] = String(iso).slice(0,10).split('-');
    return `${d}/${m}/${y}`;
  },

  // "2026-07-09" → "09/07"
  formatShortDate(iso) {
    if (!iso) return '—';
    const [, m, d] = String(iso).slice(0,10).split('-');
    return `${d}/${m}`;
  },

  // Returns "14:32"
  timeNow() {
    return new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  },

  // Full locale date: "quarta-feira, 9 de julho de 2026"
  fullDate() {
    return new Date().toLocaleDateString('pt-BR', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });
  },

  /* ── ID Generation ───────────────────────────────────────────── */

  uid() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  },

  nextOrderId(orders = []) {
    if (!orders.length) return '#001';
    const nums = orders
      .map(o => parseInt((o.id || '').replace('#', ''), 10))
      .filter(n => !isNaN(n));
    const max = nums.length ? Math.max(...nums) : 0;
    return `#${String(max + 1).padStart(3, '0')}`;
  },

  /* ── String Helpers ─────────────────────────────────────────── */

  initials(name = '') {
    return name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map(w => w[0].toUpperCase())
      .join('');
  },

  capitalize(str = '') {
    return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
  },

  displayCategory(category = '') {
    const value = String(category ?? '').trim();
    if (value.toLocaleUpperCase('pt-BR') === 'BATATAS RECHEADAS') return 'Batatas Recheadas';
    return value;
  },

  /* ── Calculation Helpers ─────────────────────────────────────── */

  cmvPercent(cmvTotal, revenue) {
    if (!revenue) return 0;
    return Math.round((Math.abs(cmvTotal) / revenue) * 100);
  },

  marginPercent(profit, revenue) {
    if (!revenue) return 0;
    return Math.round((profit / revenue) * 100);
  },

  /* ── Security ───────────────────────────────────────────────── */

  escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;');
  },

  productPhoto(product, modifier = '') {
    const photo = typeof product?.foto === 'string' ? product.foto : '';
    const safeLocalPhoto = /^(?:(?:\.\.\/|\/)?assets\/products\/[a-z0-9._-]+|\/api\/v1\/public\/products\/[a-z0-9._%~-]+\/photo(?:\?v=[a-f0-9]{1,64})?)$/i.test(photo);
    const className = `product-photo-icon${modifier ? ` ${modifier}` : ''}`;
    const label = `Foto de ${this.escapeHtml(product?.nome || 'produto')}`;
    const content = safeLocalPhoto
      ? `<img src="${this.escapeHtml(photo)}" alt="${label}" loading="lazy">`
      : '<svg aria-hidden="true"><use href="#icon-product-photo"></use></svg>';

    return `<span class="${className}" title="${label}">${content}</span>`;
  },

  /* ── DOM Helpers ────────────────────────────────────────────── */

  qs(selector, root = document) {
    return root.querySelector(selector);
  },

  qsa(selector, root = document) {
    return [...root.querySelectorAll(selector)];
  },

  /* ── Debounce ────────────────────────────────────────────────── */

  debounce(fn, ms = 300) {
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
  },
};
