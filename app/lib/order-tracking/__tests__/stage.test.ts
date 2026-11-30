import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSteps, combineStages, stageFromCarrierLabel, stageFromLocalStatus, stageFromSallaStatus } from '../stage';

test('Salla status slugs map to customer stages', () => {
  assert.equal(stageFromSallaStatus('under_review'), 'received');
  assert.equal(stageFromSallaStatus('in_progress'), 'preparing');
  assert.equal(stageFromSallaStatus('completed'), 'ready');
  assert.equal(stageFromSallaStatus('shipped'), 'shipped');
  assert.equal(stageFromSallaStatus('delivering'), 'out_for_delivery');
  assert.equal(stageFromSallaStatus('delivered'), 'delivered');
  assert.equal(stageFromSallaStatus('canceled'), 'cancelled');
  assert.equal(stageFromSallaStatus('restoring'), 'returning');
  assert.equal(stageFromSallaStatus('restored'), 'returned');
  assert.equal(stageFromSallaStatus(null), 'received');
});

test('carrier movement wins when it is further along than Salla', () => {
  assert.equal(combineStages('shipped', [stageFromCarrierLabel('تم التسليم')]), 'delivered');
  assert.equal(combineStages('ready', [stageFromCarrierLabel('خارج للتسليم')]), 'out_for_delivery');
  assert.equal(combineStages('delivered', [stageFromCarrierLabel('قيد النقل')]), 'delivered');
  assert.equal(combineStages('received', ['ready']), 'ready');
});

test('cancelled and returned Salla states are never overridden', () => {
  assert.equal(combineStages('cancelled', ['delivered']), 'cancelled');
  assert.equal(combineStages('returned', ['delivered']), 'returned');
  assert.equal(combineStages('shipped', [stageFromCarrierLabel('جاري الإرجاع للمرسل')]), 'returning');
});

test('local delivery statuses map to stages', () => {
  assert.equal(stageFromLocalStatus('in_transit'), 'out_for_delivery');
  assert.equal(stageFromLocalStatus('delivered'), 'delivered');
  assert.equal(stageFromLocalStatus('cancelled'), null);
});

test('steps mark done / current / todo, and stay off for cancelled orders', () => {
  const shipped = buildSteps('shipped')!;
  assert.deepEqual(shipped.map((step) => step.state), ['done', 'done', 'current', 'todo', 'todo']);
  assert.deepEqual(buildSteps('delivered')!.map((step) => step.state), ['done', 'done', 'done', 'done', 'done']);
  assert.equal(buildSteps('ready')![1].state, 'current');
  assert.equal(buildSteps('ready')![1].label, 'تم تجهيز الطلب');
  assert.equal(buildSteps('cancelled'), null);
});

test('a failed local delivery attempt still reads as out for delivery', () => {
  assert.equal(stageFromLocalStatus('failed'), 'out_for_delivery');
  assert.equal(stageFromLocalStatus('assigned'), 'shipped');
});
