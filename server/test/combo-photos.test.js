import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { comboPhotoUrl } from '../src/domain/combo-photos.js';

const groups = (quantity, hasAcai) => [
  { code: quantity === 1 ? 'pote' : 'potes', requiredQuantity: quantity, maxQuantity: quantity, products: [{ active: true, category: 'BATATAS RECHEADAS' }] },
  { code: hasAcai ? (quantity === 1 ? 'batidinha' : 'batidinhas') : 'refrigerantes', requiredQuantity: quantity, maxQuantity: quantity,
    products: [{ active: true, category: hasAcai ? 'Açaí' : 'Refrigerantes' }] },
];

test('as quatro fotos correspondem ao código e à composição do combo e os arquivos existem', () => {
  for (const [code, name, quantity, hasAcai] of [
    ['SOLO-COMPLETO', 'solo-completo', 1, true], ['PRA-DIVIDIR', 'pra-dividir-ou-nao', 2, true],
    ['CASAL-ECONOMICO', 'casal-economico', 2, false], ['FAMILIA-PETISBAR', 'familia-petisbar', 4, false],
  ]) {
    const path = comboPhotoUrl({ code, rule_type: 'combo' }, groups(quantity, hasAcai).reverse());
    assert.equal(path, './assets/combos/' + name + '.webp');
    const bytes = readFileSync(new URL('../../' + path, import.meta.url));
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
  }
});
test('uma mudança de quantidade, categoria ou regra não reutiliza a foto errada', () => {
  const promo = { code: 'FAMILIA-PETISBAR', rule_type: 'combo' };
  assert.equal(comboPhotoUrl(promo, groups(2, false)), null);
  const modified = groups(4, false);
  modified[1].products.push({ active: true, category: 'Águas' });
  assert.equal(comboPhotoUrl(promo, modified), null);
  assert.equal(comboPhotoUrl({ ...promo, rule_type: 'fixed' }, groups(4, false)), null);
  assert.equal(comboPhotoUrl({ ...promo, code: 'OUTRO-COMBO' }, groups(4, false)), null);
});
