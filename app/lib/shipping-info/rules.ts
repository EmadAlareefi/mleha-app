/**
 * Shipping-info completeness for international orders: what the order has,
 * what is missing, and the Salla update built from the customer's answers.
 * Pure functions only, so they can be unit-tested against real payload shapes.
 */

type AnyRecord = Record<string, any>;

export type MissingField = 'name' | 'district' | 'street';

export type ShippingInfo = {
  name: string;
  district: string;
  street: string;
  buildingNumber: string;
  postalCode: string;
  addressLine2: string;
  city: string;
  country: string;
  countryCode: string;
};

export type ShippingInfoSubmission = {
  firstName: string;
  middleName: string;
  lastName: string;
  district: string;
  street: string;
  buildingNumber: string;
  postalCode: string;
  addressLine2: string;
};

const INVALID_VALUES = new Set(['', '-', '--', '—', '.', 'غير متوفر', 'غير محدد', 'n/a', 'na', 'null', 'undefined', 'none']);

const asRecord = (value: unknown): AnyRecord | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as AnyRecord) : null;

/** Trimmed text with collapsed spaces; placeholders such as "-" count as empty. */
export function cleanText(value: unknown, maxLength = 120): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    const record = value as AnyRecord;
    return cleanText(record.name ?? record.value ?? record.label ?? '', maxLength);
  }
  const text = String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (INVALID_VALUES.has(text.toLowerCase())) return '';
  return text.slice(0, maxLength);
}

/** Words that count toward a full name; one-letter initials do not. */
export function nameParts(name: string): string[] {
  return cleanText(name)
    .split(' ')
    .filter((part) => part.replace(/[^\p{L}]/gu, '').length >= 2);
}

export const hasFullName = (name: string): boolean => nameParts(name).length >= 3;

const orderOf = (raw: unknown): AnyRecord => {
  const root = asRecord(raw) ?? {};
  return asRecord(root.order) ?? root;
};

/** The ship-to block Salla puts on the order (`shipping.address`), and the shipment one, which carries ids. */
function shipToSources(raw: unknown): { address: AnyRecord; shipment: AnyRecord; receiver: AnyRecord } {
  const order = orderOf(raw);
  const shipping = asRecord(order.shipping) ?? {};
  const shipments = Array.isArray(order.shipments) ? order.shipments : [];
  return {
    address: asRecord(shipping.address) ?? asRecord(shipping.ship_to) ?? {},
    shipment: asRecord(asRecord(shipments[0])?.ship_to) ?? {},
    receiver: asRecord(shipping.receiver) ?? {},
  };
}

const first = (...values: unknown[]): string => {
  for (const value of values) {
    const text = cleanText(value);
    if (text) return text;
  }
  return '';
};

export function extractShippingInfo(raw: unknown): ShippingInfo {
  const order = orderOf(raw);
  const customer = asRecord(order.customer) ?? {};
  const { address, shipment, receiver } = shipToSources(raw);
  const customerName = first(customer.full_name, [customer.first_name, customer.last_name].filter(Boolean).join(' '));
  return {
    name: first(receiver.name, shipment.name, customerName),
    district: first(address.block, shipment.block, address.district, shipment.district),
    street: first(address.street_number, shipment.street_number),
    buildingNumber: first(address.building_number, shipment.building_number),
    postalCode: first(address.postal_code, shipment.postal_code),
    addressLine2: first(shipment.address_line_two),
    city: first(address.city, shipment.city),
    country: first(shipment.country, address.country),
    countryCode: first(address.country_code, shipment.country_code, address.country).toUpperCase().slice(0, 3),
  };
}

export function findMissingFields(info: Pick<ShippingInfo, 'name' | 'district' | 'street'>): MissingField[] {
  const missing: MissingField[] = [];
  if (!hasFullName(info.name)) missing.push('name');
  if (!cleanText(info.district)) missing.push('district');
  if (!cleanText(info.street)) missing.push('street');
  return missing;
}

/** Splits a stored name into the three form fields (everything in the middle goes to the middle name). */
export function splitName(name: string): { firstName: string; middleName: string; lastName: string } {
  const parts = cleanText(name).split(' ').filter(Boolean);
  if (parts.length === 0) return { firstName: '', middleName: '', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0], middleName: '', lastName: '' };
  if (parts.length === 2) return { firstName: parts[0], middleName: '', lastName: parts[1] };
  return { firstName: parts[0], middleName: parts.slice(1, -1).join(' '), lastName: parts[parts.length - 1] };
}

const FORM_MAX = {
  firstName: 40,
  middleName: 60,
  lastName: 40,
  district: 100,
  street: 120,
  buildingNumber: 30,
  postalCode: 20,
  addressLine2: 150,
} as const;

export type SubmissionError = 'first_name' | 'middle_name' | 'last_name' | 'district' | 'street';

/** Cleans what the customer sent; returns the field errors when it is still incomplete. */
export function parseSubmission(
  input: Record<string, unknown>,
): { ok: true; value: ShippingInfoSubmission } | { ok: false; errors: SubmissionError[] } {
  const value: ShippingInfoSubmission = {
    firstName: cleanText(input.firstName, FORM_MAX.firstName),
    middleName: cleanText(input.middleName, FORM_MAX.middleName),
    lastName: cleanText(input.lastName, FORM_MAX.lastName),
    district: cleanText(input.district, FORM_MAX.district),
    street: cleanText(input.street, FORM_MAX.street),
    buildingNumber: cleanText(input.buildingNumber, FORM_MAX.buildingNumber),
    postalCode: cleanText(input.postalCode, FORM_MAX.postalCode),
    addressLine2: cleanText(input.addressLine2, FORM_MAX.addressLine2),
  };
  const errors: SubmissionError[] = [];
  if (nameParts(value.firstName).length === 0) errors.push('first_name');
  if (nameParts(value.middleName).length === 0) errors.push('middle_name');
  if (nameParts(value.lastName).length === 0) errors.push('last_name');
  if (!value.district) errors.push('district');
  if (!value.street) errors.push('street');
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

export const fullNameOf = (s: ShippingInfoSubmission): string =>
  [s.firstName, s.middleName, s.lastName].filter(Boolean).join(' ');

/** Dial prefixes of the countries the store ships to most; anything else falls back to the destination. */
const DIAL_PREFIX_ISO: Array<[string, string]> = [
  ['966', 'SA'], ['971', 'AE'], ['965', 'KW'], ['968', 'OM'], ['974', 'QA'], ['973', 'BH'],
  ['962', 'JO'], ['20', 'EG'], ['44', 'GB'], ['49', 'DE'], ['33', 'FR'], ['90', 'TR'], ['1', 'US'],
];

/** ISO country of an international phone number ("966501234567", "+971…", "00965…"), or ''. */
export function phoneCountryIso(phone: string): string {
  const digits = String(phone ?? '').replace(/\D/g, '').replace(/^00/, '');
  if (digits.length < 8) return '';
  return DIAL_PREFIX_ISO.find(([prefix]) => digits.startsWith(prefix))?.[1] ?? '';
}

/**
 * Body for `PUT /orders/{id}`: the receiver only. Sending ship_to (which also
 * needs courier_id) makes Salla re-quote the shipping fee, and it came back as
 * free on paid orders (Dec 2026), so the address is never written from here.
 */
export function buildReceiverUpdatePayload(raw: unknown, submission: ShippingInfoSubmission): { receiver: AnyRecord } {
  const { shipment, receiver } = shipToSources(raw);
  const body: AnyRecord = { name: fullNameOf(submission) };
  // Salla rejects a bare "9665…" here; it wants the international form with "+".
  const rawPhone = cleanText(receiver.phone ?? shipment.phone, 30);
  const phone = /^\d{8,}$/.test(rawPhone) && !rawPhone.startsWith('0') ? `+${rawPhone}` : rawPhone;
  if (phone) body.phone = phone;
  const email = cleanText(receiver.email ?? shipment.email, 120);
  if (email) body.email = email;
  // Salla's receiver.country_code is the phone's country, not the destination's
  // (a Saudi mobile shipping to the UAE is "SA").
  const phoneCountry = phoneCountryIso(phone) || extractShippingInfo(raw).countryCode;
  if (phoneCountry) body.country_code = phoneCountry;
  body.notify = false;
  return { receiver: body };
}

/** Did the customer give an address the order does not have? Fields left empty count as unchanged. */
export function addressDiffers(raw: unknown, submission: ShippingInfoSubmission): boolean {
  const current = extractShippingInfo(raw);
  const fields = ['district', 'street', 'buildingNumber', 'postalCode', 'addressLine2'] as const;
  return fields.some((field) => {
    const wanted = cleanText(submission[field]).toLowerCase();
    // The form caps each field, so compare only as much as it could hold.
    return wanted !== '' && wanted !== cleanText(current[field]).toLowerCase().slice(0, Math.max(wanted.length, FORM_MAX[field]));
  });
}

/** The order's shipping fee as Salla has it now; null when the payload does not carry it. */
export function shippingFeeOf(detail: unknown): number | null {
  const cost = asRecord(orderOf(detail).amounts)?.shipping_cost;
  const amount = asRecord(cost) ? (cost as AnyRecord).amount : cost;
  if (amount === null || amount === undefined || amount === '') return null;
  const parsed = Number(amount);
  return Number.isFinite(parsed) ? parsed : null;
}

export const feeDropped = (before: number | null, after: number | null): boolean =>
  before !== null && after !== null && after < before - 0.005;

/** What the form is prefilled with. */
export function initialFormValues(raw: unknown): ShippingInfoSubmission {
  const info = extractShippingInfo(raw);
  return {
    ...splitName(info.name),
    district: info.district,
    street: info.street,
    buildingNumber: info.buildingNumber,
    postalCode: info.postalCode,
    addressLine2: info.addressLine2,
  };
}

const ARABIC_COUNTRIES = new Set(['SA', 'AE', 'KW', 'QA', 'BH', 'OM', 'JO', 'EG', 'IQ', 'LB', 'SY', 'YE', 'PS', 'LY', 'TN', 'DZ', 'MA', 'SD']);

/** The page opens in Arabic for Arab countries, in English elsewhere. */
export const defaultLanguageFor = (countryCode: string): 'ar' | 'en' =>
  ARABIC_COUNTRIES.has(countryCode.toUpperCase()) ? 'ar' : 'en';
