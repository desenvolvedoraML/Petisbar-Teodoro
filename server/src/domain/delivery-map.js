import { normalizeArea } from './delivery-routing.js';

const clean = value => String(value || '').trim();

export const DEFAULT_DELIVERY_ORIGIN = 'Santa Rosa, Niterói, RJ';
export const MAX_ROUTE_STOPS = 10;

/** Human-readable one-line address used on the map, in links and for the driver. */
export function formatDeliveryAddress(address = {}) {
  const street = clean(address.street);
  const number = clean(address.number);
  const complement = clean(address.complement);
  const district = clean(address.district);
  const city = clean(address.city);
  const postalCode = clean(address.postalCode || address.postal_code).replace(/\D/g, '');
  const parts = [];
  if (street) parts.push(number ? `${street}, ${number}` : street);
  if (complement) parts.push(complement);
  if (district) parts.push(district);
  if (city) parts.push(city);
  if (postalCode.length === 8) parts.push(`CEP ${postalCode.slice(0, 5)}-${postalCode.slice(5)}`);
  return parts.join(' - ');
}

export function googleMapsPlaceUrl(addressText) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressText)}`;
}

export function wazeUrl(addressText) {
  return `https://waze.com/ul?q=${encodeURIComponent(addressText)}&navigate=yes`;
}

/**
 * Google Maps directions link with every stop, in order. Without an origin
 * the driver's phone uses its own location, which is where the route starts.
 */
export function routeMapsUrl(addressTexts, origin = '') {
  const stops = (addressTexts || []).map(clean).filter(Boolean).slice(0, MAX_ROUTE_STOPS);
  if (!stops.length) return '';
  const params = new URLSearchParams({ api: '1', travelmode: 'driving', destination: stops[stops.length - 1] });
  if (clean(origin)) params.set('origin', clean(origin));
  if (stops.length > 1) params.set('waypoints', stops.slice(0, -1).join('|'));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/** Embeddable map (no API key) showing the route through the selected stops. */
export function routeEmbedUrl(addressTexts, origin = DEFAULT_DELIVERY_ORIGIN) {
  const stops = (addressTexts || []).map(clean).filter(Boolean).slice(0, MAX_ROUTE_STOPS);
  if (!stops.length) return '';
  const params = new URLSearchParams({ output: 'embed', daddr: stops.join(' to:') });
  if (clean(origin)) params.set('saddr', clean(origin));
  return `https://maps.google.com/maps?${params.toString()}`;
}

/** WhatsApp deep link that sends the driver the stop list plus the route link. */
export function whatsappRouteUrl(phone, { routeNumber, stops = [], mapsUrl = '' } = {}) {
  let digits = clean(phone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  const lines = [`🛵 Rota #${routeNumber} — Petisbar Teodoro`, ''];
  stops.forEach((stop, index) => {
    lines.push(`${index + 1}. Pedido #${stop.orderNumber} — ${stop.clientName || 'Cliente'}`);
    if (stop.addressText) lines.push(`   ${stop.addressText}`);
    if (stop.phone) lines.push(`   Tel: ${stop.phone}`);
  });
  if (mapsUrl) lines.push('', `Rota no mapa: ${mapsUrl}`);
  return `https://wa.me/${digits}?text=${encodeURIComponent(lines.join('\n'))}`;
}

function postalPrefix(order) {
  const digits = clean(order.postalCode || order.deliveryAddress?.postalCode || order.delivery_address?.postalCode).replace(/\D/g, '');
  return digits.length >= 5 ? Number(digits.slice(0, 5)) : null;
}

/**
 * Proximity without stored coordinates: same neighborhood first, then the
 * nearest CEP prefix (CEPs grow street by street, so close prefixes are
 * physically close), then oldest order first so nothing waits forever.
 */
function proximityRank(seed, candidate) {
  const sameArea = seed.areaKey && seed.areaKey === candidate.areaKey ? 0 : 1;
  const seedCep = postalPrefix(seed);
  const candidateCep = postalPrefix(candidate);
  const cepDistance = seedCep != null && candidateCep != null ? Math.abs(seedCep - candidateCep) : Number.MAX_SAFE_INTEGER;
  return [sameArea, cepDistance];
}

export function annotateMapOrder(order) {
  const address = order.deliveryAddress || order.delivery_address || {};
  const area = normalizeArea(address);
  const addressText = formatDeliveryAddress(address);
  return {
    ...order,
    areaKey: area.key,
    areaLabel: area.label,
    postalCode: area.postalCode,
    addressText,
    mapsUrl: addressText ? googleMapsPlaceUrl(addressText) : '',
    wazeUrl: addressText ? wazeUrl(addressText) : '',
  };
}

export function groupOrdersByArea(orders = []) {
  const groups = new Map();
  for (const order of orders) {
    if (!groups.has(order.areaKey)) groups.set(order.areaKey, { areaKey: order.areaKey, areaLabel: order.areaLabel, orders: [] });
    groups.get(order.areaKey).orders.push(order);
  }
  return [...groups.values()].sort((a, b) => b.orders.length - a.orders.length || a.areaLabel.localeCompare(b.areaLabel, 'pt-BR'));
}

/**
 * Suggested dispatch batches: seed with the oldest waiting order and fill the
 * batch with the closest orders, up to maxStops per motoboy trip.
 */
export function suggestDeliveryBatches(orders = [], maxStops = 4) {
  const limit = Math.max(1, Math.min(Number(maxStops) || 4, MAX_ROUTE_STOPS));
  const remaining = [...orders];
  const batches = [];
  while (remaining.length) {
    const seed = remaining.shift();
    const batch = [seed];
    while (batch.length < limit && remaining.length) {
      let bestIndex = 0;
      let bestRank = null;
      remaining.forEach((candidate, index) => {
        const rank = proximityRank(seed, candidate);
        if (!bestRank || rank[0] < bestRank[0] || (rank[0] === bestRank[0] && rank[1] < bestRank[1])) {
          bestRank = rank;
          bestIndex = index;
        }
      });
      batch.push(remaining.splice(bestIndex, 1)[0]);
    }
    batches.push({
      orderIds: batch.map(order => order.id),
      areaLabels: [...new Set(batch.map(order => order.areaLabel))],
      orders: batch,
    });
  }
  return batches;
}
