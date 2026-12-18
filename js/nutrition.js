// Shared by the classic ERP scripts and the API. No mutation of the stock recipe.
globalThis.Nutrition = (() => {
  const keys = ['kcal', 'protein', 'carbs', 'fat'];
  const vector = fn => Object.fromEntries(keys.map(k => [k, fn(k)]));
  const scale = (values, factor) => vector(k => values[k] * factor);
  const unit = value => String(value).trim().toLowerCase();
  function measure(q, u) {
    if (!(q > 0)) return null;
    switch (unit(u)) {
      case 'kg': return [q * 1000, 'g'];
      case 'l': return [q * 1000, 'ml'];
      case 'g': case 'ml': return [+q, unit(u)];
      case 'un': case 'und': case 'unidade': return [+q, 'un'];
      default: return null;
    }
  }

  function convert(q, u, target, density) {
    const [amount, from] = measure(q, u) || [];
    if (!amount || !target) return null;
    if (from === target) return amount;
    if (!density || from === 'un' || target === 'un') return null;
    return from === 'g' ? amount / density : amount * density;
  }

  function calculate(sheet, ingredients, cards = [], path = new Set()) {
    const n = sheet.nutrition || {};
    const missing = new Set();
    const total = vector(() => 0);
    let count = 0;
    const add = values => {
      count++;
      for (const k of keys) total[k] += values[k];
    };
    const rows = sheet.itens || sheet.items || [];
    const oil = n.oilId && n.oilGrams != null;
    let oilUsed = false;
    if (!!n.oilId !== (n.oilGrams != null)) missing.add('Informe óleo e absorção');
    for (const row of rows) {
      if (row.isPackaging) continue;
      const id = row.ingredienteId || row.ingredientId;
      const prepId = row.preparacaoId || row.preparationId;
      const q = row.quantidade ?? row.quantity;
      const u = row.unidade || row.unit;
      if (Boolean(id) === Boolean(prepId)) {
        missing.add(row.itemName || 'Componente sem vínculo único');
        continue;
      }
      if (prepId) {
        const prep = cards.find(c => c.id === prepId && c.recipeType === 'preparation');
        const output = prep && measure(prep.outputYield, prep.outputUnit);
        const amount = output && convert(q, u, output[1], prep.nutrition?.density);
        if (!amount || path.size >= 32 || path.has(prepId) || prep.status !== 'ready') {
          missing.add(prep?.name || prepId);
          continue;
        }
        const sub = calculate(prep, ingredients, cards, new Set([...path, prepId]));
        if (sub.recipe) add(scale(sub.recipe, amount / output[0]));
        else sub.missing.forEach(m => missing.add(m));
        continue;
      }
      const ing = ingredients.find(i => i.id === id);
      const data = ing?.nutrition;
      if (data?.status === 'na' || /^(embalagem|embalagens|descartáveis|materiais de limpeza)$/i.test(ing?.categoria?.trim())) continue;
      let amount = convert(q, u, data?.base, data?.density);
      if (measure(q, u)?.[1] === 'un' && data?.unitSize) amount = q * data.unitSize;
      // Replace the frying oil line only for nutrition. Never add it twice.
      if (oil && id === n.oilId) {
        if (oilUsed) missing.add('Óleo duplicado');
        oilUsed = true;
        if (n.oilGrams === 0) continue;
        amount = convert(n.oilGrams, 'g', data?.base, data?.density);
        const available = convert(q, u, 'g', data?.density);
        if (available && n.oilGrams > available) missing.add('Absorção maior que o óleo utilizado');
      }
      if (!amount || data?.status !== 'complete' || !keys.every(k => Number.isFinite(data[k]) && data[k] >= 0)) {
        missing.add(ing?.nome || id);
      } else add(scale(data, amount / 100));
    }
    if (oil && !oilUsed) missing.add('Óleo ausente na ficha');
    if (!count && !missing.size) missing.add('Sem ingredientes comestíveis');
    // Measured yield already incorporates losses. A declared loss alone cannot
    // distinguish evaporation from discarded food.
    const output = sheet.recipeType ? measure(sheet.outputYield, sheet.outputUnit) : measure(n.output, n.unit);
    const portions = n.portions ?? (output?.[1] === 'un' ? output[0] : sheet.rendimento);
    const portion = n.portionSize || (output && output[1] !== 'un' && portions ? output[0] / portions : null);
    const size = output && output[1] !== 'un' ? output[0] : portion && portions ? portion * portions : null;
    if (size && portions && portion && portion * portions > size + 1e-6) missing.add('Porções excedem o rendimento');
    if (!keys.every(k => Number.isFinite(total[k]))) missing.add('Valores fora do limite');
    const recipe = missing.size ? null : total;
    const factor = portion && size ? portion / size : portions ? 1 / portions : null;
    return { recipe, serving: recipe && factor ? scale(recipe, factor) : null,
      hundred: recipe && size ? scale(recipe, 100 / size) : null,
      unit: size ? (output && output[1] !== 'un' ? output[1] : n.unit || 'g') : null,
      missing: [...missing] };
  }

  function selection(lines, products, sheets, ingredients, cards = []) {
    const total = vector(() => 0);
    const missing = new Set();
    if (!lines.length) missing.add('Seleção vazia');
    for (const {productId, quantity = 1, options = {}} of lines) {
      const product = products.find(p => p.id === productId);
      if (!product) missing.add(productId);
      const groups = product?.optionGroups || [];
      let base = productId;
      const extras = [];
      for (const key of Object.keys(options)) {
        if (key !== 'note' && !groups.some(g => g.key === key)) missing.add(key);
      }
      for (const group of groups) {
        const values = [options[group.key] ?? []].flat();
        if ((group.required && !values.length) || (group.type === 'radio' && values.length > 1)
            || new Set(values).size !== values.length) missing.add(group.label || group.key);
        for (const value of values) {
          const choice = group.options.find(o => o.value === value);
          if (!choice) {
            missing.add(group.key);
            continue;
          }
          // Legacy sodas and drinks have a linked price but stockMode=none.
          const mode = ['add','replace'].includes(choice.stockMode) ? choice.stockMode : choice.priceMode;
          if (mode === 'replace' && choice.priceProductId && base === productId) base = choice.priceProductId;
          else if (mode === 'add' && choice.priceProductId) extras.push(choice.priceProductId);
          else if (mode !== 'base' || group.type === 'checkbox' ||
            (group.options.filter(o => o.priceMode === 'base').length > 1 && !['natural','none','sem-pacoca'].includes(value)))
            missing.add(choice.label || value);
        }
      }
      for (const id of [base, ...extras]) {
        const sheet = sheets.find(s => s.produtoId === id) || cards.find(c => c.productId === id && c.status === 'ready' && c.recipeType === 'product');
        const result = sheet && calculate(sheet, ingredients, cards);
        if (!result?.serving || !(quantity > 0)) {
          missing.add(products.find(p => p.id === id)?.nome || id);
          result?.missing.forEach(m => missing.add(m));
        } else for (const k of keys) total[k] += result.serving[k] * quantity;
      }
    }
    return {total: missing.size ? null : total, missing: [...missing]};
  }
  return { keys, calculate, selection };
})();
