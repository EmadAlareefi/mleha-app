import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localMovements } from '../service';

const base = {
  orderId: '1',
  trackingNumber: 'LOCAL-20261130-12345',
  status: 'assigned',
  createdAt: new Date('2026-11-30T08:00:00Z'),
  deliveredAt: null,
  cancelledAt: null,
};

test('local movements follow the shipment and assignment timestamps', () => {
  const moves = localMovements({
    ...base,
    status: 'delivered',
    assignment: {
      status: 'delivered',
      assignedAt: new Date('2026-11-30T09:00:00Z'),
      pickedUpAt: new Date('2026-11-30T10:00:00Z'),
      deliveredAt: new Date('2026-11-30T12:00:00Z'),
      failedAt: null,
      cancelledAt: null,
    },
  });
  assert.deepEqual(moves.map((move) => move.label), ['تم تجهيز الشحنة للتوصيل', 'تم إسناد الشحنة إلى المندوب', 'استلم المندوب الشحنة', 'تم التسليم']);
  assert.equal(moves.at(-1)?.at, '2026-11-30T12:00:00.000Z');
});

test('an unassigned local shipment only shows that it is ready', () => {
  assert.deepEqual(localMovements({ ...base, status: 'pending', assignment: null }).map((move) => move.label), ['تم تجهيز الشحنة للتوصيل']);
});

test('a failed attempt is shown', () => {
  const moves = localMovements({
    ...base,
    status: 'failed',
    assignment: { status: 'failed', assignedAt: base.createdAt, pickedUpAt: null, deliveredAt: null, failedAt: new Date('2026-11-30T13:00:00Z'), cancelledAt: null },
  });
  assert.equal(moves.at(-1)!.label, 'تعذرت محاولة التسليم');
});
