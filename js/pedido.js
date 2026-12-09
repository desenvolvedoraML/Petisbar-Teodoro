const origin = location.hostname?.endsWith('github.io') ? 'https://177-153-67-250.nip.io' : location.origin;
const api = path => `${origin}/api/v1${path}`;
const form = document.querySelector('#track-form');
const tokenInput = document.querySelector('#track-token');
const result = document.querySelector('#track-result');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dateTime = value => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '' : date.toLocaleString('pt-BR');
};
const render = data => {
  const fulfillment = { entrega: 'Entrega', retirada: 'Retirada', mesa: 'Mesa' };
  const facts = [
    ['Data do pedido', dateTime(data.created_at)],
    ['Total', currency.format(Number(data.total))],
    ['Pagamento', data.payment_method],
    ['Modalidade', fulfillment[data.fulfillment_type] || data.fulfillment_type],
    ['Previsão de entrega', dateTime(data.estimated_delivery_at)],
  ].filter(([, value]) => value);
  const items = data.items.map(item => `<li>${esc(Number(item.quantity).toLocaleString('pt-BR'))} × ${esc(item.name)}</li>`).join('');
  const timeline = data.history.map(item => `<li><strong>${esc(item.status)}</strong><time>${esc(dateTime(item.created_at))}</time></li>`).join('');
  result.classList.remove('hidden');
  result.innerHTML = `<h2>Pedido #${esc(data.order_number)}</h2>
    <p class="vitrine-status"><strong>${esc(data.status)}</strong></p>
    <dl class="vitrine-order-facts">${facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
    <h3>Itens do pedido</h3><ul>${items}</ul>
    <h3>Linha do tempo</h3>${timeline ? `<ol class="vitrine-timeline">${timeline}</ol>` : '<p>Nenhuma etapa disponível no histórico.</p>'}`;
};
const pix = Object.fromEntries(['panel','message','qr','code','code-label','copy','ticket','load'].map(key => [
  key, document.querySelector(key === 'panel' ? '#track-pix' : '#track-pix-' + key),
]));
const hide = element => element.classList.add('hidden');
const show = element => element.classList.remove('hidden');
const clearPix = () => {
  [pix.panel,pix.qr,pix['code-label'],pix.copy,pix.ticket,pix.load].forEach(hide);
  pix.qr.removeAttribute('src');
  pix.ticket.removeAttribute('href');
  pix.code.value = '';
  pix.load.disabled = false;
  pix.load.textContent = 'Mostrar Pix';
  pix.load.onclick = null;
  pix.copy.onclick = null;
  pix.message.textContent = '';
};
const pixStateMessage = {
  action: 'Use o Pix deste pedido sem precisar fazer outro.',
  paid: 'Pagamento confirmado.',
  confirming: 'Pagamento em confirmação. Consulte o pedido novamente em instantes.',
  unavailable: 'Este Pix não está mais disponível. Entre em contato com o Petisbar antes de fazer outro pedido.',
};
function renderPix(data, token, controller, isCurrent) {
  if (!Object.hasOwn(pixStateMessage,data.pixState)) return;
  show(pix.panel);
  pix.message.textContent = pixStateMessage[data.pixState];
  if (data.pixState !== 'action' || !data.id) return;
  show(pix.load);
  pix.load.onclick = async () => {
    if (!isCurrent() || pix.load.disabled) return;
    pix.load.disabled = true;
    pix.message.textContent = 'Carregando o Pix deste pedido…';
    try {
      const response = await fetch(api('/public/orders/' + encodeURIComponent(data.id) + '/pix'), {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({trackingToken: token}),
        cache: 'no-store',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(16000)]),
      });
      const body = await response.json();
      if (!isCurrent()) return;
      if (response.status === 404 || response.status === 409) {
        hide(pix.load);
        pix.message.textContent = 'Esse Pix não está disponível agora. Consulte o pedido novamente antes de pagar.';
        return;
      }
      if (!response.ok || !body.data) throw new Error('pix_unavailable');
      const payment = body.data;
      if (payment.state !== 'action' && Object.hasOwn(pixStateMessage,payment.state)) {
        hide(pix.load);
        pix.message.textContent = pixStateMessage[payment.state];
        return;
      }
      let visible = false;
      if (typeof payment.qrCodeBase64 === 'string' && /^[A-Za-z0-9+/=]+$/.test(payment.qrCodeBase64)) {
        pix.qr.src = 'data:image/png;base64,' + payment.qrCodeBase64;
        show(pix.qr);visible = true;
      }
      if (typeof payment.qrCode === 'string' && payment.qrCode.trim()) {
        pix.code.value = payment.qrCode;
        show(pix['code-label']);show(pix.copy);visible = true;
        pix.copy.onclick = async () => {
          try { await navigator.clipboard.writeText(pix.code.value); if (isCurrent()) pix.message.textContent = 'Código Pix copiado.'; }
          catch { if (isCurrent()) { pix.code.focus(); pix.code.select(); pix.message.textContent = 'Selecione e copie o código Pix.'; } }
        };
      }
      try {
        const url = new URL(payment.ticketUrl);
        if (url.protocol === 'https:') { pix.ticket.href = url.href; show(pix.ticket);visible = true; }
      } catch {}
      if (!visible) throw new Error('pix_unavailable');
      hide(pix.load);
      pix.message.textContent = 'Escaneie o QR Code ou copie o código Pix para pagar.';
    } catch {
      if (!isCurrent()) return;
      pix.message.textContent = 'Não foi possível carregar o Pix. Seu pedido continua registrado.';
      pix.load.textContent = 'Tentar de novo';
    } finally {
      if (isCurrent()) pix.load.disabled = false;
    }
  };
}
let activeRequest;
const consult = async () => {
  const token = tokenInput.value.trim();
  activeRequest?.abort();
  clearPix();
  if (!/^[a-f0-9]{32,128}$/i.test(token)) {
    result.classList.remove('hidden');
    result.textContent = 'Confira o código de acompanhamento e tente novamente.';
    return;
  }
  const controller = new AbortController();
  activeRequest = controller;
  const isCurrent = () => activeRequest === controller && tokenInput.value.trim() === token && !controller.signal.aborted;
  result.classList.remove('hidden');
  result.textContent = 'Consultando pedido…';
  try {
    const response = await fetch(api(`/public/orders/track/${encodeURIComponent(token)}`), {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
    });
    const body = await response.json();
    if (!isCurrent()) return;
    if (response.status === 404) {
      result.textContent = 'Não foi possível localizar este pedido. Confira o código e tente novamente.';
      return;
    }
    if (!response.ok) throw new Error('tracking_unavailable');
    render(body.data);
    renderPix(body.data, token, controller, isCurrent);
  } catch {
    if (isCurrent()) result.textContent = 'Não foi possível consultar agora. Tente novamente em instantes.';
  }
};
tokenInput.addEventListener('input', () => {
  activeRequest?.abort();
  clearPix();
  result.classList.add('hidden');
});
let stored;
try { stored = localStorage.getItem('petisbar.lastTrackingToken'); } catch {}
if (stored) { tokenInput.value = stored; consult(); }
form.addEventListener('submit', event => { event.preventDefault(); consult(); });
