import { config } from '../config.js';

export function isWhatsAppConfigured() {
  return Boolean(config.WHATSAPP_ENABLED && config.WHATSAPP_PHONE_NUMBER_ID && config.WHATSAPP_ACCESS_TOKEN && config.WHATSAPP_VERIFY_TOKEN);
}

export function buildTemplatePayload({ to, templateName, languageCode = 'pt_BR', components = [] }) {
  if (!/^\d{8,15}$/.test(String(to))) throw Object.assign(new Error('invalid_whatsapp_recipient'), { code: 'invalid_whatsapp_recipient', statusCode: 400 });
  if (!/^[a-z0-9_]{1,100}$/i.test(String(templateName))) throw Object.assign(new Error('invalid_whatsapp_template'), { code: 'invalid_whatsapp_template', statusCode: 400 });
  if (!/^[a-z]{2}_[A-Z]{2}$/.test(String(languageCode))) throw Object.assign(new Error('invalid_whatsapp_language'), { code: 'invalid_whatsapp_language', statusCode: 400 });
  if (!Array.isArray(components)) throw Object.assign(new Error('invalid_whatsapp_components'), { code: 'invalid_whatsapp_components', statusCode: 400 });
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to: String(to), type: 'template', template: { name: String(templateName), language: { code: String(languageCode) }, ...(components.length ? { components } : {}) } };
}

export async function sendWhatsAppTemplate(input) {
  if (!isWhatsAppConfigured()) return { sent: false, reason: 'whatsapp_provider_not_configured' };
  const response = await fetch(`https://graph.facebook.com/${config.WHATSAPP_GRAPH_API_VERSION}/${config.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(buildTemplatePayload(input)),
    signal: AbortSignal.timeout(10000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`whatsapp_provider_error_${response.status}`);
    error.code = 'whatsapp_provider_error';
    error.statusCode = response.status >= 500 ? 502 : 400;
    error.provider = body?.error?.code || null;
    throw error;
  }
  return { sent: true, provider: 'meta', messageId: body?.messages?.[0]?.id || null };
}
