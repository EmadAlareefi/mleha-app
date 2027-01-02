/**
 * Decides whether a Salla order shipped outside Saudi Arabia, which makes it
 * ineligible for return or exchange.
 *
 * Lives here rather than in the returns page because the public
 * `/api/orders/lookup` response no longer carries addresses or customer
 * details: the check now runs server-side against the full Salla order and is
 * handed to the browser as a single boolean.
 */

const SAUDI_COUNTRY_CODES = new Set(['SA', 'SAU', 'KSA']);

const SAUDI_COUNTRY_KEYWORDS_EN = [
  'saudi',
  'saudi arabia',
  'kingdom of saudi arabia',
  'ksa',
];

const SAUDI_COUNTRY_KEYWORDS_AR = [
  'السعودية',
  'السعوديه',
  'المملكة العربية السعودية',
  'المملكه العربيه السعوديه',
];

const COUNTRY_FIELD_KEYS = [
  'country',
  'country_code',
  'countryCode',
  'country_en',
  'country_ar',
  'countryArabic',
  'countryEnglish',
  'country_name',
  'countryName',
  'countryNameEn',
  'countryNameAr',
];

const normalizeCountryString = (value: unknown): string | undefined => {
  if (value === null || value === undefined) {
    return undefined;
  }
  const str = String(value).trim();
  return str || undefined;
};

const isSaudiCountryValue = (value: unknown): boolean => {
  const str = normalizeCountryString(value);
  if (!str) {
    return false;
  }

  const lettersOnly = str.replace(/[^A-Za-z]/g, '').toUpperCase();
  if (lettersOnly && SAUDI_COUNTRY_CODES.has(lettersOnly)) {
    return true;
  }

  const lower = str.toLowerCase();
  if (SAUDI_COUNTRY_KEYWORDS_EN.some(keyword => lower.includes(keyword))) {
    return true;
  }

  const arabicOnly = str.replace(/[^ء-ي]/g, '');
  if (arabicOnly && SAUDI_COUNTRY_KEYWORDS_AR.some(keyword => arabicOnly.includes(keyword.replace(/\s+/g, '')))) {
    return true;
  }

  return false;
};

const collectCountryCandidates = (source: unknown): string[] => {
  if (!source || typeof source !== 'object') {
    return [];
  }
  const candidates: string[] = [];
  for (const key of COUNTRY_FIELD_KEYS) {
    const value = (source as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim()) {
      candidates.push(value);
    }
  }
  return candidates;
};

export type OrderDestination = 'domestic' | 'international' | 'unknown';

/** One address: Saudi when any of its country fields says so. */
const addressDestination = (address: unknown): OrderDestination => {
  const candidates = collectCountryCandidates(address);
  if (candidates.length === 0) return 'unknown';
  return candidates.some(isSaudiCountryValue) ? 'domestic' : 'international';
};

/**
 * Where the order's outbound shipments went. Return shipments are skipped:
 * they always end at the store in Saudi Arabia.
 */
export const shipmentsDestination = (shipments: unknown): OrderDestination => {
  if (!Array.isArray(shipments)) return 'unknown';
  const destinations = shipments
    .filter((shipment) => String(shipment?.type ?? '').toLowerCase() !== 'return')
    .map((shipment) => addressDestination(shipment?.ship_to));
  if (destinations.includes('international')) return 'international';
  return destinations.includes('domestic') ? 'domestic' : 'unknown';
};

/**
 * Destination from an order payload alone. Salla's live `GET /orders/{id}`
 * carries neither shipments nor addresses, so it is always 'unknown' there; only
 * webhook payloads (`SallaOrder.rawOrder`) can be judged. Server code deciding
 * on a live order must use `resolveOrderDestination` instead.
 */
export const orderDestination = (order: any): OrderDestination => {
  if (!order || typeof order !== 'object') return 'unknown';

  const destinations = [
    // First, because Salla swaps `shipping.address` and `shipping.pickup_address`
    // once a return is issued, which makes an order sent abroad look Saudi.
    shipmentsDestination(order.shipments),
    addressDestination(order.shipping_address),
    // The delivery address. Not `shipping.pickup_address`: that is the store's own
    // (Saudi) address, which made every order look domestic.
    addressDestination(order.shipping?.address),
    addressDestination(order.shipping),
    addressDestination(order.billing_address),
  ];

  // The customer profile is deliberately not consulted: Salla fills its country
  // from the phone's dial code, and a customer with a foreign number who orders
  // to Saudi Arabia may still return or exchange.
  return destinations.find((destination) => destination !== 'unknown') ?? 'unknown';
};

/** An order with no known destination counts as domestic. */
export const isInternationalOrder = (order: any): boolean => orderDestination(order) === 'international';
