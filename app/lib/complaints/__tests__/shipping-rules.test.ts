import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ComplaintError } from '../rules';
import {
  DEFAULT_EXPECTED_DAYS,
  applyClaimUpdate,
  carrierOf,
  detectShipmentProblem,
  expectedDaysFor,
  isLateReply,
  parseExpectedDays,
  parseShipmentPatch,
  parseShipmentReport,
  readExpectedDays,
  shipmentFinished,
  type ClaimFields,
} from '../shipping-rules';

const now = new Date('2026-12-15T12:00:00Z');
const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86400000).toISOString();
const mv = (code: string, daysAgo: number) => ({ code, label: null, description: null, at: at(daysAgo) });
const detect = (carrier: 'smsa' | 'ajex', movements: ReturnType<typeof mv>[], extra: { expectedDays?: number; orderDone?: boolean } = {}) =>
  detectShipmentProblem({ carrier, movements, expectedDays: extra.expectedDays ?? 3, now, orderDone: extra.orderDone });

test('carrier from Salla courier names', () => {
  assert.equal(carrierOf('سمسا'), 'smsa');
  assert.equal(carrierOf('SMSA Express'), 'smsa');
  assert.equal(carrierOf('إيجكس'), 'ajex');
  assert.equal(carrierOf('DHL Express'), null);
});

test('no movements or cancelled: nothing to report', () => {
  assert.equal(detect('smsa', []), null);
  assert.equal(detect('ajex', [mv('201', 9), mv('102', 8)]), null);
});

test('on-time delivery is fine, late delivery is a delay', () => {
  assert.equal(detect('smsa', [mv('PU', 6), mv('DL', 2)]), null);
  const late = detect('ajex', [mv('201', 10), mv('604', 2)]);
  assert.equal(late?.type, 'delay');
  assert.match(late!.rule, /8/);
});

test('return to sender beats everything; AJEX 809 is lost', () => {
  assert.equal(detect('smsa', [mv('PU', 9), mv('DEX03-1', 7), mv('RTS', 1)])?.type, 'rts');
  assert.equal(detect('ajex', [mv('201', 9), mv('608', 1)])?.type, 'rts');
  assert.equal(detect('ajex', [mv('201', 2), mv('809', 1)])?.type, 'lost');
});

test('stalled 3+ days before delivery is lost; a failed attempt comes before late', () => {
  assert.equal(detect('smsa', [mv('PU', 5), mv('AF', 4)])?.type, 'lost');
  const failed = detect('smsa', [mv('PU', 2), mv('DEX03-2', 1)]);
  assert.equal(failed?.type, 'failed');
  assert.equal(detect('ajex', [mv('201', 7), mv('302', 1)])?.type, 'delay');
  assert.equal(detect('ajex', [mv('201', 2), mv('302', 1)]), null);
});

test('Salla says delivered: missing carrier scans are not stalled or late', () => {
  assert.equal(detect('smsa', [mv('PU', 20), mv('AF', 19)], { orderDone: true }), null);
  assert.equal(shipmentFinished('smsa', [mv('PU', 2)], 'delivered'), true);
  assert.equal(shipmentFinished('ajex', [mv('201', 2), mv('604', 1)], 'shipped'), true);
  assert.equal(shipmentFinished('smsa', [mv('PU', 2)], 'shipped'), false);
});

test('«تم التنفيذ» (completed) is set at packing: the shipment is still watched', () => {
  assert.equal(shipmentFinished('smsa', [], 'completed'), false);
  assert.equal(shipmentFinished('smsa', [mv('PU', 2)], 'completed'), false);
  assert.equal(shipmentFinished('ajex', [mv('201', 3), mv('604', 1)], 'completed'), true);
  assert.equal(shipmentFinished('ajex', [], 'canceled'), true);
});

test('API edit of a shipment report: description and type only', () => {
  assert.deepEqual(parseShipmentPatch({ description: ' x ', type: 'تلف الشحنة' }), { description: 'x', type: 'damage', reportId: null });
  assert.throws(() => parseShipmentPatch({ claimStatus: 'paid' }), (e: ComplaintError) => e.field === 'claimStatus');
  assert.throws(() => parseShipmentPatch({ type: null }), (e: ComplaintError) => e.field === 'type');
  assert.throws(() => parseShipmentPatch({ description: '' }), (e: ComplaintError) => e.field === 'description');
  assert.throws(() => parseShipmentPatch({ reportId: 'x' }), ComplaintError);
});

test('sentAt is the pickup scan, not the first event', () => {
  const r = detect('ajex', [mv('112', 12), mv('201', 10), mv('302', 9)]);
  assert.equal(r?.sentAt.toISOString(), at(10));
});

test('expected days: Arabic and English city spellings, fallback to other', () => {
  assert.equal(expectedDaysFor('جدة', DEFAULT_EXPECTED_DAYS), 1);
  assert.equal(expectedDaysFor('جده', DEFAULT_EXPECTED_DAYS), 1);
  assert.equal(expectedDaysFor('Riyadh', DEFAULT_EXPECTED_DAYS), 3);
  assert.equal(expectedDaysFor('الرياض', DEFAULT_EXPECTED_DAYS), 3);
  assert.equal(expectedDaysFor('مكة المكرمة', DEFAULT_EXPECTED_DAYS), 2);
  assert.equal(expectedDaysFor('نجران', DEFAULT_EXPECTED_DAYS), 5);
  assert.equal(expectedDaysFor(null, DEFAULT_EXPECTED_DAYS), 5);
  assert.throws(() => parseExpectedDays({ rows: [{ cities: [], days: 2 }], otherDays: 4 }), ComplaintError);
  assert.throws(() => parseExpectedDays({ rows: [], otherDays: 0 }), ComplaintError);
  assert.equal(readExpectedDays('not json'), DEFAULT_EXPECTED_DAYS);
});

test('shipment report: needs a reference and description, type by id or name', () => {
  const r = parseShipmentReport({ orderNumber: '#123 ', description: 'لم تستلم', type: 'notrecv' });
  assert.equal(r.orderNumber, '123');
  assert.equal(r.type, 'notrecv');
  assert.equal(parseShipmentReport({ trackingNumber: 'AJA 1', description: 'x', type: 'تلف الشحنة' }).type, 'damage');
  assert.throws(() => parseShipmentReport({ description: 'x' }), ComplaintError);
  assert.throws(() => parseShipmentReport({ trackingNumber: '1' }), ComplaintError);
  assert.throws(() => parseShipmentReport({ trackingNumber: '1', description: 'x', type: 'nope' }), ComplaintError);
  assert.throws(() => parseShipmentReport({ trackingNumber: '1', description: 'x', extra: 1 }), ComplaintError);
});

test('claim dates: filed on first move, replied on reply, cleared going back', () => {
  const blank: ClaimFields = {
    claimStatus: 'new', claimTicket: null, claimAmount: null, claimCompensation: null,
    claimReply: null, claimNote: null, claimFiledAt: null, claimRepliedAt: null,
  };
  const filed = applyClaimUpdate(blank, { claimStatus: 'filed', claimAmount: '120', claimCompensation: 50 }, now);
  assert.equal(filed.claimFiledAt?.toISOString(), now.toISOString());
  assert.equal(filed.claimRepliedAt, null);
  assert.equal(filed.claimAmount, 120);
  assert.equal(filed.claimCompensation, null);
  const later = new Date(now.getTime() + 3 * 86400000);
  const paid = applyClaimUpdate(filed, { claimStatus: 'paid', claimCompensation: 100 }, later);
  assert.equal(paid.claimFiledAt?.toISOString(), now.toISOString());
  assert.equal(paid.claimRepliedAt?.toISOString(), later.toISOString());
  assert.equal(paid.claimCompensation, 100);
  const back = applyClaimUpdate(paid, { claimStatus: 'new' }, later);
  assert.equal(back.claimFiledAt, null);
  assert.throws(() => applyClaimUpdate(blank, { claimStatus: 'bogus' }, now), ComplaintError);
  assert.throws(() => applyClaimUpdate(blank, { claimAmount: -1 }, now), ComplaintError);
});

test('late reply: filed 7+ days ago with no reply', () => {
  const s = { claimStatus: 'filed', claimFiledAt: at(8), claimRepliedAt: null };
  assert.equal(isLateReply(s, now), true);
  assert.equal(isLateReply({ ...s, claimFiledAt: at(3) }, now), false);
  assert.equal(isLateReply({ ...s, claimStatus: 'replied' }, now), false);
});
