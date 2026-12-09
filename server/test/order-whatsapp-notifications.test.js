import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
process.env.APP_ORIGIN ||= 'http://localhost:3000';
process.env.COOKIE_SECRET ||= 'test-cookie-secret-with-at-least-32-characters';
process.env.NODE_ENV = 'test';

const { buildOrderNotification, normalizeWhatsAppRecipient, notifyCustomerWhatsApp } =
  await import('../src/services/order-whatsapp-notifications.js');

test('normaliza telefone brasileiro para o formato da Meta', () => {
  assert.equal(normalizeWhatsAppRecipient('(21) 97495-6178'), '5521974956178');
  assert.equal(normalizeWhatsAppRecipient('5521974956178'), '5521974956178');
  assert.equal(normalizeWhatsAppRecipient('123'), null);
  assert.equal(normalizeWhatsAppRecipient(''), null);
});

test('pedido recebido monta template com nome, itens e total', () => {
  assert.deepEqual(buildOrderNotification({
    event: 'received', clientName: 'Maria Silva', total: 44.9,
    items: [{ name: 'Batata de Strogonoff de Frango', quantity: 1 }, { name: 'Batidinha de Açaí 300ml', quantity: 1 }],
  }), {
    templateName: 'pedido_recebido',
    parameters: ['Maria', '1x Batata de Strogonoff de Frango + 1x Batidinha de Açaí 300ml', 'R$ 44,90'],
  });
});

test('status mapeiam para os templates de utilidade', () => {
  assert.equal(buildOrderNotification({ status: 'Confirmado', clientName: 'Maria' }).templateName, 'pedido_confirmado');
  assert.equal(buildOrderNotification({ status: 'Saiu para Entrega', clientName: 'Maria' }).templateName, 'pedido_saiu_entrega');
  assert.equal(buildOrderNotification({ status: 'Pronto', fulfillmentType: 'retirada', clientName: 'Maria' }).templateName, 'pedido_pronto_retirada');
  assert.equal(buildOrderNotification({ status: 'Pronto', fulfillmentType: 'entrega', clientName: 'Maria' }), null);
  assert.equal(buildOrderNotification({ status: 'Cancelado', clientName: 'Maria' }).templateName, 'pedido_cancelado');
  assert.equal(buildOrderNotification({ status: 'Novo', clientName: 'Maria' }), null);
});

test('sem integração configurada, aviso não envia nem quebra o pedido', async () => {
  const result = await notifyCustomerWhatsApp({ event: 'received', phone: '21974956178', clientName: 'Maria', items: [], total: 10 });
  assert.deepEqual(result, { sent: false, reason: 'whatsapp_provider_not_configured' });
});
