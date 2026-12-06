const terminal = new Set(['rejected', 'cancelled', 'canceled', 'refunded', 'failed', 'expired', 'charged_back']);

export function publicPixState(order, payment) {
  if (order.payment_method !== 'Pix' || order.status === 'Cancelado') return null;
  const status = payment?.status;
  if (terminal.has(status)) return 'unavailable';
  if (order.status === 'Pago') return 'paid';
  if (['Confirmado', 'Em Produção', 'Pronto', 'Saiu para Entrega', 'Entregue', 'Concluído'].includes(order.status)) {
    return ['approved', 'processed', 'paid'].includes(status) ? 'paid' : null;
  }
  if (!['Novo', 'Aguardando Pagamento'].includes(order.status)) return null;
  if (['approved', 'processed', 'paid', 'in_process', 'processing'].includes(status)) return 'confirming';
  return 'action';
}
