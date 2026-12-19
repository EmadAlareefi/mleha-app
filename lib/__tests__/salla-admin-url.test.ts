import assert from 'node:assert/strict';
import test from 'node:test';
import { sallaOrderUrl } from '../salla-admin-url';

test('staff order links use the new Salla dashboard path', () => {
  for (const id of [123456, '123456']) {
    assert.equal(sallaOrderUrl(id), 'https://s.salla.sa/orders/123456');
  }
});
