import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isInternationalOrder } from '../order-country';

// Shape of a real Salla order: `shipping.address` is where it goes,
// `shipping.pickup_address` is the store's own address.
const sallaOrder = (deliveryCountry: string, mobileCode = '+966', customerCountry = 'SA') => ({
  customer: { mobile_code: mobileCode, country_code: customerCountry },
  shipping: {
    address: { country: deliveryCountry === 'SA' ? 'السعودية' : 'الكويت', country_code: deliveryCountry },
    pickup_address: { country: 'السعودية' },
  },
});

test('delivered inside Saudi Arabia is domestic', () => {
  assert.equal(isInternationalOrder(sallaOrder('SA')), false);
});

test('delivered abroad is international, even though the store pickup address is Saudi', () => {
  assert.equal(isInternationalOrder(sallaOrder('KW')), true);
});

test('a foreign phone number does not make a Saudi delivery international', () => {
  assert.equal(isInternationalOrder(sallaOrder('SA', '+46', 'SE')), false);
  assert.equal(isInternationalOrder(sallaOrder('SA', '+973', 'BH')), false);
});

test('the customer profile country is ignored', () => {
  assert.equal(isInternationalOrder({ customer: { country: 'Dubai', country_code: 'AE' } }), false);
});

test('shipping address wins over the customer profile', () => {
  assert.equal(
    isInternationalOrder({ shipping: { country: 'Kuwait' }, customer: { country_code: 'SA' } }),
    true,
  );
});
