import { isWhatsAppConfigured, sendWhatsAppTemplate } from './whatsapp-client.js';

// Avisos automáticos ao cliente pelos templates de utilidade aprovados na Meta.
// Nomes fixos: cadastrar na Meta exatamente assim (pt_BR), com os parâmetros
// na ordem montada em buildOrderNotification abaixo.
export const ORDER_WHATSAPP_TEMPLATES = {
  received: 'pedido_recebido',
  confirmed: 'pedido_confirmado',
  outForDelivery: 'pedido_saiu_entrega',
  readyForPickup: 'pedido_pronto_retirada',
  cancelled: 'pedido_cancelado',
};

const firstName = name => String(name || '').trim().split(/\s+/)[0] || 'cliente';
const money = value => `R$ ${Number(value || 0).toFixed(2).replace('.', ',')}`;

// Telefone do pedido vem como digitado no cardápio (DDD + número, às vezes
// com 55). A Meta espera só dígitos com DDI: 55 + DDD + número.
export function normalizeWhatsAppRecipient(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) return digits;
  return null;
}

function itemsSummary(items) {
  const parts = (items || [])
    .filter(item => item?.name)
    .map(item => `${Number(item.quantity || 1)}x ${item.name}`);
  return parts.length ? parts.join(' + ') : 'seu pedido';
}

// Monta { templateName, parameters } para um evento do pedido, ou null quando
// o status não gera aviso. `event` é 'received' na criação do pedido; nos
// demais casos vale o novo status.
export function buildOrderNotification({ event, status, fulfillmentType, clientName, items, total }) {
  const name = firstName(clientName);
  if (event === 'received') {
    return { templateName: ORDER_WHATSAPP_TEMPLATES.received, parameters: [name, itemsSummary(items), money(total)] };
  }
  switch (status) {
    case 'Confirmado':
    case 'Em Produção':
      return { templateName: ORDER_WHATSAPP_TEMPLATES.confirmed, parameters: [name, '30 a 60 minutos'] };
    case 'Pronto':
      return fulfillmentType === 'retirada'
        ? { templateName: ORDER_WHATSAPP_TEMPLATES.readyForPickup, parameters: [name] }
        : null;
    case 'Saiu para Entrega':
      return { templateName: ORDER_WHATSAPP_TEMPLATES.outForDelivery, parameters: [name, '20'] };
    case 'Cancelado':
      return { templateName: ORDER_WHATSAPP_TEMPLATES.cancelled, parameters: [name] };
    default:
      return null;
  }
}

// Envia o aviso sem nunca derrubar o fluxo do pedido: integração desligada,
// telefone inválido ou falha da Meta só geram log de quem chamou.
export async function notifyCustomerWhatsApp({ phone, ...order }) {
  const notification = buildOrderNotification(order);
  if (!notification) return { sent: false, reason: 'no_template_for_status' };
  if (!isWhatsAppConfigured()) return { sent: false, reason: 'whatsapp_provider_not_configured' };
  const to = normalizeWhatsAppRecipient(phone);
  if (!to) return { sent: false, reason: 'invalid_whatsapp_recipient' };
  return sendWhatsAppTemplate({
    to,
    templateName: notification.templateName,
    components: [{
      type: 'body',
      parameters: notification.parameters.map(text => ({ type: 'text', text: String(text) })),
    }],
  });
}
