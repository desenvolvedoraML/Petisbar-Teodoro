import { config } from '../config.js';

// Envio de templates via YCloud (parceiro oficial da Meta em coexistência:
// o número segue no app WhatsApp Business do celular e também na API).
// Docs: POST https://api.ycloud.com/v2/whatsapp/messages com header X-API-Key.

export function isWhatsAppConfigured() {
  return Boolean(config.WHATSAPP_ENABLED && config.YCLOUD_API_KEY && config.WHATSAPP_FROM_NUMBER);
}

function toE164(digits) {
  return `+${String(digits).replace(/\D/g, '')}`;
}

export function buildTemplatePayload({ to, templateName, languageCode = 'pt_BR', components = [] }) {
  if (!/^\d{8,15}$/.test(String(to))) throw Object.assign(new Error('invalid_whatsapp_recipient'), { code: 'invalid_whatsapp_recipient', statusCode: 400 });
  if (!/^[a-z0-9_]{1,100}$/i.test(String(templateName))) throw Object.assign(new Error('invalid_whatsapp_template'), { code: 'invalid_whatsapp_template', statusCode: 400 });
  if (!/^[a-z]{2}_[A-Z]{2}$/.test(String(languageCode))) throw Object.assign(new Error('invalid_whatsapp_language'), { code: 'invalid_whatsapp_language', statusCode: 400 });
  if (!Array.isArray(components)) throw Object.assign(new Error('invalid_whatsapp_components'), { code: 'invalid_whatsapp_components', statusCode: 400 });
  return {
    from: toE164(config.WHATSAPP_FROM_NUMBER),
    to: toE164(to),
    type: 'template',
    template: {
      name: String(templateName),
      language: { code: String(languageCode), policy: 'deterministic' },
      ...(components.length ? { components } : {}),
    },
  };
}

export async function sendWhatsAppTemplate(input) {
  if (!isWhatsAppConfigured()) return { sent: false, reason: 'whatsapp_provider_not_configured' };
  const response = await fetch('https://api.ycloud.com/v2/whatsapp/messages', {
    method: 'POST',
    headers: { 'X-API-Key': config.YCLOUD_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(buildTemplatePayload(input)),
    signal: AbortSignal.timeout(10000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`whatsapp_provider_error_${response.status}`);
    error.code = 'whatsapp_provider_error';
    error.statusCode = response.status >= 500 ? 502 : 400;
    error.provider = body?.error?.code || body?.code || null;
    throw error;
  }
  return { sent: true, provider: 'ycloud', messageId: body?.id || null };
}
