import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decideCreate,
  courierAllowed,
  decideInternationalShip,
  decidePrint,
  extractLabelUrl,
  initialState,
  nextBackoffMs,
  normalizeCode,
  routeMethod,
} from '@/app/lib/shipping/rules';
import { parseShippingSettings, sanitizeShippingSettingsPatch } from '@/app/lib/shipping/settings';

test('routeMethod: international, local agent, courier', () => {
  assert.equal(routeMethod({ isInternational: true, shippingCompany: 'DHL Express' }), 'international');
  assert.equal(routeMethod({ isInternational: false, shippingCompany: 'مندوب توصيل - جدة' }), 'local');
  assert.equal(routeMethod({ isInternational: false, shippingCompany: 'إيجكس' }), 'salla');
  assert.equal(routeMethod({ isInternational: false, shippingCompany: 'سمسا' }), 'salla');
  assert.equal(routeMethod({ isInternational: false, shippingCompany: null }), 'salla');
  // International wins even if the company text mentions an agent.
  assert.equal(routeMethod({ isInternational: true, shippingCompany: 'مندوب' }), 'international');
});

test('initialState per method', () => {
  assert.equal(initialState('salla'), 'queued');
  assert.equal(initialState('local'), 'needs_agent');
  // International orders get their waybill from Salla too; the worker checks the data first.
  assert.equal(initialState('international'), 'queued');
});

test('decideInternationalShip: complete data or a staff approval', () => {
  assert.deepEqual(decideInternationalShip({ missing: [], approved: false }), { ship: true });
  assert.deepEqual(decideInternationalShip({ missing: ['name'], approved: true }), { ship: true });
  const waiting = decideInternationalShip({ missing: ['name', 'street'], approved: false });
  assert.equal(waiting.ship, false);
  assert.match(waiting.ship ? '' : waiting.reason, /الاسم غير ثلاثي، الشارع ناقص/);
  assert.match(waiting.ship ? '' : waiting.reason, /بانتظار قرار مسؤول الطلبات الدولية/);
});

test('decideInternationalShip: only couriers that return a label', () => {
  const autoCouriers = ['DHL Express', 'أرامكس'];
  assert.deepEqual(decideInternationalShip({ missing: [], approved: false, courier: 'DHL Express', autoCouriers }), { ship: true });
  assert.deepEqual(decideInternationalShip({ missing: [], approved: false, courier: 'أرامكس - شحن دولي', autoCouriers }), { ship: true });
  const trek = decideInternationalShip({ missing: [], approved: false, courier: 'تريك', autoCouriers });
  assert.equal(trek.ship, false);
  assert.match(trek.ship ? '' : trek.reason, /تريك/);
  // Missing data is reported first: that is the decision staff can make.
  const both = decideInternationalShip({ missing: ['name'], approved: false, courier: 'تريك', autoCouriers });
  assert.match(both.ship ? '' : both.reason, /بيانات الشحن ناقصة/);
  // An empty list turns automatic international waybills off.
  assert.equal(decideInternationalShip({ missing: [], approved: false, courier: 'DHL Express', autoCouriers: [] }).ship, false);
  assert.equal(courierAllowed('dhl express', ['DHL']), true);
  assert.equal(courierAllowed(null, ['DHL']), false);
});

test('international auto couriers setting', () => {
  assert.deepEqual(parseShippingSettings({}).internationalAutoCouriers, ['DHL Express', 'أرامكس']);
  assert.deepEqual(parseShippingSettings({ 'shipping.international_auto_couriers': 'DHL Express, تريك' }).internationalAutoCouriers, ['DHL Express', 'تريك']);
  assert.deepEqual(parseShippingSettings({ 'shipping.international_auto_couriers': '' }).internationalAutoCouriers, []);
  assert.deepEqual(sanitizeShippingSettingsPatch({ internationalAutoCouriers: [' DHL ', ''] }).internationalAutoCouriers, ['DHL']);
  assert.equal(sanitizeShippingSettingsPatch({ internationalAutoCouriers: 'DHL' }).internationalAutoCouriers, undefined);
});

test('decideCreate: compare-and-set before asking Salla', () => {
  // Packed (جاري التجهيز / الدولي) → create.
  assert.deepEqual(decideCreate({ liveStatusId: '1956875584', hasLabel: false, manual: false }), { action: 'create' });
  assert.deepEqual(decideCreate({ liveStatusId: '523521855', hasLabel: false, manual: false }), { action: 'create' });
  // A label already on the order is adopted, whatever the status.
  assert.deepEqual(decideCreate({ liveStatusId: '1956875584', hasLabel: true, manual: false }), { action: 'adopt' });
  assert.deepEqual(decideCreate({ liveStatusId: '758513988', hasLabel: true, manual: false }), { action: 'adopt' });
  // Already completed/shipped without a label yet: wait for it, don't create another.
  assert.deepEqual(decideCreate({ liveStatusId: '758513988', hasLabel: false, manual: false }), { action: 'wait_label' });
  assert.deepEqual(decideCreate({ liveStatusId: '165947469', hasLabel: false, manual: false }), { action: 'wait_label' });
  // New order: only when a shipper asked for it at the station.
  assert.equal(decideCreate({ liveStatusId: '449146439', hasLabel: false, manual: false }).action, 'block');
  assert.deepEqual(decideCreate({ liveStatusId: '449146439', hasLabel: false, manual: true }), { action: 'create' });
  // Cancelled / review / unknown → a person decides.
  const cancelled = decideCreate({ liveStatusId: '1183362113', liveStatusName: 'ملغي', hasLabel: false, manual: true });
  assert.equal(cancelled.action, 'block');
  assert.match((cancelled as { reason: string }).reason, /ملغي/);
  assert.equal(decideCreate({ liveStatusId: '2046404155', hasLabel: false, manual: false }).action, 'block');
  assert.equal(decideCreate({ liveStatusId: null, hasLabel: false, manual: false }).action, 'block');
});

test('extractLabelUrl: shipping.shipment and shipments[]', () => {
  assert.equal(extractLabelUrl({ shipping: { shipment: { label: { url: 'https://x/a.pdf' } } } }), 'https://x/a.pdf');
  assert.equal(extractLabelUrl({ shipping: { shipment: { label_url: ' https://x/b.pdf ' } } }), 'https://x/b.pdf');
  assert.equal(extractLabelUrl({ shipping: { shipment: { id: null, label: null } }, shipments: [{ label: { url: 'https://x/c.pdf' } }] }), 'https://x/c.pdf');
  assert.equal(extractLabelUrl({ shipping: { shipment: { id: null } } }), null);
  assert.equal(extractLabelUrl(null), null);
  assert.equal(extractLabelUrl({ shipments: [{ label: '' }] }), null);
});

test('normalizeCode: Arabic digits, #, spaces', () => {
  assert.equal(normalizeCode('٢٩٨٠٩٤٢١٣'), '298094213');
  assert.equal(normalizeCode(' #298094213 '), '298094213');
  assert.equal(normalizeCode('298 094 213'), '298094213');
  assert.equal(normalizeCode('۲۹۸'), '298');
  assert.equal(normalizeCode('12'), null);
  assert.equal(normalizeCode(''), null);
});

test('decidePrint: do-not-ship, missing label, reprint rule', () => {
  const base = { state: 'label_ready' as const, hasLabel: true, printCount: 0, doNotShip: false, isSupervisor: false };
  assert.deepEqual(decidePrint(base), { ok: true, reprint: false });
  assert.equal((decidePrint({ ...base, doNotShip: true }) as { code: string }).code, 'do_not_ship');
  assert.equal((decidePrint({ ...base, doNotShip: true, isSupervisor: true }) as { code: string }).code, 'do_not_ship');
  assert.equal((decidePrint({ ...base, hasLabel: false }) as { code: string }).code, 'no_label');
  assert.equal((decidePrint({ ...base, state: 'blocked' }) as { code: string }).code, 'blocked');
  assert.equal((decidePrint({ ...base, state: 'printed', printCount: 1 }) as { code: string }).code, 'reprint_needs_supervisor');
  assert.deepEqual(decidePrint({ ...base, state: 'printed', printCount: 1, isSupervisor: true }), { ok: true, reprint: true });
  // International orders print once their DHL label exists.
  assert.deepEqual(decidePrint({ ...base, state: 'manual_international' }), { ok: true, reprint: false });
});

test('backoff grows and honours Retry-After', () => {
  assert.equal(nextBackoffMs(1), 30_000);
  assert.equal(nextBackoffMs(2), 120_000);
  assert.equal(nextBackoffMs(9), 3_600_000);
  assert.equal(nextBackoffMs(1, 90_000), 90_000);
});

test('settings parse and sanitize', () => {
  const couriers = ['DHL Express', 'أرامكس'];
  assert.deepEqual(parseShippingSettings({}), { precreateEnabled: false, bigPickupThreshold: 50, internationalAutoCouriers: couriers });
  assert.deepEqual(
    parseShippingSettings({ 'shipping.precreate_enabled': '1', 'shipping.big_pickup_threshold': '80' }),
    { precreateEnabled: true, bigPickupThreshold: 80, internationalAutoCouriers: couriers },
  );
  assert.equal(parseShippingSettings({ 'shipping.big_pickup_threshold': 'abc' }).bigPickupThreshold, 50);
  assert.equal(parseShippingSettings({ 'shipping.big_pickup_threshold': '2' }).bigPickupThreshold, 5);
  assert.deepEqual(sanitizeShippingSettingsPatch({ v2Enabled: true, precreateEnabled: 'yes', other: 1 }), {});
  assert.deepEqual(sanitizeShippingSettingsPatch({ bigPickupThreshold: 120 }), { bigPickupThreshold: 120 });
  assert.deepEqual(sanitizeShippingSettingsPatch({ bigPickupThreshold: 3 }), {});
  assert.deepEqual(sanitizeShippingSettingsPatch({ bigPickupThreshold: '60' }), {});
});

test('pickOutgoingShipment: skips returns, cancelled and label-less entries', async () => {
  const { pickOutgoingShipment } = await import('@/app/lib/shipping/rules');
  const outgoing = {
    id: 1,
    type: 'shipment',
    status: 'created',
    label: { format: 'pdf', url: 'https://cdn.salla.sa/shipping-policy/1.pdf' },
    tracking_number: '291743260130',
    courier_name: 'سمسا',
  };
  assert.equal(pickOutgoingShipment([outgoing])?.labelUrl, 'https://cdn.salla.sa/shipping-policy/1.pdf');
  assert.equal(pickOutgoingShipment([outgoing])?.trackingNumber, '291743260130');
  assert.equal(pickOutgoingShipment([{ ...outgoing, type: 'return' }]), null);
  assert.equal(pickOutgoingShipment([{ ...outgoing, status: 'cancelled' }]), null);
  assert.equal(pickOutgoingShipment([{ ...outgoing, label: null }]), null);
  assert.equal(pickOutgoingShipment([{ ...outgoing, type: 'return' }, { ...outgoing, id: 2 }])?.id, '2');
  assert.equal(pickOutgoingShipment(null), null);
});

test('canRetryAtStation: failed, or a label late by 3+ minutes', async () => {
  const { canRetryAtStation } = await import('@/app/lib/shipping/rules');
  const now = Date.UTC(2026, 10, 10, 18, 0);
  const ago = (minutes: number) => new Date(now - minutes * 60_000);
  assert.equal(canRetryAtStation({ state: 'failed', creatingAt: null, nowMs: now }), true);
  assert.equal(canRetryAtStation({ state: 'awaiting_label', creatingAt: ago(1), nowMs: now }), false);
  assert.equal(canRetryAtStation({ state: 'awaiting_label', creatingAt: ago(3), nowMs: now }), true);
  assert.equal(canRetryAtStation({ state: 'awaiting_label', creatingAt: null, nowMs: now }), false);
  assert.equal(canRetryAtStation({ state: 'creating', creatingAt: ago(20), nowMs: now }), false);
  assert.equal(canRetryAtStation({ state: 'label_ready', creatingAt: ago(20), nowMs: now }), false);
});
