import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addressDiffers,
  buildReceiverUpdatePayload,
  defaultLanguageFor,
  extractShippingInfo,
  feeDropped,
  findMissingFields,
  hasFullName,
  initialFormValues,
  parseSubmission,
  phoneCountryIso,
  shippingFeeOf,
  splitName,
} from '../rules';

// Shapes copied from real international orders (personal data replaced).
const uaeOrder = {
  id: 111,
  reference_id: 300111,
  customer: { first_name: 'فاطمة', last_name: 'صالح', mobile: 501234567, mobile_code: '+971' },
  shipping: {
    receiver: { name: 'فاطمة صالح', phone: '+971501234567', email: 'a@example.com' },
    address: {
      city: 'ABU DHABI',
      block: 'alriyadh city',
      country: 'AE',
      postal_code: '',
      country_code: 'AE',
      short_address: '',
      street_number: "Bad' ydeed street",
      building_number: '198',
      geo_coordinates: { lat: 24.355238978059, lng: 54.558252559955 },
      additional_number: '',
    },
  },
  shipments: [
    {
      ship_to: {
        city: 'ABU DHABI',
        name: 'فاطمة صالح',
        block: 'alriyadh city',
        city_id: 2097610897,
        country: 'United Arab Emirates',
        district: null,
        country_id: 566146469,
        postal_code: '',
        country_code: 'AE',
        street_number: "Bad' ydeed street",
        building_number: '198',
        address_line_two: 'Zone 12 alshamkha south',
      },
    },
  ],
};

const usOrder = {
  id: 222,
  shipping: {
    receiver: { name: 'Ranya Doumah', phone: '+15551234567' },
    address: {
      city: 'Midlothian',
      block: '',
      country: 'US',
      postal_code: '23114',
      country_code: 'US',
      street_number: '11413 laurel top place',
      building_number: '',
      geo_coordinates: { lat: 37.449765446406, lng: -77.470640366967 },
    },
  },
  shipments: [{ ship_to: { city_id: 1077468843, country_id: 1411953639, district: null, address_line_two: 'Leave at door' } }],
};

test('full name needs three words of two letters or more', () => {
  assert.equal(hasFullName('فاطمة صالح'), false);
  assert.equal(hasFullName('فاطمة محمد صالح'), true);
  assert.equal(hasFullName('Ranya A Doumah'), false);
  assert.equal(hasFullName('  Ranya   Ahmad  Doumah '), true);
  assert.equal(hasFullName('محمد بن علي'), true);
});

test('extracts the shipping info from the Salla order shape', () => {
  const info = extractShippingInfo({ order: uaeOrder });
  assert.equal(info.name, 'فاطمة صالح');
  assert.equal(info.district, 'alriyadh city');
  assert.equal(info.street, "Bad' ydeed street");
  assert.equal(info.countryCode, 'AE');
  assert.equal(info.country, 'United Arab Emirates');
  assert.equal(info.addressLine2, 'Zone 12 alshamkha south');
});

test('missing fields: 2-part name, empty district, placeholder street', () => {
  assert.deepEqual(findMissingFields(extractShippingInfo(uaeOrder)), ['name']);
  assert.deepEqual(findMissingFields(extractShippingInfo(usOrder)), ['name', 'district']);
  assert.deepEqual(findMissingFields({ name: 'a b c', district: '-', street: 'غير محدد' }), ['name', 'district', 'street']);
  assert.deepEqual(findMissingFields({ name: 'Ali Ahmad Saleh', district: 'Zone 1', street: 'Main st' }), []);
});

test('splits a stored name into the three form fields', () => {
  assert.deepEqual(splitName('فاطمة صالح'), { firstName: 'فاطمة', middleName: '', lastName: 'صالح' });
  assert.deepEqual(splitName('Ali Ahmad bin Saleh'), { firstName: 'Ali', middleName: 'Ahmad bin', lastName: 'Saleh' });
  assert.deepEqual(splitName(''), { firstName: '', middleName: '', lastName: '' });
  assert.equal(initialFormValues(usOrder).postalCode, '23114');
});

test('submission validation', () => {
  const missing = parseSubmission({ firstName: 'Ranya', middleName: ' ', lastName: 'Doumah', district: '', street: 'x st' });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.deepEqual(missing.errors, ['middle_name', 'district']);

  const ok = parseSubmission({
    firstName: ' Ranya ',
    middleName: 'Ahmad',
    lastName: 'Doumah',
    district: 'Chesterfield',
    street: '11413 laurel top place',
    postalCode: '23114',
  });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.value.firstName, 'Ranya');
});

const submit = (input: Record<string, string>) => {
  const parsed = parseSubmission(input);
  assert.ok(parsed.ok);
  if (!parsed.ok) throw new Error('invalid');
  return parsed.value;
};

test('update payload is the receiver only, so Salla never re-quotes the shipping fee', () => {
  const value = submit({ firstName: 'فاطمة', middleName: 'محمد', lastName: 'صالح', district: 'Al Shamkha', street: 'New street' });
  assert.deepEqual(buildReceiverUpdatePayload(uaeOrder, value), {
    receiver: {
      name: 'فاطمة محمد صالح',
      phone: '+971501234567',
      email: 'a@example.com',
      country_code: 'AE',
      notify: false,
    },
  });
});

test('address differs only when the customer gave something the order lacks', () => {
  const name = { firstName: 'Ranya', middleName: 'Ahmad', lastName: 'Doumah' };
  // Sent back exactly as prefilled.
  assert.equal(addressDiffers(uaeOrder, submit({ ...initialFormValues(uaeOrder), ...name })), false);
  // Optional fields left empty, different case and spacing.
  assert.equal(addressDiffers(uaeOrder, submit({ ...name, district: 'AlRiyadh  City', street: "bad' ydeed street" })), false);
  assert.equal(addressDiffers(uaeOrder, submit({ ...initialFormValues(uaeOrder), ...name, buildingNumber: '200' })), true);
  // The district was missing.
  assert.equal(addressDiffers(usOrder, submit({ ...initialFormValues(usOrder), ...name, district: 'Chesterfield' })), true);
  // Longer than the form field: the cut-off copy is not a change.
  const long = { shipments: [{ ship_to: { block: 'x'.repeat(115), street_number: 'Main st' } }] };
  assert.equal(addressDiffers(long, submit({ ...initialFormValues(long), ...name })), false);
});

test('shipping fee is read and a drop detected', () => {
  const fee = (amount: unknown) => shippingFeeOf({ amounts: { shipping_cost: { amount, currency: 'SAR' } } });
  assert.equal(fee(89.98), 89.98);
  assert.equal(fee(0), 0);
  assert.equal(shippingFeeOf({}), null);
  assert.equal(feeDropped(89.98, 0), true);
  assert.equal(feeDropped(89.98, 89.98), false);
  assert.equal(feeDropped(50, 63), false);
  assert.equal(feeDropped(0, 0), false);
  assert.equal(feeDropped(null, 0), false);
});

// GET /orders/{id} as Salla returns it since 2026-12: no `shipping`; the service
// attaches the outbound shipment from /orders/{id}/shipments (personal data replaced).
const shipmentsOnlyOrder = {
  id: 333,
  customer: { first_name: 'نورة', last_name: 'سالم', mobile: 501234567, mobile_code: '+966' },
  shipments: [
    {
      type: 'shipment',
      courier_id: 814202285,
      ship_to: {
        name: 'نورة سالم',
        email: 'b@example.com',
        phone: '966501234567',
        country: 'United Arab Emirates',
        country_id: 566146469,
        country_code: 'AE',
        city: 'RAS AL KHAIMAH',
        city_id: 1714117819,
        district: null,
        street_number: '1',
        block: 'Al Nakheel',
        postal_code: '00000',
        latitude: 25.1972,
        longitude: 55.2744,
      },
    },
  ],
};

test('update payload works from the shipment alone (no shipping block on the order)', () => {
  const value = submit({ firstName: 'نورة', middleName: 'محمد', lastName: 'سالم', district: 'Al Nakheel', street: '1' });
  const body = buildReceiverUpdatePayload(shipmentsOnlyOrder, value);
  assert.deepEqual(Object.keys(body), ['receiver']);
  assert.equal(body.receiver.name, 'نورة محمد سالم');
  assert.equal(body.receiver.phone, '+966501234567');
  assert.equal(body.receiver.country_code, 'SA'); // the phone's country, not the destination
  assert.equal(addressDiffers(shipmentsOnlyOrder, value), false);
});

test('receiver country comes from the phone prefix', () => {
  assert.equal(phoneCountryIso('+971501234567'), 'AE');
  assert.equal(phoneCountryIso('00965 5123 4567'), 'KW');
  assert.equal(phoneCountryIso('15551234567'), 'US');
  assert.equal(phoneCountryIso('0501234567'), '');
  assert.equal(phoneCountryIso(''), '');
});

test('page language follows the destination', () => {
  assert.equal(defaultLanguageFor('AE'), 'ar');
  assert.equal(defaultLanguageFor('us'), 'en');
  assert.equal(defaultLanguageFor(''), 'en');
});
