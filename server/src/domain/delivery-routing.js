const clean = value => String(value || '').trim();

export function normalizeArea(address = {}) {
  const district = clean(address.district);
  const city = clean(address.city);
  const postalCode = clean(address.postalCode || address.postal_code).replace(/\D/g, '');
  const label = district || city || (postalCode ? `CEP ${postalCode.slice(0, 5)}` : 'Área não informada');
  const key = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'area-nao-informada';
  return { key, label, postalCode };
}

function stopOrder(a, b) {
  return `${a.postalCode || ''}|${a.street || ''}|${a.number || ''}`
    .localeCompare(`${b.postalCode || ''}|${b.street || ''}|${b.number || ''}`, 'pt-BR', { numeric: true });
}

/**
 * Allocates whole areas to drivers before distributing a second area to any
 * driver. This keeps two drivers from being sent to the same neighborhood as
 * long as the number of areas does not exceed the available drivers.
 */
export function allocateDeliveryRoutes({ orders = [], drivers = [] } = {}) {
  const availableDrivers = drivers.filter(driver => driver.active !== false && driver.available !== false);
  const groups = new Map();
  for (const order of orders) {
    const area = normalizeArea(order.deliveryAddress || order.delivery_address || {});
    const stop = { ...order, ...area };
    if (!groups.has(area.key)) groups.set(area.key, { ...area, orders: [] });
    groups.get(area.key).orders.push(stop);
  }

  const areas = [...groups.values()].sort((a, b) => b.orders.length - a.orders.length || a.label.localeCompare(b.label, 'pt-BR'));
  const buckets = availableDrivers.map(driver => ({ driver, orders: [], areas: [] }));
  for (const area of areas) {
    if (!buckets.length) break;
    const bucket = buckets.slice().sort((a, b) => a.orders.length - b.orders.length || a.areas.length - b.areas.length)[0];
    bucket.areas.push(area);
    bucket.orders.push(...area.orders);
  }

  const routes = buckets.filter(bucket => bucket.orders.length).map((bucket, index) => ({
    routeIndex: index + 1,
    driver: bucket.driver,
    areaKeys: bucket.areas.map(area => area.key),
    areaLabels: bucket.areas.map(area => area.label),
    stops: bucket.orders.sort(stopOrder).map((order, sequence) => ({ ...order, sequence: sequence + 1 })),
  }));
  const assigned = new Set(routes.flatMap(route => route.stops.map(stop => stop.orderId || stop.id)));
  return {
    routes,
    unassigned: orders.filter(order => !assigned.has(order.orderId || order.id)),
  };
}

/** Read a typed order number, PB- number, or validated EAN-13 printed on a comanda. */
export function orderNumberFromBarcode(value) {
  const normalized = String(value || '').trim().toUpperCase().replace(/\s+/g, '');
  const manual = normalized.match(/^(?:PB-?)?(\d{1,12})$/);
  if (manual) return Number(manual[1]) || null;
  if (!/^\d{13}$/.test(normalized)) return null;

  const payload = normalized.slice(0, 12);
  const sum = [...payload].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  const checkDigit = (10 - sum % 10) % 10;
  if (checkDigit !== Number(normalized[12])) return null;
  return Number(payload) || null;
}

const deliveryRouteTransitions = new Map([
  ['rascunho', ['confirmada', 'cancelada']],
  ['confirmada', ['em_rota', 'cancelada']],
  ['em_rota', []],
  ['cancelada', []],
]);

export function canTransitionDeliveryRoute(current, next) {
  if (!deliveryRouteTransitions.has(current)) return false;
  return current === next || deliveryRouteTransitions.get(current).includes(next);
}
