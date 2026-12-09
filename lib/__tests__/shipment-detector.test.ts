import assert from 'node:assert/strict';
import test from 'node:test';
import {
  companyFromCourierName,
  detectShipmentCompany,
  normalizeScannedTrackingNumber,
} from '../shipment-detector';

test('Naqel labels: piece barcode is Naqel and folds back to the waybill', () => {
  assert.equal(detectShipmentCompany('51352644900001').id, 'naqel');
  assert.equal(normalizeScannedTrackingNumber(' 51352644900001 '), '513526449');
  assert.equal(normalizeScannedTrackingNumber('513526449'), '513526449');
  assert.equal(companyFromCourierName('تريك', '513526449')?.id, 'naqel');
  assert.equal(companyFromCourierName('تريك', '1ZC95J590416287842')?.id, 'ups');
});

test('DHL Express waybills and license plates are DHL, not Aramex', () => {
  for (const waybill of ['7155744540', '3708235834', '2835200793', '5983884863']) {
    assert.equal(detectShipmentCompany(waybill).id, 'dhl', waybill);
  }
  assert.equal(detectShipmentCompany('JD014600012968777737').id, 'dhl');
  assert.equal(detectShipmentCompany('JJD014600012968777737').id, 'dhl');
  assert.equal(companyFromCourierName('DHL Express', '7155744540')?.id, 'dhl');
});

test('Aramex is the 11-digit waybill only', () => {
  assert.equal(detectShipmentCompany('37341590381').id, 'aramex');
  assert.equal(companyFromCourierName('أرامكس', '37341590381')?.id, 'aramex');
  assert.notEqual(detectShipmentCompany('51352644900001').id, 'aramex');
  assert.notEqual(detectShipmentCompany('1234567890123').id, 'aramex');
});

test('existing carriers keep their detection', () => {
  assert.equal(detectShipmentCompany('AJA123456789012345').id, 'ajex');
  assert.equal(detectShipmentCompany('304295809').id, 'messenger');
  assert.equal(detectShipmentCompany('123456789012').id, 'unknown');
});
