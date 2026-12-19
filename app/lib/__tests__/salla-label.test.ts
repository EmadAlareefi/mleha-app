import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { isSallaLabel, pickupCode, stampPickupCode } from '../returns/salla-label';

const url = 'https://cdn.salla.sa/example.pdf';
const shipment = {
  type: 'return', courier_name: 'سمسا', label: { url },
  ship_from: { short_address: ' abcd1234 ' },
  ship_to: { short_address: 'WXYZ9876' },
};

test('uses only the matching SMSA return pickup code', () => {
  assert.equal(pickupCode([shipment], url), 'ABCD1234');
  assert.equal(pickupCode([shipment], url + '2'), null);
  assert.equal(pickupCode([{ ...shipment, type: 'shipment' }], url), null);
  assert.equal(pickupCode([{ ...shipment, courier_name: 'AJEX' }], url), null);
  assert.equal(pickupCode([{ ...shipment, ship_from: null }], url), null);
  assert.equal(pickupCode([{ ...shipment, ship_from: { short_address: 'bad' } }], url), null);
  assert.equal(isSallaLabel('https://cdn.salla.sa.example.org/test.pdf'), false);
});

test('preserves 4x6 paper and rejects unknown layouts', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([288, 432]);
  const bytes = await stampPickupCode(new Uint8Array(await pdf.save()).buffer, 'ABCD1234');
  const result = await PDFDocument.load(bytes);
  assert.deepEqual(result.getPage(0).getSize(), { width: 288, height: 432 });
  pdf.addPage([612, 792]);
  await assert.rejects(stampPickupCode(new Uint8Array(await pdf.save()).buffer, 'ABCD1234'));
});
