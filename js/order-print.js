/* Comanda do pedido: impressão pelo navegador ou exportação local de 58 mm. */
const OrderPrinter = {
  _logoPromise: null,
  _loadLogo() {
    if(typeof Image==='undefined')return null;
    if(!this._logoPromise)this._logoPromise=new Promise(resolve=>{
      const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>resolve(null);
      image.src='../assets/petisbar-logo-comanda.png';
    });
    return this._logoPromise;
  },
  _rewardQr(ticket){
    if(typeof qrcode!=='function')return null;
    const token=ticket.isSample?'demo':ticket.rewardToken;
    if(!token||(!ticket.isSample&&!/^[0-9a-f]{32}$/.test(token)))return null;
    const qr=qrcode(0,'M');
    qr.addData('https://petisbarteodoro.com.br/volte.html#'+token);
    qr.make();
    return qr;
  },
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
  _barcodePattern(orderNumber) {
    const value = this._ean13(orderNumber); const digits = [...value].map(Number); const parity = this._parity[digits[0]];
    let pattern = '101';
    for (let index = 1; index <= 6; index += 1) pattern += parity[index - 1] === 'L' ? this._left[digits[index]] : this._middle[digits[index]];
    pattern += '01010';
    for (let index = 7; index <= 12; index += 1) pattern += this._right[digits[index]];
    return pattern + '101';
  },
  _barcodeSvg(orderNumber) {
    const value = this._ean13(orderNumber); const pattern = this._barcodePattern(orderNumber);
    let bars = ''; [...pattern].forEach((bit, index) => { if (bit === '1') bars += `<rect x="${index + 8}" y="0" width="1" height="54" fill="#111"/>`; });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pattern.length + 16} 70" role="img" aria-label="Código ${value}"><rect width="100%" height="100%" fill="#fff"/>${bars}<text x="${(pattern.length + 16) / 2}" y="67" text-anchor="middle" font-family="monospace" font-size="10">${value}</text></svg>`;
  },
  prefersMobile() {
    const device = typeof navigator === 'undefined' ? {} : navigator;
    return /iPhone|iPad|iPod|Android/i.test(device.userAgent || '') ||
      (device.platform === 'MacIntel' && device.maxTouchPoints > 1);
  },
  canReopen(status) {
    return ['Em Produção', 'Pronto', 'Saiu para Entrega', 'Entregue', 'Concluído'].includes(status);
  },
  prepareAcceptance() {
    return this.prefersMobile() ? null : this.prepare();
  },
  showAccepted(ticket, popup = null) {
    if (!ticket) { popup?.close?.(); return false; }
    try {
      if (!this.prefersMobile() && popup) return this.print(ticket, popup);
      popup?.close?.();
      return this.show58(ticket);
    } catch {
      popup?.close?.();
      UI.toast('Pedido aceito, mas a comanda não abriu. Use o botão Comanda para tentar novamente.', 'warning');
      return false;
    }
  },
  sample() {
    return this.show58({
      orderNumber: 123, isSample: true, fulfillmentType: 'entrega', paymentMethod: 'Pix',
      clientName: 'Cliente Exemplo', customerPhone: '(21) 00000-0000', total: 64.90,
      deliveryAddress: { street: 'Rua de Teste', number: '123', complement: 'Apto 2',
        district: 'Bairro Exemplo', city: 'Niterói', postalCode: '00000-000', reference: 'Portão azul' },
      items: [{ quantity: 2, name: 'Batata recheada de frango com requeijão', options: { size: 'Grande', complement: ['Queijo extra'], note: 'Sem cebola' } },
        { quantity: 1, name: 'Refrigerante', options: { flavor: 'Guaraná' } }],
      notes: 'Embalar as bebidas separadas.',
    });
  },
  async reopen(orderId) {
    try { return this.show58(await API.printServerOrderTicket(orderId)); }
    catch { UI.toast('Não foi possível abrir a comanda. Tente novamente.', 'warning'); return false; }
  },
  prepare() {
    if (typeof window === 'undefined' || !window.open) return null;
    const popup = window.open('', '_blank', 'width=420,height=760');
    if (!popup) { UI.toast('O navegador bloqueou a janela de impressão. A comanda também pode ser aberta no painel.', 'warning'); return null; }
    return popup;
  },
  optionSummary(options = {}) {
    // The server stores internal stock effects on the same object as kitchen choices.
    return Object.entries(options || {}).flatMap(([key, selection]) => {
      if (key.startsWith('_')) return [];
      if (typeof options._labels?.[key] === 'string' && options._labels[key].trim()) return [options._labels[key]];
      return [selection].flat().flatMap(value => {
        if (key === 'flavoredIce' && value === true) return ['Gelo saborizado'];
        if (typeof value === 'number' && Number.isFinite(value)) return [String(value)];
        if (typeof value !== 'string' || !value.trim()) return [];
        const label = value.trim();
        return [key === 'note' ? `Obs. do item: ${label}` : label];
      });
    }).join(', ');
  },
  _validNumber(ticket) {
    const number = Number(ticket?.orderNumber);
    return Number.isSafeInteger(number) && number >= 1 && number < 1e12;
  },
  _wrapCanvasText(ctx, text, maxWidth) {
    const rows = [];
    let line = '';
    for (const word of String(text).trim().split(/\s+/u)) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) { line = candidate; continue; }
      if (line) rows.push(line);
      line = '';
      // Break even a long unspaced word. Keep Unicode code points together.
      for (const char of word) {
        if (line && ctx.measureText(line + char).width > maxWidth) { rows.push(line); line = ''; }
        line += char;
      }
    }
    if (line) rows.push(line);
    return rows;
  },
  _mobileCanvas(ticket, brandLogo = null) {
    // 58-mm paper, 48-mm print head at 203 dpi (384 dots). Render locally.
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const width = 384, margin = 12, contentWidth = width - 2 * margin;
    const draw = [];
    let y = 12;
    const text = (value, size = 22, bold = false, centered = false) => {
      if (!value) return;
      const font = `${bold ? 'bold ' : ''}${size}px Arial, sans-serif`;
      ctx.font = font;
      for (const row of this._wrapCanvasText(ctx, value, contentWidth)) {
        const top = y, x = centered ? Math.round((width - ctx.measureText(row).width) / 2) : margin;
        draw.push(() => { ctx.font = font; ctx.fillText(row, x, top); });
        y += size + 5;
      }
    };
    const rule = () => {
      const top = y + 3;
      draw.push(() => { ctx.fillRect(margin, top, contentWidth, 2); });
      y += 13;
    };
    const fulfillment = { entrega: 'Entrega', retirada: 'Retirada no balcão', salao: 'Salão' }[ticket.fulfillmentType];
    if(brandLogo){
      const logoWidth=248,logoHeight=Math.round(logoWidth*brandLogo.height/brandLogo.width);
      const top=y+4;
      draw.push(()=>ctx.drawImage(brandLogo,Math.round((width-logoWidth)/2),top,logoWidth,logoHeight));
      y+=logoHeight+14;
    }else text('PETISBAR', 28, true, true);
    if (ticket.isSample) text('TESTE — SEM VALIDADE', 22, true, true);
    if (!ticket.isSample) text(`Pedido #${Number(ticket.orderNumber)}`, 27, true, true);
    text(fulfillment, 20, false, true);
    rule();
    for (const item of ticket.items || []) {
      text(`${Number(item.quantity)}× ${item.name}`, 23, true);
      text(this.optionSummary(item.options), 20);
      y += 5;
    }
    if (ticket.notes) text(`Obs.: ${ticket.notes}`, 20);
    rule();
    if (ticket.clientName) text(`Cliente: ${ticket.clientName}`, 22, true);
    if (ticket.customerPhone) text(`Telefone: ${ticket.customerPhone}`, 20);
    if (ticket.fulfillmentType === 'entrega') {
      const address = ticket.deliveryAddress || {};
      const line1 = [address.street, address.number, address.complement].filter(Boolean).join(', ');
      const line2 = [address.district, address.city].filter(Boolean).join(' · ');
      if (line1) text(`Endereço: ${line1}`, 20);
      if (line2) text(line2, 20);
      if (address.postalCode) text(`CEP: ${address.postalCode}`, 20);
      if (address.reference) text(`Referência: ${address.reference}`, 20);
    }
    if (ticket.paymentMethod) text(`Pagamento: ${ticket.paymentMethod}`, 20);
    if (ticket.total != null && ticket.total !== '' && Number.isFinite(Number(ticket.total))) {
      const total = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(ticket.total));
      text(`Total: ${total}`, 24, true);
    }
    rule();
    text('EXPEDIÇÃO · USO DA LOJA',17,true,true);
    y+=4;
    // Order zero is rejected by dispatch, so the sample checks print quality
    // without a barcode that could move a real order into routing.
    const barcodeOrderNumber = ticket.isSample ? 0 : ticket.orderNumber;
    const pattern = this._barcodePattern(barcodeOrderNumber);
    const barWidth = 3, start = Math.floor((width - pattern.length * barWidth) / 2), top = y;
    draw.push(() => [...pattern].forEach((bit, i) => {
      if (bit === '1') ctx.fillRect(start + i * barWidth, top, barWidth, 54);
    }));
    y += 58;
    text(this._ean13(barcodeOrderNumber), 18, false, true);
    if (ticket.isSample) text('Código de teste, sem pedido', 17, false, true);
    y += 6;
    text('Até aqui nos ajudou o Senhor', 19, true, true);
    const rewardQr=this._rewardQr(ticket);
    if(rewardQr){
      y += 18;
      const separatorY = y;
      draw.push(() => {
        for (let x = margin; x < width - margin - 3; x += 11) ctx.fillRect(x, separatorY, 6, 2);
      });
      y += 16;
      text('PRESENTE DA PRÓXIMA COMPRA', 16, true, true);
      y += 5;
      text('Sua próxima batidinha', 25, true, true);
      text('é por nossa conta!', 25, true, true);
      y += 3;
      text('Batidinha de Açaí · 300 ml', 20, true, true);
      text('No próximo pedido a partir de R$ 59', 17, false, true);
      y += 4;
      const qr = rewardQr, size=qr.getModuleCount();
      const scale = 5, quiet = 4 * scale;
      const totalQrWidth = size * scale + 2 * quiet;
      const qrX = Math.floor((width - totalQrWidth) / 2) + quiet, qrY = y + quiet;
      draw.push(() => {
        for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) {
          if (qr.isDark(row,column)) ctx.fillRect(qrX + column * scale, qrY + row * scale, scale, scale);
        }
      });
      y += totalQrWidth;
      text('Escaneie e revele seu benefício', 18, true, true);
      y += 3;
      text('14 dias · uso único · não cumulativo', 16, false, true);
      y += 4;
      if(ticket.isSample)text('AMOSTRA · QR SEM RESGATE', 15, true, true);
    }
    canvas.width = width;
    canvas.height = y + 12;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    ctx.textBaseline = 'top';
    draw.forEach(line => line());
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', ticket.isSample ? 'Comanda fictícia de teste' : `Comanda do pedido ${Number(ticket.orderNumber)}`);
    return canvas;
  },
  show58(ticket) {
    if (!this._validNumber(ticket)) {
      UI.toast('Não foi possível abrir a comanda: número do pedido inválido.', 'warning');
      return false;
    }
    const previous = document.getElementById('petisbar-ticket-preview');
    if (typeof previous?.close === 'function') previous.close();
    else previous?.querySelector('[data-ticket-close]')?.click();
    const dialog = document.createElement('dialog');
    dialog.id = 'petisbar-ticket-preview';
    dialog.setAttribute('aria-labelledby', 'petisbar-ticket-title');
    dialog.innerHTML = `
      <style>
        #petisbar-ticket-preview{box-sizing:border-box;width:min(94vw,440px);max-height:88vh;overflow:auto;background:#fff;color:#161616;border:1px solid #7c7c7c;border-radius:12px;padding:16px;font:16px/1.4 system-ui,sans-serif}
        #petisbar-ticket-preview::backdrop{background:rgba(0,0,0,.65)}
        #petisbar-ticket-preview header{display:flex;align-items:center;justify-content:space-between;gap:10px}
        #petisbar-ticket-preview h2{margin:0;font-size:20px}
        #petisbar-ticket-preview p{margin:10px 0}
        #petisbar-ticket-preview canvas{display:block;width:min(100%,320px);height:auto;margin:12px auto;border:1px solid #ddd}
        #petisbar-ticket-preview .petisbar-ticket-actions{display:flex;flex-wrap:wrap;gap:8px}
        #petisbar-ticket-preview button,#petisbar-ticket-preview a{border:1px solid #777;border-radius:6px;padding:10px;background:#f4f4f4;color:#161616;font:inherit}
        #petisbar-ticket-preview [hidden]{display:none!important}
      </style>
      <header><h2 id="petisbar-ticket-title"></h2><button type="button" data-ticket-close>Fechar</button></header>
      <p>Formato para bobina de 58 mm. No iPhone, compartilhe ou salve a imagem e abra no app compatível com a sua impressora Bluetooth.</p>
      ${ticket.isSample ? '' : '<p>A comanda contém dados do cliente. Compartilhe somente com o app de impressão da loja.</p>'}
      <div data-ticket-canvas></div>
      <p data-ticket-status role="status">Preparando imagem…</p>
      <div class="petisbar-ticket-actions">
        <button type="button" data-ticket-share hidden>Compartilhar comanda</button>
        <a download data-ticket-download hidden>Salvar PNG</a>
        <button type="button" data-ticket-print>Imprimir 80 mm pelo navegador</button>
      </div>`;
    dialog.querySelector('h2').textContent = ticket.isSample ? 'Comanda de teste' : `Comanda #${Number(ticket.orderNumber)}`;
    const download = dialog.querySelector('[data-ticket-download]');
    const status = dialog.querySelector('[data-ticket-status]');
    const share = dialog.querySelector('[data-ticket-share]');
    const fileName = ticket.isSample ? 'petisbar-comanda-teste-58mm.png' : `petisbar-comanda-${Number(ticket.orderNumber)}-58mm.png`;
    let url, finished = false;
    const cleanup = () => {
      finished = true;
      if (url) URL.revokeObjectURL(url);
      dialog.remove();
    };
    dialog.addEventListener('close', cleanup, { once: true });
    dialog.querySelector('[data-ticket-close]').addEventListener('click', () => {
      if (typeof dialog.close === 'function') dialog.close();
      else cleanup();
    });
    dialog.querySelector('[data-ticket-print]').addEventListener('click', () => this.print(ticket));
    document.body.append(dialog);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else {
      dialog.setAttribute('open', '');
      dialog.setAttribute('role', 'dialog');
      dialog.style.cssText = 'position:fixed;inset:5vh 0 auto;margin:0 auto;z-index:9999;box-shadow:0 0 0 100vmax #0009';
    }
    const render = brandLogo => {
    if(finished)return;
    try {
      const canvas = this._mobileCanvas(ticket,brandLogo);
      dialog.querySelector('[data-ticket-canvas]').append(canvas);
      canvas.toBlob(blob => {
        if (finished) return;
        if (!blob) { status.textContent = 'Não foi possível gerar a imagem.'; return; }
        url = URL.createObjectURL(blob);
        download.href = url; download.download = fileName; download.hidden = false;
        status.textContent = '';
        if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof File !== 'function') return;
        const data = { files: [new File([blob], fileName, { type: 'image/png' })] };
        if (typeof navigator.canShare === 'function' && !navigator.canShare(data)) return;
        share.hidden = false;
        share.addEventListener('click', async () => {
          try { await navigator.share(data); }
          catch (error) {
            if (error.name !== 'AbortError') status.textContent = 'Não foi possível compartilhar. Use Salvar PNG.';
          }
        });
      }, 'image/png');
    } catch { status.textContent = 'Não foi possível gerar a imagem.'; }
    };
    const logo=this._loadLogo();
    if(logo)void logo.then(render);else render(null);
    return true;
  },
  print(ticket, popup = null) {
    if (!ticket) return false;
    const target = popup || this.prepare();
    if (!target) return false;
    const address = ticket.deliveryAddress || {};
    const addressText = ticket.fulfillmentType === 'entrega' ? [address.street, address.number, address.complement, address.district, address.city].filter(Boolean).join(', ') : 'Retirada no balcão';
    const orderNumber = Number(ticket.orderNumber);
    if (!this._validNumber(ticket)) {
      target.close?.();
      UI.toast('Não foi possível imprimir: número do pedido inválido.', 'warning');
      return false;
    }
    const items = (ticket.items || []).map(item => {
      const details = this.optionSummary(item.options);
      return `<li><strong>${Number(item.quantity)}×</strong> ${Utils.escapeHtml(item.name)}${details ? `<small>${Utils.escapeHtml(details)}</small>` : ''}</li>`;
    }).join('');
    const qr=this._rewardQr(ticket);
    const rewardBlock=qr?`<section style="text-align:center;border-top:1px dashed #111;margin-top:9px;padding-top:8px"><strong>Sua próxima batidinha é por nossa conta!</strong><p>Batidinha de Açaí · 300 ml</p><p>No próximo pedido a partir de R$ 59</p><div style="max-width:44mm;margin:auto">${qr.createSvgTag({cellSize:4,margin:16,scalable:true})}</div><p>Escaneie e revele seu benefício</p><p>14 dias · uso único · não cumulativo</p>${ticket.isSample?'<p>AMOSTRA · QR SEM RESGATE</p>':''}</section>`:'';
    target.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Comanda #${orderNumber}</title><style>@page{size:80mm auto;margin:4mm}*{box-sizing:border-box}body{font:12px/1.35 Arial,sans-serif;color:#111;width:72mm;margin:0}h1{font-size:18px;margin:0 0 2px;text-align:center}h2{font-size:14px;margin:10px 0 4px;border-bottom:1px solid #111;padding-bottom:3px}p{margin:2px 0}ul{list-style:none;padding:0;margin:5px 0}li{padding:3px 0;border-bottom:1px dotted #777}li small{display:block;margin-left:20px;color:#444}.meta{font-size:11px}.barcode{margin:10px 0 3px;width:100%;height:70px}strong{font-weight:700}.notes{border:1px solid #111;padding:5px;margin-top:8px}</style></head><body><h1>PETISBAR</h1><p style="text-align:center">${ticket.isSample ? 'TESTE — SEM VALIDADE' : `Pedido #${orderNumber}`}</p><h2>Produção</h2><ul>${items}</ul><h2>Entrega</h2><p><strong>${Utils.escapeHtml(ticket.clientName || 'Cliente')}</strong></p><p class="meta">${Utils.escapeHtml(ticket.customerPhone || '')}</p><p class="meta">${Utils.escapeHtml(addressText)}</p><p class="meta">Pagamento: ${Utils.escapeHtml(ticket.paymentMethod || '')}</p>${ticket.notes ? `<div class="notes">Obs.: ${Utils.escapeHtml(ticket.notes)}</div>` : ''}${ticket.isSample ? '' : `<div class="barcode">${this._barcodeSvg(orderNumber)}</div><p style="text-align:center;font-size:10px">Leia este código na expedição</p>`}<p style="text-align:center;font-weight:bold">Até aqui nos ajudou o Senhor</p>${rewardBlock}</body></html>`);
    // Register from the ERP script instead of injecting an inline script:
    // the production CSP is inherited by the blank print window.
    target.addEventListener('load', () => {
      target.addEventListener('afterprint', () => target.close(), { once: true });
      target.focus?.();
      target.print();
    }, { once: true });
    target.document.close();
    return true;
  },
};
