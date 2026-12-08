import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://test:test@localhost/test';
process.env.APP_ORIGIN ||= 'http://localhost:3000';
process.env.COOKIE_SECRET ||= 'test-cookie-secret-with-at-least-32-characters';
process.env.NODE_ENV = 'test';

const { buildTemplatePayload } = await import('../src/services/whatsapp-client.js');

test('constrói payload de template da Meta sem expor credenciais', () => {
  assert.deepEqual(buildTemplatePayload({ to: '5521975816050', templateName: 'pedido_status', components: [{ type: 'body', parameters: [{ type: 'text', text: '123' }] }] }), {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: '5521975816050',
    type: 'template',
    template: { name: 'pedido_status', language: { code: 'pt_BR' }, components: [{ type: 'body', parameters: [{ type: 'text', text: '123' }] }] },
  });
});

test('rejeita destinatário e template inválidos antes de chamar a Meta', () => {
  assert.throws(() => buildTemplatePayload({ to: '55123', templateName: 'pedido status' }), { code: 'invalid_whatsapp_recipient' });
  assert.throws(() => buildTemplatePayload({ to: '5521975816050', templateName: 'pedido status' }), { code: 'invalid_whatsapp_template' });
});
