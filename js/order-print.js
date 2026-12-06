/* Comanda do pedido: o navegador abre a impressão diretamente após o aceite. */
const OrderPrinter = {
  _left: ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'],
  _middle: ['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'],
  _right: ['1110010','1100110','1101100','1000010','1011100','1001110','1010000','1000100','1001000','1110100'],
  _parity: ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'],
  _ean13(orderNumber) {
    const payload = String(Math.max(0, Number(orderNumber) || 0)).padStart(12, '0').slice(-12);
    const digits = [...payload].map(Number);
    const checksum = (10 - digits.reduce((sum, digit, index) => sum + digit * (index % 2 ? 3 : 1), 0) % 10) % 10;
    return `${payload}${checksum}`;
  },
  _barcodeSvg(orderNumber) {
    const value = this._ean13(orderNumber); const digits = [...value].map(Number); const parity = this._parity[digits[0]];
    let pattern = '101';
    for (let index = 1; index <= 6; index += 1) pattern += parity[index - 1] === 'L' ? this._left[digits[index]] : this._middle[digits[index]];
    pattern += '01010';
    for (let index = 7; index <= 12; index += 1) pattern += this._right[digits[index]];
    pattern += '101';
    let bars = ''; [...pattern].forEach((bit, index) => { if (bit === '1') bars += `<rect x="${index + 8}" y="0" width="1" height="54" fill="#111"/>`; });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pattern.length + 16} 70" role="img" aria-label="Código ${value}"><rect width="100%" height="100%" fill="#fff"/>${bars}<text x="${(pattern.length + 16) / 2}" y="67" text-anchor="middle" font-family="monospace" font-size="10">${value}</text></svg>`;
  },
  prepare() {
    if (!window.open) return null;
    const popup = window.open('', '_blank', 'width=420,height=760');
    if (!popup) { UI.toast('O navegador bloqueou a janela de impressão. Permita pop-ups para o Petisbar.', 'warning'); return null; }
    return popup;
  },
  optionSummary(options = {}) {
    // The server stores internal stock effects on the same object as kitchen choices.
    return Object.entries(options || {}).flatMap(([key, selection]) => {
      if (key.startsWith('_')) return [];
      return [selection].flat().flatMap(value => {
        if (key === 'flavoredIce' && value === true) return ['Gelo saborizado'];
        if (typeof value === 'number' && Number.isFinite(value)) return [String(value)];
        if (typeof value !== 'string' || !value.trim()) return [];
        const label = value.trim();
        return [key === 'note' ? `Obs. do item: ${label}` : label];
      });
    }).join(', ');
  },
  print(ticket, popup = null) {
    if (!ticket) return false;
    const target = popup || this.prepare();
    if (!target) return false;
    const address = ticket.deliveryAddress || {};
    const addressText = ticket.fulfillmentType === 'entrega' ? [address.street, address.number, address.complement, address.district, address.city].filter(Boolean).join(', ') : 'Retirada no balcão';
    const orderNumber = Number(ticket.orderNumber);
    if (!Number.isSafeInteger(orderNumber) || orderNumber < 1 || orderNumber >= 1e12) {
      target.close?.();
      UI.toast('Não foi possível imprimir: número do pedido inválido.', 'warning');
      return false;
    }
    const items = (ticket.items || []).map(item => {
      const details = this.optionSummary(item.options);
      return `<li><strong>${Number(item.quantity)}×</strong> ${Utils.escapeHtml(item.name)}${details ? `<small>${Utils.escapeHtml(details)}</small>` : ''}</li>`;
    }).join('');
    target.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Comanda #${orderNumber}</title><style>@page{size:80mm auto;margin:4mm}*{box-sizing:border-box}body{font:12px/1.35 Arial,sans-serif;color:#111;width:72mm;margin:0}h1{font-size:18px;margin:0 0 2px;text-align:center}h2{font-size:14px;margin:10px 0 4px;border-bottom:1px solid #111;padding-bottom:3px}p{margin:2px 0}ul{list-style:none;padding:0;margin:5px 0}li{padding:3px 0;border-bottom:1px dotted #777}li small{display:block;margin-left:20px;color:#444}.meta{font-size:11px}.barcode{margin:10px 0 3px;width:100%;height:70px}strong{font-weight:700}.notes{border:1px solid #111;padding:5px;margin-top:8px}</style></head><body><h1>PETISBAR</h1><p style="text-align:center">Pedido #${orderNumber}</p><h2>Produção</h2><ul>${items}</ul><h2>Entrega</h2><p><strong>${Utils.escapeHtml(ticket.clientName || 'Cliente')}</strong></p><p class="meta">${Utils.escapeHtml(ticket.customerPhone || '')}</p><p class="meta">${Utils.escapeHtml(addressText)}</p><p class="meta">Pagamento: ${Utils.escapeHtml(ticket.paymentMethod || '')}</p>${ticket.notes ? `<div class="notes">Obs.: ${Utils.escapeHtml(ticket.notes)}</div>` : ''}<div class="barcode">${this._barcodeSvg(orderNumber)}</div><p style="text-align:center;font-size:10px">Leia este código na expedição</p><script>window.onload=()=>{window.print();setTimeout(()=>window.close(),500)}<\/script></body></html>`);
    target.document.close(); return true;
  },
};
