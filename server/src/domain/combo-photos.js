const photos = new Map([
  ['SOLO-COMPLETO', ['solo-completo', [['pote', 1, 'BATATAS RECHEADAS'], ['batidinha', 1, 'Açaí']]]],
  ['PRA-DIVIDIR', ['pra-dividir-ou-nao', [['potes', 2, 'BATATAS RECHEADAS'], ['batidinhas', 2, 'Açaí']]]],
  ['CASAL-ECONOMICO', ['casal-economico', [['potes', 2, 'BATATAS RECHEADAS'], ['refrigerantes', 2, 'Refrigerantes']]]],
  ['FAMILIA-PETISBAR', ['familia-petisbar', [['potes', 4, 'BATATAS RECHEADAS'], ['refrigerantes', 4, 'Refrigerantes']]]],
]);

// If a combo's composition changes in the ERP, stop showing the old artwork.
export function comboPhotoUrl(promotion, groups) {
  const photo = photos.get(promotion.code);
  if (!photo || promotion.rule_type !== 'combo') return null;
  const [name, contents] = photo;
  if (groups.length !== contents.length) return null;
  for (const [code, quantity, category] of contents) {
    const group = groups.find(item => item.code === code);
    const products = group?.products?.filter(product => product.active);
    if (group?.requiredQuantity !== quantity || group.maxQuantity !== quantity ||
        !products?.length || products.some(product => product.category !== category)) return null;
  }
  return './assets/combos/' + name + '.webp';
}
