/* ============================================================
   Petisbar Teodoro — OcrService
   OCR client-side via Tesseract.js para cupons fiscais.
   Carrega a lib sob demanda (CDN). Parseia padrões comuns de
   cupom fiscal brasileiro (NFC-e, ECF, SAT e formato livre).
   ============================================================ */

const OcrService = {
  _ready: false,
  _qrReady: false,
  _ocradReady: false,

  async _carregarOcrad() {
    if (this._ocradReady || typeof OCRAD !== 'undefined') { this._ocradReady = true; return; }
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/js/vendor/ocrad/ocrad.js';
      script.onload = () => { this._ocradReady = true; resolve(); };
      script.onerror = () => reject(new Error('Falha ao carregar OCR local'));
      document.head.appendChild(script);
    });
  },

  async _carregarTesseract() {
    if (this._ready || typeof Tesseract !== 'undefined') { this._ready = true; return; }
    const fontes = [
      '/js/vendor/tesseract/tesseract.min.js',
      'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',
      'https://unpkg.com/tesseract.js@5/dist/tesseract.min.js',
    ];
    let ultimoErro;
    for (const src of fontes) {
      try {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          s.src = src;
          s.onload = resolve;
          s.onerror = () => reject(new Error(`Falha ao carregar OCR: ${src}`));
          document.head.appendChild(s);
        });
        this._ready = true;
        return;
      } catch (error) { ultimoErro = error; }
    }
    throw new Error(`Falha ao carregar Tesseract.js${ultimoErro ? `: ${ultimoErro.message}` : ''}`);
  },

  async _carregarJsQR() {
    if (this._qrReady || typeof jsQR !== 'undefined') { this._qrReady = true; return; }
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';
      script.onload = () => { this._qrReady = true; resolve(); };
      script.onerror = () => reject(new Error('Falha ao carregar leitor de QR Code'));
      document.head.appendChild(script);
    });
  },

  async _desenharImagem(file, maxSide = 2400) {
    let source;
    let close = () => {};
    try {
      source = await createImageBitmap(file);
      close = () => source.close?.();
    } catch (_) {
      // Safari/iOS pode entregar imagens que não têm suporte a createImageBitmap.
      source = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('formato_de_imagem_nao_suportado'));
        image.src = URL.createObjectURL(file);
      });
      close = () => URL.revokeObjectURL(source.src);
    }
    const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    close();
    return { canvas, ctx };
  },

  async lerQr(file) {
    const { canvas, ctx } = await this._desenharImagem(file, 2200);
    if ('BarcodeDetector' in window) {
      try {
        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        const codes = await detector.detect(canvas);
        if (codes[0]?.rawValue) return this._dadosQrFiscal(codes[0].rawValue);
      } catch (_) { /* usa o leitor alternativo */ }
    }
    await this._carregarJsQR();
    const tentativas = [];
    const original = ctx.getImageData(0, 0, canvas.width, canvas.height);
    tentativas.push(original);
    // QR de NFC-e costuma ocupar uma área pequena da foto; tentar recortes
    // aumenta a leitura sem exigir que o usuário enquadre perfeitamente a nota.
    const margem = Math.round(Math.min(canvas.width, canvas.height) * 0.08);
    for (const [x, y, w, h] of [
      [0, 0, canvas.width, Math.floor(canvas.height * .7)],
      [0, Math.floor(canvas.height * .3), canvas.width, Math.floor(canvas.height * .7)],
      [Math.floor(canvas.width * .2), Math.floor(canvas.height * .2), Math.floor(canvas.width * .6), Math.floor(canvas.height * .6)],
    ]) {
      const crop = document.createElement('canvas');
      crop.width = Math.max(1, w - margem * 2); crop.height = Math.max(1, h - margem * 2);
      crop.getContext('2d').drawImage(canvas, x + margem, y + margem, crop.width, crop.height, 0, 0, crop.width, crop.height);
      tentativas.push(crop.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, crop.width, crop.height));
    }
    for (const image of tentativas) {
      for (const inversionAttempts of ['attemptBoth', 'dontInvert']) {
        const result = jsQR(image.data, image.width, image.height, { inversionAttempts });
        if (result?.data) return this._dadosQrFiscal(result.data);
      }
    }
    return null;
  },

  _dadosQrFiscal(raw) {
    const value = String(raw || '').trim();
    let url = '';
    try {
      const parsed = new URL(value);
      if (['http:', 'https:'].includes(parsed.protocol) && parsed.hostname) url = parsed.href;
    } catch (_) { /* QR pode conter somente a chave */ }
    const chave = (value.match(/\d{44}/) || [])[0] || '';
    return (url || chave) ? { conteudo: value, url, chaveAcesso: chave } : null;
  },

  async prepararImagem(file) {
    // 1000 px mantém os caracteres legíveis e evita travar o OCR local em
    // celulares mais lentos.
    // em imagens grandes de celular ou capturas de tela.
    const { canvas, ctx } = await this._desenharImagem(file, 1000);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = image.data;
    for (let i = 0; i < pixels.length; i += 4) {
      const gray = (pixels[i] * 0.299) + (pixels[i + 1] * 0.587) + (pixels[i + 2] * 0.114);
      const contrasted = Math.max(0, Math.min(255, ((gray - 128) * 1.35) + 128));
      pixels[i] = pixels[i + 1] = pixels[i + 2] = contrasted;
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  },

  async processar(file, onProgress) {
    const imagemPreparada = await this.prepararImagem(file);
    onProgress?.(8);
    // OCRAD é local e não usa Web Worker/WASM; funciona como caminho rápido
    // para prints de lojas e comprovantes online.
    const mobile = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    try {
      await this._carregarOcrad();
      if (!mobile) {
        onProgress?.(20);
        const textoLocal = OCRAD(imagemPreparada);
        onProgress?.(70);
        if (textoLocal && textoLocal.trim().length >= 10) return textoLocal;
      }
    } catch (_) { /* tenta Tesseract como segunda opção */ }
    await this._carregarTesseract();
    const asset = nome => new URL(`/js/vendor/tesseract/${nome}`, window.location.origin).href;
    let worker;
    try {
      worker = await Tesseract.createWorker('por', 1, {
        workerPath: asset('worker.min.js'),
        corePath: asset('tesseract-core.wasm.js'),
        langPath: new URL('/js/vendor/tesseract', window.location.origin).href,
        workerBlobURL: false,
        logger: m => {
          if (onProgress && m.status === 'recognizing text') {
            onProgress(Math.max(1, Math.round(m.progress * 100)));
          }
        },
      });
      // Enviar uma string/data URL evita que o canvas seja transferido como
      // objeto complexo para o Web Worker em navegadores com CSP restritivo.
      const imagemParaOCR = imagemPreparada.toDataURL('image/png');
      const resultado = await Promise.race([
        worker.recognize(imagemParaOCR),
        // Em celulares, a primeira foto também precisa carregar o modelo
        // português do Tesseract. Cupons fotografados têm alta resolução e
        // podem levar bem mais de 15 s; abortar aqui devolvia texto vazio.
        new Promise((_, reject) => setTimeout(() => reject(new Error('OCR não respondeu em 90 segundos')), 90000)),
      ]);
      return resultado.data.text;
    } finally {
      await worker?.terminate().catch(() => {});
    }
  },

  parsearCupom(texto) {
    const linhasOriginais = texto.split('\n').map(l => l.trim()).filter(Boolean);
    // Em fotos de NFC-e o Vision às vezes quebra a linha numérica em duas:
    // "1,000 Un x" e, logo abaixo, "9,39 9,39". Reunir as duas linhas evita
    // que "Un x", "PC x" ou a unidade isolada sejam tratados como produto.
    const linhas = [];
    for (let i = 0; i < linhasOriginais.length; i++) {
      const atual = linhasOriginais[i];
      const parcial = atual.match(/^([\d.,]+)\s+(KG|KGS|G|GR|L|LT|LTS|ML|UN|UNID|CX|SC|PCT?|P[CÇ])\s+[xX×]\s*$/i);
      const precos = (linhasOriginais[i + 1] || '').match(/^([\d.,]+)\s+([\d.,]+)$/);
      if (parcial && precos) {
        linhas.push(`${atual} ${precos[1]} ${precos[2]}`);
        i++;
      } else {
        linhas.push(atual);
      }
    }
    const itens  = [];
    let   total  = 0;

    // Detectar total
    for (const l of linhas) {
      const m = l.match(/(?:TOTAL|VALOR\s+TOTAL)[^\d]*([\d.,]+)/i);
      if (m) {
        const v = this._parseBR(m[1]);
        if (!isNaN(v) && v > total) total = v;
      }
    }

    // Normalizar unidade para padrão do sistema
    const normUnit = u => {
      const map = {
        KG:'kg', KGS:'kg', G:'g', GR:'g', L:'L', LT:'L', LTS:'L',
        ML:'ml', UN:'un', UNID:'un', CX:'cx', SC:'sc', PCT:'un', PC:'un', PÇ:'un', PT:'un', LA:'un',
      };
      return map[(u || '').toUpperCase().trim()] || 'un';
    };

    // NFC-e fotografada: o Vision normalmente devolve o cabeçalho do item
    // em uma linha e quantidade/preço nas linhas seguintes. Parsear primeiro
    // por esse cabeçalho evita transformar "PC x", "Un x" e "Kg x" em itens.
    const extrairItensNfce = () => {
      const encontrados = [];
      const codigoPorDescricao = new Map();
      const normalizarDescricao = valor => String(valor || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const unidade = 'KG|KGS|G|GR|L|LT|LTS|ML|UN|UNID|CX|SC|PCT?|P[CÇT]|LA';
      const reQuantidade = new RegExp(`^([\\d.,]+)\\s+(${unidade})\\s*(?:[xX×])?\\s*$`, 'i');
      const reNumero = /^([\d.,]+)(?:\s+([\d.,]+))?$/;
      const reCabecalho = /^(\d{3})\s+(?:(?:\d{8,14})\s+)?(.+)$/;
      const limparNome = valor => String(valor || '')
        .replace(/^\d{3}\s+/, '')
        .replace(/^\d{3,14}\s+/, '')
        .replace(/\s+/g, ' ')
        .trim();

      for (let i = 0; i < linhas.length; i++) {
        let nome = '';
        let codigoItem = '';
        let cabecalho = linhas[i].match(reCabecalho);
        if (cabecalho) {
          codigoItem = cabecalho[1];
          nome = limparNome(cabecalho[2]);
        } else if (/^\d{3}$/.test(linhas[i]) && linhas[i + 1]) {
          // Em algumas fotos o código do item fica sozinho e a descrição
          // começa na linha seguinte (ex.: "020" / "5393 ALCAT...").
          let descricaoIndex = i + 1;
          while (descricaoIndex <= Math.min(linhas.length - 1, i + 3) && /^[\d.,]+$/.test(linhas[descricaoIndex])) descricaoIndex++;
          const proxima = (linhas[descricaoIndex] || '').match(/^(?:\d{3,14}\s+)?(.+)$/);
          if (!proxima) continue;
          codigoItem = linhas[i];
          nome = limparNome(proxima[1]);
          i++;
        } else {
          continue;
        }

        if (nome.length < 3 || /^(?:PC|P[CÇ]|UN|KG|G|GR|L|LT|ML|CX|SC|PT|LA)\s*[xX×]?$/i.test(nome)) continue;
        // Quando o código do item ficou sozinho, guardamos a associação
        // mesmo que a foto não tenha preservado os preços. Outra foto pode
        // conter a mesma descrição com a quantidade/preço legíveis.
        if (!cabecalho) codigoPorDescricao.set(normalizarDescricao(nome), codigoItem);

        let indiceQuantidade = -1;
        for (let j = i + 1; j <= Math.min(linhas.length - 1, i + 6); j++) {
          if (reQuantidade.test(linhas[j])) { indiceQuantidade = j; break; }
          if (/^\d{3}(?:\s|$)/.test(linhas[j]) || /^QTD\.?\s+TOTAL/i.test(linhas[j])) break;
        }
        if (indiceQuantidade < 0) continue;

        // Se um cabeçalho em linha única encontrou outro produto antes da
        // quantidade, a foto está em ordem de colunas e essa ocorrência não
        // é confiável; outra foto sobreposta normalmente traz o item inteiro.
        if (cabecalho && linhas.slice(i + 1, indiceQuantidade).some(l => /^\d{3,14}\s+[A-ZÀ-Ú]/i.test(l))) continue;

        const quantidadeMatch = linhas[indiceQuantidade].match(reQuantidade);
        const quantidade = this._parseBR(quantidadeMatch[1]);
        const unidadeItem = normUnit(quantidadeMatch[2]);
        // Uma coluna sobreposta pode atribuir a pesagem da CEBOLA ao item
        // anterior (LTE 1L). Litros não podem ser pesados em kg; descarte
        // essa combinação para que a ocorrência correta prevaleça.
        if (unidadeItem === 'kg' && /\b\d+(?:[.,]\d+)?\s*L\b/i.test(nome)) continue;
        const precos = [];
        let linhasNumericasConsecutivas = 0;
        for (let j = indiceQuantidade + 1; j <= Math.min(linhas.length - 1, indiceQuantidade + 5); j++) {
          if (/^\d{3}(?:\s|$)/.test(linhas[j]) || /^QTD\.?\s+TOTAL/i.test(linhas[j])) break;
          const numero = linhas[j].match(reNumero);
          if (numero) {
            precos.push(this._parseBR(numero[1]));
            if (numero[2]) precos.push(this._parseBR(numero[2]));
            linhasNumericasConsecutivas++;
          } else if (precos.length) {
            break;
          }
          // Não interrompa no segundo número: uma terceira linha numérica
          // antes do próximo item é um sinal de colunas sobrepostas e deve
          // reduzir a pontuação dessa ocorrência.
        }
        const custoUnitario = precos[0];
        const subtotal = precos[1] || quantidade * custoUnitario;
        if (this._itemValido(nome, quantidade, custoUnitario)) {
          // Prefira blocos em que a quantidade vem logo após o cabeçalho e
          // os dois preços aparecem juntos. Fotos sobrepostas costumam
          // misturar a coluna de um item com a descrição do item seguinte.
          let score = 10 - Math.max(0, indiceQuantidade - (i + 1)) * 2;
          if (indiceQuantidade === i + 1) score += 3;
          if (precos.length >= 2) score += 8;
          else if (precos.length === 1) score += 2;
          if (linhasNumericasConsecutivas > 2) score -= 3;
          encontrados.push({ nome, quantidade, unidade: unidadeItem, custoUnitario, subtotal, ingredienteId: '', _ocrCodigo: codigoItem, _ocrScore: score });
        }
      }

      // Algumas fotos imprimem o número comercial (ex.: 3381 CEBOLA) em
      // uma linha separada do número do item (025). Reaproveite a descrição
      // e o preço legíveis nessa outra ocorrência, sem criar um item novo.
      const reDescricaoCodificada = /^(\d{4,14})\s+([A-ZÀ-Ú].+)$/i;
      for (let i = 0; i < linhas.length; i++) {
        const descricao = linhas[i].match(reDescricaoCodificada);
        if (!descricao || /^\d{8,14}\s+/.test(linhas[i])) continue;
        const nome = limparNome(descricao[2]);
        if (nome.length < 3) continue;
        let indiceQuantidade = -1;
        for (let j = i + 1; j <= Math.min(linhas.length - 1, i + 6); j++) {
          if (reQuantidade.test(linhas[j])) { indiceQuantidade = j; break; }
          if (/^\d{3}(?:\s|$)/.test(linhas[j]) || /^QTD\.?\s+TOTAL/i.test(linhas[j])) break;
        }
        if (indiceQuantidade < 0) continue;
        const quantidadeMatch = linhas[indiceQuantidade].match(reQuantidade);
        const quantidade = this._parseBR(quantidadeMatch[1]);
        const unidadeItem = normUnit(quantidadeMatch[2]);
        const precos = [];
        for (let j = indiceQuantidade + 1; j <= Math.min(linhas.length - 1, indiceQuantidade + 5); j++) {
          if (/^\d{3}(?:\s|$)/.test(linhas[j]) || /^QTD\.?\s+TOTAL/i.test(linhas[j])) break;
          const numero = linhas[j].match(reNumero);
          if (numero) {
            precos.push(this._parseBR(numero[1]));
            if (numero[2]) precos.push(this._parseBR(numero[2]));
          } else if (precos.length) break;
          if (precos.length >= 2) break;
        }
        const custoUnitario = precos[0];
        const subtotal = precos[1] || quantidade * custoUnitario;
        if (!this._itemValido(nome, quantidade, custoUnitario)) continue;
        const codigoItem = codigoPorDescricao.get(normalizarDescricao(nome)) || '';
        encontrados.push({ nome, quantidade, unidade: unidadeItem, custoUnitario, subtotal, ingredienteId: '', _ocrCodigo: codigoItem, _ocrScore: 5 + (precos.length >= 2 ? 8 : 2) });
      }
      return encontrados;
    };

    const itensNfce = extrairItensNfce();

    // Padrão 1 — NFC-e / ECF com código: "001 NOME QTD UN *PRECO TOTAL"
    const RE1 = /^\d{1,3}\s+(.+?)\s+([\d,]+)\s+(KG|KGS|G|GR|L|LT|LTS|ML|UN|UNID|CX|SC|PCT?|P[CÇ])\s+\*?([\d,]+)\s+([\d,]+)/i;

    // Padrão 2 — "NOME QTD UN PRECO TOTAL" (sem código)
    const RE2 = /^([A-ZÀ-Ú][A-ZÀ-Ú0-9\s]{2,30})\s+([\d,]+)\s+(KG|KGS|G|GR|L|LT|LTS|ML|UN|UNID|CX|SC|PCT?|P[CÇ])\s+\*?([\d,]+)\s+([\d,]+)$/i;

    // Padrão 3 — "QTD UN x PRECO = TOTAL NOME"
    const RE3 = /^([\d,]+)\s+(KG|G|GR|L|LT|ML|UN)\s+[xX×]\s+([\d,]+)\s*=\s*([\d,]+)\s+(.+)/i;

    // Padrão 4 — "NOME PRECO/un simples"  (mercados menores)
    const RE4 = /^([A-ZÀ-Ú][A-ZÀ-Ú\s]{2,25})\s+(\d[\d,]*)\s+(KG|G|L|ML|UN)\s+([\d,]+)$/i;

    const vistos = new Set();

    for (const l of linhas) {
      let m;
      if ((m = l.match(RE1))) {
        const nome = m[1].trim().replace(/\s+/g, ' ');
        const qty  = this._parseBR(m[2]);
        const un   = normUnit(m[3]);
        const cu   = this._parseBR(m[4]);
        const sub  = this._parseBR(m[5]);
        if (this._itemValido(nome, qty, cu) && !vistos.has(nome)) {
          vistos.add(nome);
          itens.push({ nome, quantidade: qty, unidade: un, custoUnitario: cu, subtotal: sub, ingredienteId: '' });
        }
      } else if ((m = l.match(RE2))) {
        const nome = m[1].trim().replace(/\s+/g, ' ');
        const qty  = this._parseBR(m[2]);
        const un   = normUnit(m[3]);
        const cu   = this._parseBR(m[4]);
        const sub  = this._parseBR(m[5]);
        if (this._itemValido(nome, qty, cu) && !vistos.has(nome)) {
          vistos.add(nome);
          itens.push({ nome, quantidade: qty, unidade: un, custoUnitario: cu, subtotal: sub, ingredienteId: '' });
        }
      } else if ((m = l.match(RE3))) {
        const qty  = this._parseBR(m[1]);
        const un   = normUnit(m[2]);
        const cu   = this._parseBR(m[3]);
        const sub  = this._parseBR(m[4]);
        const nome = m[5].trim().replace(/\s+/g, ' ');
        if (this._itemValido(nome, qty, cu) && !vistos.has(nome)) {
          vistos.add(nome);
          itens.push({ nome, quantidade: qty, unidade: un, custoUnitario: cu, subtotal: sub, ingredienteId: '' });
        }
      } else if ((m = l.match(RE4))) {
        const nome = m[1].trim().replace(/\s+/g, ' ');
        const qty  = this._parseBR(m[2]);
        const un   = normUnit(m[3]);
        const cu   = this._parseBR(m[4]);
        if (this._itemValido(nome, qty, cu) && !vistos.has(nome)) {
          vistos.add(nome);
          itens.push({ nome, quantidade: qty, unidade: un, custoUnitario: cu, subtotal: qty * cu, ingredienteId: '' });
        }
      }
    }

    // DANFE NFC-e com descrição quebrada e os números na linha seguinte.
    // NFC-e costuma imprimir a descrição em uma linha e, logo abaixo,
    // "quantidade unidade x preço unitário preço total". O padrão anterior
    // não aceitava o "x" e descartava todos os itens desse formato.
    const RE_DETALHE = /^([\d.,]+)\s+(KG|KGS|G|GR|L|LT|LTS|ML|UN|UNID|CX|SC|PCT?|P[CÇ])\s+(?:[xX×]\s*)?([\d.,]+)\s+([\d.,]+)$/i;
    for (let i = 1; i < linhas.length; i++) {
      const detalhe = linhas[i].match(RE_DETALHE);
      if (!detalhe) continue;
      const partesNome = [];
      for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
        const anterior = linhas[j];
        if (RE_DETALHE.test(anterior) || /^(CÓDIGO|DESCRIÇÃO|QTD|QTDE|SUBTOTAL|TOTAL|DESCONTOS|FORMAS? DE PAGAMENTO)/i.test(anterior)) break;
        // Remove número do item e EAN quando o OCR os preserva antes da
        // descrição (ex.: "001 7898556015219 CAT T PRAHESA 1,01kg").
        const parte = anterior
          .replace(/^\d{1,3}\s+(?:\d{8,14}\s+)?/, '')
          .replace(/\s+[\d.,]+\s*(?:kg|kgs|g|gr|l|lt|ml|un|pc|pç|cx|sc|pct)\s*$/i, '')
          .trim();
        if (parte.length >= 3 && !/^(CNPJ|CPF|DANFE|NFC|AVENIDA|RUA|CEP|TELEFONE)/i.test(parte)) partesNome.unshift(parte);
      }
      const nome = partesNome.join(' ').replace(/\s+/g, ' ').trim();
      const qty = this._parseBR(detalhe[1]);
      const un = normUnit(detalhe[2]);
      const cu = this._parseBR(detalhe[3]);
      const sub = this._parseBR(detalhe[4]);
      if (this._itemValido(nome, qty, cu) && !vistos.has(nome)) {
        vistos.add(nome);
        itens.push({ nome, quantidade: qty, unidade: un, custoUnitario: cu, subtotal: sub, ingredienteId: '' });
      }
    }

    // Pedido online (Shopee): a tela traz descrição, "xN" e valores em linhas separadas.
    // Não exige QR Code nem formato fiscal; o Vision apenas fornece o texto da página.
    if (!itens.length) {
      for (let i = 0; i < linhas.length; i++) {
        const linha = linhas[i];
        const qtdMatch = linha.match(/^(.*?)\s+x\s*(\d+)\s*$/i)
          || (linhas[i + 1] || '').match(/^x\s*(\d+)\s*$/i) && [null, linha, (linhas[i + 1] || '').match(/^x\s*(\d+)\s*$/i)[1]];
        if (!qtdMatch) continue;
        const nome = qtdMatch[1].replace(/\s+/g, ' ').trim();
        if (nome.length < 3 || /^(subtotal|total|frete|desconto|pedido)$/i.test(nome)) continue;
        let preco = NaN;
        for (const candidata of linhas.slice(i, Math.min(linhas.length, i + 8))) {
          const valores = candidata.match(/(?:R\$\s*)?(\d{1,3}(?:[.,]\d{3})*[.,]\d{2})/g) || [];
          if (valores.length) { preco = this._parseBR(valores[valores.length - 1].replace(/R\$\s*/i, '')); break; }
        }
        if (this._itemValido(nome, Number(qtdMatch[2]), preco) && !vistos.has(nome)) {
          vistos.add(nome);
          itens.push({ nome, quantidade: Number(qtdMatch[2]), unidade: 'un', custoUnitario: preco, subtotal: Number(qtdMatch[2]) * preco, ingredienteId: '' });
        }
      }
    }

    // Fallback: extração simples quando nenhum padrão estruturado funcionou
    if (!itens.length) {
      for (const l of linhas) {
        if (l.length < 5) continue;
        if (/^(CNPJ|CPF|TOTAL|DATA|HORA|TROCO|DINHEIRO|CARTAO|PIX|DANFE|NFC|ITEM|QTD|PRECO|DESCONTO|SUBTOTAL|CAIXA|CEST|NCM|ICMS|TRIBUTOS|FONTE|FORMA\s+DE\s+PAGAMENTO|VALOR\s+A\s+PAGAR|VALOR\s+TOTAL|CONSUMIDOR|CONSULTE|PROTOCOLO|COD\b|PROCON|CODECON)/i.test(l)) continue;
        const priceMatch = l.match(/([\d]{1,3}(?:[.,]\d{3})*[.,]\d{2})/g);
        if (!priceMatch) continue;
        const nome = l.replace(/[\d.,*R$%]/g, '').trim().replace(/\s+/g, ' ');
        if (nome.length < 3 || /\b(TRIBUTOS?|IMPOSTO|FEDERAL|ESTADUAL|MUNICIPAL|PAGAMENTO|TROCO|DESCONTO|TOTAL|VALOR|PROTOCOLO)\b/i.test(nome)) continue;
        const cu = this._parseBR(priceMatch[priceMatch.length - 1]);
        if (cu <= 0 || cu > 9999) continue;
        if (!vistos.has(nome)) {
          vistos.add(nome);
          itens.push({ nome, quantidade: 1, unidade: 'un', custoUnitario: cu, subtotal: cu, ingredienteId: '' });
        }
      }
    }

    // A mesma linha pode aparecer em duas fotos sobrepostas. Preserve linhas
    // legítimas com preços diferentes, mas elimine a repetição exata do lote.
    const normalizarNome = nome => String(nome || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const assinaturas = new Set();
    const candidatosBrutos = itensNfce.length ? itensNfce : itens;
    const porCodigo = new Map();
    const semCodigo = [];
    for (const item of candidatosBrutos) {
      if (item._ocrCodigo) {
        const anterior = porCodigo.get(item._ocrCodigo);
        if (!anterior || (item._ocrScore || 0) >= (anterior._ocrScore || 0)) porCodigo.set(item._ocrCodigo, item);
      }
      else semCodigo.push(item);
    }
    const candidatos = [...porCodigo.values(), ...semCodigo].map(item => {
      const { _ocrCodigo, _ocrScore, ...limpo } = item;
      return limpo;
    });
    const itensUnicos = candidatos.filter(item => {
      const assinatura = `${normalizarNome(item.nome)}|${item.quantidade}|${item.unidade}|${item.custoUnitario}`;
      if (assinaturas.has(assinatura)) return false;
      assinaturas.add(assinatura);
      return true;
    });
    const cnpj = (texto.match(/CNPJ\s*[:.]?\s*([\d./-]{14,18})/i) || [])[1] || '';
    const chaveAcesso = (texto.replace(/\s/g, '').match(/\d{44}/) || [])[0] || '';
    return { itens: itensUnicos, total, cnpj, chaveAcesso };
  },

  matchIngrediente(nomeItem, ingredientes) {
    const nome = (nomeItem || '').toLowerCase().trim();
    // Exato
    let found = ingredientes.find(i => i.nome.toLowerCase() === nome);
    if (found) return found;
    // Começa com primeiras 4 letras do ingrediente
    found = ingredientes.find(i => {
      const prefix = i.nome.toLowerCase().slice(0, 4);
      return prefix.length >= 3 && nome.includes(prefix);
    });
    if (found) return found;
    // Ingrediente contém primeira palavra do item
    const palavra = nome.split(/\s+/)[0];
    if (palavra.length >= 4) {
      found = ingredientes.find(i => i.nome.toLowerCase().includes(palavra));
    }
    return found || null;
  },

  _parseBR(s) {
    const valor = String(s ?? '').trim().replace(/[^\d,.-]/g, '');
    if (!valor) return 0;
    const ultimaVirgula = valor.lastIndexOf(',');
    const ultimoPonto = valor.lastIndexOf('.');
    let normalizado = valor;
    if (ultimaVirgula >= 0 && ultimoPonto >= 0) {
      // Aceita tanto 1.234,56 quanto 1,234.56.
      normalizado = ultimaVirgula > ultimoPonto
        ? valor.replace(/\./g, '').replace(',', '.')
        : valor.replace(/,/g, '');
    } else if (ultimaVirgula >= 0) {
      normalizado = valor.replace(',', '.');
    }
    return Number(normalizado) || 0;
  },

  _itemValido(nome, qty, cu) {
    return nome.length >= 3 && qty > 0 && cu > 0
      && !/^(?:PC|P[CÇ]|UN|KG|G|GR|L|LT|ML|CX|SC|PT|LA)\s*[xX×]?(?:\s+KG)?$/i.test(nome.trim())
      && !/\b(TRIBUTOS?|IMPOSTO|FEDERAL|ESTADUAL|MUNICIPAL|PAGAMENTO|PROTOCOLO|DESCONTO|SUBTOTAL|VALOR\s+A\s+PAGAR)\b/i.test(nome);
  },
};
