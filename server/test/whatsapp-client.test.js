import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://test:test@localhost/test';
process.env.APP_ORIGIN ||= 'http://localhost:3000';
process.env.COOKIE_SECRET ||= 'test-cookie-secret-with-at-least-32-characters';
process.env.NODE_ENV = 'test';

const { buildTemplatePayload, isWhatsAppConfigured } = await import('../src/services/whatsapp-client.js');

test('constrói payload de template da YCloud sem expor credenciais', () => {
  assert.deepEqual(buildTemplatePayload({ to: '5521974956178', templateName: 'pedido_status', components: [{ type: 'body', parameters: [{ type: 'text', text: '123' }] }] }), {
    from: '+5521974956178',
    to: '+5521974956178',
    type: 'template',
    template: { name: 'pedido_status', language: { code: 'pt_BR', policy: 'deterministic' }, components: [{ type: 'body', parameters: [{ type: 'text', text: '123' }] }] },
  });
});

test('rejeita destinatário e template inválidos antes de chamar a YCloud', () => {
  assert.throws(() => buildTemplatePayload({ to: '55123', templateName: 'pedido status' }), { code: 'invalid_whatsapp_recipient' });
  assert.throws(() => buildTemplatePayload({ to: '5521974956178', templateName: 'pedido status' }), { code: 'invalid_whatsapp_template' });
});

test('sem YCLOUD_API_KEY a integração fica desligada', () => {
  assert.equal(isWhatsAppConfigured(), false);
});
