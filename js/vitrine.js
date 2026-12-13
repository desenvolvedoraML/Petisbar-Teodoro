const root = new URL('../', import.meta.url);
const page = document.body.dataset.vitrine;
const table = new URLSearchParams(location.search).get('mesa')?.trim().slice(0, 20);
export const formatMoney = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format;

export function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function appUrl(path) {
  const url = new URL(path, root);
  if (table && url.origin === root.origin) url.searchParams.set('mesa', table);
  return url;
}

export function apiUrl(path) {
  const apiRoot = location.hostname.endsWith('github.io') ? 'https://177-153-67-250.nip.io/' : root;
  return new URL('api/v1' + path, apiRoot);
}

export async function get(path) {
  const response = await fetch(apiUrl(path), {
    headers: { Accept: 'application/json' },
    credentials: 'include',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

function link(path, label, className) {
  const element = node('a', label, className);
  element.href = appUrl(path);
  return element;
}

function icon(name) {
  const element = node('span', name, 'vitrine-icon');
  element.setAttribute('aria-hidden', 'true');
  return element;
}

function showClosedNotice() {
  const key = 'petisbar.avisoLojaFechada';
  try { if (sessionStorage.getItem(key)) return; } catch {}
  const dialog = node('dialog', '', 'vitrine-closed-dialog');
  dialog.setAttribute('aria-labelledby', 'vitrine-closed-title');
  dialog.setAttribute('aria-describedby', 'vitrine-closed-message');
  const heading = node('h2', 'Que pena, estamos fechados agora!');
  heading.id = 'vitrine-closed-title';
  const message = node('p', 'Falta um pouquinho para você se deliciar com as nossas maravilhas. Enquanto isso, confira o cardápio e volte para pedir quando abrirmos.');
  message.id = 'vitrine-closed-message';
  const dismiss = node('button', 'Entendi', 'vitrine-button');
  dismiss.type = 'button';
  dismiss.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    try { sessionStorage.setItem(key, '1'); } catch {}
    dialog.remove();
  }, { once: true });
  dialog.append(heading, message, dismiss);
  document.body.append(dialog);
  dialog.showModal();
}

const privatePreview = location.pathname === '/api/v1/storefront-preview/cardapio';
if (page && !privatePreview) {
  const main = document.querySelector('main');
  main.id ||= 'conteudo';
  main.tabIndex = -1;
  const skip = node('a', 'Pular para o conteúdo', 'vitrine-skip');
  skip.href = '#' + main.id;
  const header = node('header', '', 'vitrine-header');
  const bar = node('div', '', 'vitrine-bar');
  const brand = link('index.html', '', 'vitrine-brand');
  const logo = node('img');
  logo.src = new URL('assets/petisbar-teodoro-logo.png', root);
  logo.alt = 'Petisbar Teodoro';
  logo.width = 52;
  logo.height = 52;
  brand.append(logo, node('span', 'Petisbar Teodoro'));
  const nav = node('nav', '', 'vitrine-nav');
  nav.setAttribute('aria-label', 'Navegação principal');
  for (const [key, label, symbol, path] of [
    ['inicio', 'Início', 'home', 'index.html'],
    ['cardapio', 'Cardápio', 'restaurant_menu', 'cardapio.html'],
    ['pedidos', 'Pedidos', 'receipt_long', 'pages/pedido.html'],
    ['diversao', 'Diversão', 'sports_esports', 'pages/diversao.html'],
    ['perfil', 'Perfil', 'person', 'pages/minha-conta.html'],
  ]) {
    const item = link(path, '', 'vitrine-nav-link');
    item.append(icon(symbol), node('span', label));
    if (page === key) item.setAttribute('aria-current', 'page');
    nav.append(item);
  }
  const contact = node('a', '', 'vitrine-contact');
  contact.target = '_blank';
  contact.rel = 'noopener noreferrer';
  contact.hidden = true;
  contact.append(icon('chat'), node('span', 'WhatsApp'));
  bar.append(brand, nav, contact);
  header.append(bar);
  document.body.prepend(skip, header);
  document.body.classList.add('vitrine-shell');
  document.querySelectorAll('[data-menu-link]').forEach(element => {
    element.href = appUrl('cardapio.html');
  });

  get('/public/storefront').then(({ data }) => {
    const phone = String(data.whatsapp || '').replace(/\D/g, '');
    if (/^[1-9]\d{9,14}$/.test(phone)) {
      contact.href = 'https://wa.me/' + phone;
      contact.hidden = false;
    }
    if (data.isOpen === false && data.allowOrdersWithoutStockForTesting !== true &&
        ['inicio', 'cardapio'].includes(page)) showClosedNotice();
    if (data.isOpen || data.allowOrdersWithoutStockForTesting) {
      try { sessionStorage.removeItem('petisbar.avisoLojaFechada'); } catch {}
    }
    const status = document.querySelector('#home-status');
    if (status) {
      status.textContent = data.allowOrdersWithoutStockForTesting ? 'Modo de teste' : data.isOpen ? 'Aberto agora' : 'Fechado agora';
      status.classList.toggle('is-open', data.isOpen);
    }
  }).catch(() => {
    const status = document.querySelector('#home-status');
    if (status) status.textContent = 'Horário indisponível no momento';
  });
}

function productPhoto(value, { allowCombo = false } = {}) {
  if (!value) return null;
  try {
    const url = new URL(String(value).replace(/^\.\.\//, './'), root);
    const comboAsset = allowCombo && /^\.\/assets\/combos\/[a-z0-9-]+\.webp$/.test(value);
    if (url.origin === root.origin && /\/assets\/(?!catalogo\/)/.test(url.pathname) && !comboAsset) return null;
    if (location.hostname.endsWith('github.io') && url.pathname.startsWith('/api/v1/')) return apiUrl(url.pathname.slice('/api/v1'.length) + url.search);
    if (url.protocol === 'https:' || url.origin === root.origin) return url;
  } catch {}
  return null;
}

function photoFor(product, options) {
  const url = productPhoto(product.photo_url, options);
  if (!url) return null;
  const photo = node('img');
  photo.src = url;
  photo.alt = product.name;
  photo.loading = 'lazy';
  photo.addEventListener('error', () => photo.remove());
  return photo;
}

function showOrder(order, url) {
  if (!order || ['Entregue', 'Concluído', 'Cancelado'].includes(order.status)) return false;
  document.querySelector('#home-order-status').textContent = 'Pedido #' + order.order_number + ' · ' + order.status;
  document.querySelector('#home-order-link').href = url;
  document.querySelector('#home-active').hidden = false;
  return true;
}

async function loadHomeOrder() {
  const tracking = appUrl('pages/pedido.html');
  const lastToken = localStorage.getItem('petisbar.lastTrackingToken');
  if (/^[a-f0-9]{32,128}$/i.test(lastToken || '')) {
    const order = await get('/public/orders/track/' + encodeURIComponent(lastToken)).catch(() => null);
    if (showOrder(order?.data, tracking)) return;
  }
  const orders = await get('/customer/orders');
  const active = orders.data.find(order => !['Entregue', 'Concluído', 'Cancelado'].includes(order.status));
  if (!active) return;
  const url = appUrl('pages/minha-conta.html');
  url.searchParams.set('pedido', active.id);
  showOrder(active, url);
}

if (page === 'inicio') {
  const feedback = document.querySelector('#home-catalog-feedback');
  feedback.textContent = 'Carregando cardápio…';
  get('/public/catalog').then(({ data }) => {
    feedback.textContent = '';
    const categories = document.querySelector('#home-categories');
    const featured = document.querySelector('#home-featured');
    const categoryLabel = category => {
      if (/^batatas recheadas$/i.test(category)) return 'Batatas Recheadas';
      if (category === 'Açaí') return 'Batidinha de Açaí';
      if (['Drinks', 'Cervejas'].includes(category)) return 'Drinks e Cervejas';
      if (['Refrigerantes', 'Águas', 'Energéticos', 'Bebidas'].includes(category)) return 'Bebidas não Alcoólicas';
      return category;
    };
    const groups = [...new Set(data.map(product => categoryLabel(product.category)).filter(Boolean))];
    const order = ['Batatas Recheadas', 'Petiscos', 'Batidinha de Açaí'];
    const orderedGroups = [...order.filter(group => groups.includes(group)), ...groups.filter(group => !order.includes(group))];
    const chips = categories.querySelector('.vitrine-chips');
    for (const category of orderedGroups) {
      chips.append(link('cardapio.html?categoria=' + encodeURIComponent(category), category));
    }
    categories.hidden = !groups.length;
    const available = data.filter(product => product.current_stock == null || Number(product.current_stock) > 0);
    const choices = orderedGroups.map(group => available.find(product => categoryLabel(product.category) === group)).filter(Boolean);
    const hero = document.querySelector('#home-hero-photo');
    const heroPhotos = ['Batatas Recheadas', 'Batidinha de Açaí']
      .map(category => [...available, ...data].find(product =>
        categoryLabel(product.category) === category && productPhoto(product.photo_url)
      ))
      .filter(Boolean)
      .map(product => ({ src: productPhoto(product.photo_url), alt: product.name }));
    if (heroPhotos.length) {
      let activeHeroPhoto = 0;
      const showHeroPhoto = index => {
        const photo = heroPhotos[index];
        hero.classList.add('is-changing');
        window.setTimeout(() => {
          hero.src = photo.src;
          hero.alt = photo.alt;
          hero.classList.add('is-product');
          hero.classList.remove('is-changing');
        }, 220);
      };
      hero.addEventListener('error', () => {
        hero.src = new URL('assets/petisbar-teodoro-logo.jpg', root);
        hero.alt = 'Petisbar Teodoro';
        hero.classList.remove('is-product', 'is-changing');
      }, { once: true });
      showHeroPhoto(activeHeroPhoto);
      if (heroPhotos.length > 1) {
        window.setInterval(() => {
          activeHeroPhoto = (activeHeroPhoto + 1) % heroPhotos.length;
          showHeroPhoto(activeHeroPhoto);
        }, 5000);
      }
    }
    const fallback = orderedGroups.map(group => data.find(product => categoryLabel(product.category) === group));
    const selections = [...new Set([...choices, ...fallback])].filter(Boolean).slice(0, 4);
    for (const product of selections) {
      const card = link('cardapio.html?busca=' + encodeURIComponent(product.name), '', 'vitrine-card');
      const photo = photoFor(product);
      if (photo) {
        if (photo.src.includes('/assets/catalogo/')) photo.classList.add('catalog-reference-photo');
        card.append(photo);
      }
      card.append(node('strong', product.name));
      if (photo?.classList.contains('catalog-reference-photo')) card.append(node('span', 'Foto ilustrativa'));
      if (product.sale_price != null && Number.isFinite(Number(product.sale_price))) {
        card.append(node('span', formatMoney(Number(product.sale_price))));
      }
      featured.querySelector('.vitrine-cards').append(card);
    }
    featured.hidden = !selections.length;
    if (!data.length) feedback.textContent = 'Nenhum produto no cardápio neste momento.';
  }).catch(() => { feedback.textContent = 'Cardápio indisponível no momento.'; });

  get('/public/promotions').then(({ data }) => {
    const section = document.querySelector('#home-promotions');
    const mode = table ? 'retirada' : sessionStorage.getItem('petisbar.fulfillmentType');
    const offers = data.filter(offer => !offer.fulfillment_type || offer.fulfillment_type === 'all' || offer.fulfillment_type === mode).slice(0, 4);
    for (const offer of offers) {
      const card = link('cardapio.html#combo-catalog', '', 'vitrine-card');
      const photo = photoFor(offer, { allowCombo: true });
      if (photo) {
        photo.classList.add('vitrine-combo-photo');
        photo.alt = ''; // The card has an adjacent heading with the combo name.
        card.append(photo);
      }
      card.append(node('strong', offer.name));
      if (photo) card.append(node('span', 'Foto ilustrativa'));
      if (offer.description) card.append(node('span', offer.description));
      section.querySelector('.vitrine-cards').append(card);
    }
    section.hidden = !offers.length;
  }).catch(() => {});
  get('/customer/auth/me').then(({ customer }) => {
    const name = customer?.display_name || customer?.name;
    if (name) document.querySelector('#home-greeting').textContent = 'Olá, ' + name.split(' ')[0];
  }).catch(() => {});
  loadHomeOrder().catch(() => {});
}
