const api = (path) => `${location.origin}${location.pathname.includes('/pages/') ? '/api/v1' : './api/v1'}${path}`;
const form = document.querySelector('#track-form');
const tokenInput = document.querySelector('#track-token');
const result = document.querySelector('#track-result');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const render = data => { result.classList.remove('hidden'); result.innerHTML = `<h2>Pedido #${esc(data.order_number)}</h2><p><strong>Status:</strong> ${esc(data.status)}</p><p><strong>Total:</strong> R$ ${Number(data.total).toFixed(2).replace('.', ',')}</p><h3>Itens</h3><ul>${data.items.map(item => `<li>${esc(Number(item.quantity).toLocaleString('pt-BR'))} × ${esc(item.name)}</li>`).join('')}</ul><h3>Histórico</h3><ol>${data.history.map(item => `<li>${esc(item.status)} — ${new Date(item.created_at).toLocaleString('pt-BR')}</li>`).join('')}</ol>`; };
let activeRequest;
const consult = async () => {
  const token = tokenInput.value.trim();
  activeRequest?.abort();
  if (token.length < 32) {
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
  } catch {
    if (isCurrent()) result.textContent = 'Não foi possível consultar agora. Tente novamente em instantes.';
  }
};
tokenInput.addEventListener('input', () => {
  activeRequest?.abort();
  result.classList.add('hidden');
});
const stored = localStorage.getItem('petisbar.lastTrackingToken'); if (stored) { tokenInput.value = stored; consult(); }
form.addEventListener('submit', event => { event.preventDefault(); consult(); });
