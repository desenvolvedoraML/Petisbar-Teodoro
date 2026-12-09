import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../../js/origem-pedido.js', import.meta.url), 'utf8');
function page({ search = '', referrer = '', storage = new Map() } = {}) {
  return runInNewContext(script + '\nOrigemPedido', {
    URL,
    URLSearchParams,
    location: { search, origin: 'https://petisbarteodoro.com.br' },
    document: { referrer },
    sessionStorage: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
    },
  });
}

test('classifica o primeiro canal da sessão e o conserva nas páginas seguintes', () => {
  const storage = new Map();
  assert.equal(page({ search: '?utm_source=Instagram', referrer: 'https://google.com', storage }).channel, 'Instagram');
  assert.equal(page({ referrer: 'https://petisbarteodoro.com.br/index.html', storage }).resolve('WhatsApp', false), 'Instagram');
});

test('reconhece os canais e aceita autodeclaração quando o navegador omite a origem', () => {
  assert.equal(page({ referrer: 'https://www.google.com.br/search?q=petisbar' }).channel, 'Google');
  assert.equal(page({ referrer: 'https://wa.me/' }).channel, 'WhatsApp');
  assert.equal(page({ referrer: 'https://instagram.com.example.org/' }).channel, 'Outro canal');
  assert.equal(page({ search: '?utm_source=parceiro&utm_campaign=verao' }).channel, 'Outro canal');
  assert.equal(page().resolve('WhatsApp', false), 'WhatsApp');
  assert.equal(page().resolve('', false), 'Sem referência');
  assert.equal(page().resolve('', true), 'Mesa QR');
});
