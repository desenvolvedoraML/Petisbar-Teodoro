const NutritionUI = {
  fields(data, specs) {
    return specs.map(([key, label, type, min = 0]) => {
      const value = data?.[key] ?? '';
      const attr = `class="form-input" data-nutrient="${key}"`;
      const control = Array.isArray(type)
        ? `<select ${attr}>${type.map(([id, name]) =>
          `<option value="${Utils.escapeHtml(id)}" ${id === value ? 'selected' : ''}>${Utils.escapeHtml(name)}</option>`).join('')}</select>`
        : `<input ${attr} type="${type || 'number'}" value="${Utils.escapeHtml(String(value))}"
          min="${min}" step="${key === 'portions' ? 1 : 'any'}" ${key === 'loss' ? 'max="100"' : ''}>`;
      return `<label class="form-label">${label}${control}</label>`;
    }).join('');
  },

  read(root) {
    const data = {};
    for (const input of root.querySelectorAll('[data-nutrient]')) {
      if (input.value.trim()) data[input.dataset.nutrient] = input.type === 'number' ? input.valueAsNumber : input.value.trim();
    }
    return data;
  },

  ingredient(n) {
    return `<details><summary>Nutrição por 100 g ou 100 ml</summary>
      <p>Deixe em branco o que não souber. Use zero apenas quando confirmado.</p>
      <div class="ficha-course-meta">${this.fields(n, [
        ['status','Situação',[['incomplete','Incompleto'],['complete','Completo'],['na','Não aplicável']]],
        ['base','Base',[['g','100 g'],['ml','100 ml']]],
        ['kcal','Energia (kcal)'],['protein','Proteínas (g)'],['carbs','Carboidratos (g)'],['fat','Gorduras totais (g)'],
        ['source','Fonte',[['','Escolha'], ...['TBCA','TACO','Rótulo'].map(s => [s,s])]],
        ['reference','Código ou referência','text'],['state','Estado (cru, cozido…)','text'],['date','Atualização','date'],
        ['density','Densidade (g/ml)','number',0.000001],['unitSize','Conteúdo por unidade (g ou ml da base)','number',0.000001]
      ])}</div></details>`;
  },

  table(result) {
    if (!result.recipe) return `<p role="status">Estimativa incompleta. Confira dados, unidades e vínculos de ${Utils.escapeHtml(result.missing.join(', '))}.</p>`;
    const labels = ['Calorias (kcal)','Proteínas (g)','Carboidratos (g)','Gorduras (g)'];
    return `<div class="ficha-table-wrap"><table class="ficha-table"><thead><tr><th>Indicador</th><th>Receita</th><th>Porção</th><th>100 ${result.unit || 'g/ml'}</th></tr></thead>
      <tbody>${Nutrition.keys.map((key,i) => `<tr><th>${labels[i]}</th>${[result.recipe,result.serving,result.hundred]
        .map(v => `<td>${v ? v[key].toLocaleString('pt-BR',{maximumFractionDigits:2}) : '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      ${result.hundred && result.serving ? '' : '<p>Informe rendimento e porções para completar a tabela.</p>'}`;
  },

  simulator(section, sheet, editor) {
    const product = editor._allProdutos.find(p => p.id === sheet.produtoId);
    if (!product?.optionGroups?.length) return () => {};
    const panel = document.createElement('details');
    panel.innerHTML = '<summary>Simular opções e adicionais por porção</summary>';
    const controls = [];
    for (const group of product.optionGroups) {
      const fieldset = document.createElement('fieldset');
      fieldset.className = 'ficha-course-meta';
      const legend = document.createElement('legend');
      legend.textContent = group.label;
      fieldset.append(legend);
      for (const choice of group.options) {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = group.type === 'checkbox' ? 'checkbox' : 'radio';
        input.name = 'sim-' + group.key;
        input.value = choice.value;
        label.append(input,choice.label);
        fieldset.append(label);
        controls.push({group,input});
      }
      panel.append(fieldset);
    }
    const result = document.createElement('p');
    result.setAttribute('aria-live','polite');
    panel.append(result);
    section.append(panel);
    const update = () => {
      const options = Object.create(null);
      for (const {group,input} of controls) if (input.checked) (options[group.key] ||= []).push(input.value);
      const {total,missing} = Nutrition.selection([{productId:product.id,options}],editor._allProdutos,
        editor._fichas,editor._ingredientes,editor._receitasCurso);
      result.textContent = total
        ? `${Math.round(total.kcal)} kcal · Proteínas ${total.protein.toFixed(1)} g · Carboidratos ${total.carbs.toFixed(1)} g · Gorduras ${total.fat.toFixed(1)} g`
        : 'Confira a seleção e os vínculos de ' + missing.join(', ');
    };
    panel.addEventListener('change',update);
    return update;
  },

  mount(container, sheet, editor, card = false) {
    const options = editor._ingredientes.map(i => [i.id,i.nome]);
    const measures = [['unit','Unidade final',[['g','g'],['ml','ml']]]];
    if (!card) measures.unshift(['output','Rendimento final','number',0.000001]);
    const section = document.createElement('section');
    section.className = 'ficha-preparo';
    section.innerHTML = `<h3>Informação nutricional estimada</h3>
      <details><summary>Porções, perdas e fritura</summary>
      <p>Use o rendimento medido após as perdas. O percentual é informativo. Para fritura, selecione o óleo da ficha e informe somente a parte absorvida.</p>
      <fieldset class="ficha-course-meta" ${editor._canWrite ? '' : 'disabled'}>${this.fields(sheet.nutrition, [
        ...(card ? [] : measures),['portions','Porções','number',1],
        ['portionSize','Porção (g ou ml do rendimento)','number',0.000001],
        ['loss','Perdas (%)'],['density','Densidade (g/ml)','number',0.000001],
        ['oilId','Óleo de fritura',[['','Sem ajuste'],...options]],['oilGrams','Óleo absorvido (g)']
      ])}</fieldset></details><div aria-live="polite"></div>`;
    container.append(section);
    const display = section.querySelector('[aria-live]');
    const simulate = card ? () => {} : this.simulator(section,sheet,editor);
    const refresh = () => {
      simulate();
      const nutrition = this.read(section);
      const draft = {...sheet, nutrition};
      if (card) {
        const field = key => container.querySelector(`[data-card-field="${key}"]`).value;
        draft.outputYield = Number(field('outputYield'));
        draft.outputUnit = field('outputUnit');
        nutrition.unit = draft.outputUnit.trim().toLowerCase().endsWith('l') ? 'ml' : 'g';
        draft.items = [...container.querySelectorAll('[data-course-row]')].map(row => {
          const get = key => row.querySelector(`[data-row-field="${key}"]`).value;
          const same = get('itemName').trim() === row.dataset.originalItemName;
          return {itemName:get('itemName'), ingredientId:same && row.dataset.ingredientId,
            preparationId:same && row.dataset.preparationId, isPackaging:same && row.dataset.isPackaging === 'true',
            quantity:Number(get('quantity')), unit:get('unit')};
        });
      }
      display.innerHTML = this.table(Nutrition.calculate(draft,editor._ingredientes,editor._receitasCurso));
      return nutrition;
    };
    editor._nutritionRefresh = refresh;
    refresh();
    if (!card) section.querySelector('fieldset').addEventListener('input', () => {
      const nutrition = refresh();
      if (section.querySelector(':invalid') || Boolean(nutrition.oilId) !== (nutrition.oilGrams != null)) {
        display.textContent = 'Revise as medidas e o óleo. Ajustes nutricionais ainda não salvos.';
        return;
      }
      sheet.nutrition = nutrition;
      simulate();
      editor._persist(sheet,{debounce:true});
    });
  }
};
