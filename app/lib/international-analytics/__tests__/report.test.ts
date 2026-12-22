import assert from 'node:assert/strict';
import test from 'node:test';
import { cityLabel, countryKey, courierLabel, sourceLabel } from '../labels';
import { resolveInternationalPeriod } from '../period';
import { buildReport, buildTrend, factsToCsv } from '../report';
import type { Fact, InternationalReport } from '../types';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-22T12:00:00Z');
const period = { from: new Date(NOW - 30 * DAY), to: new Date(NOW), label: '30', days: 30 };
const previous = { from: new Date(NOW - 60 * DAY), to: new Date(NOW - 30 * DAY), label: 'prev' };
let next = 1;

const fact = (patch: Partial<Fact> = {}): Fact => ({
  orderId: String(next), orderNumber: `N${next++}`, placedAt: NOW - 20 * DAY, country: 'AE', city: 'دبي', status: 'delivered', statusName: 'تم التوصيل',
  pendingPayment: false, currency: 'AED', total: 100, shipping: 10, tax: 0, discount: 0, refunded: 0, payment: 'credit_card', source: '', campaign: '',
  device: 'mobile', courier: 'DHL', weightKg: 1, customer: `c${next}`, returning: false, missing: [], items: [{ key: 'p', sku: 's', name: 'فستان', qty: 1, revenue: 90 }],
  sizes: [], packedAt: null, labelAt: null, shippedAt: null, deliveredAt: null, returns: [], infoRequest: null, approvedAsIs: false, doNotShip: false,
  shippingProblem: false, complaints: 0, carrierIssues: 0, ...patch,
});
const store = { orders: 10, revenue: 1000, canceled: 2, placed: 12 };
const report = (facts: Fact[], extra: object = {}) => buildReport({ facts, store, previousStore: store, period, previous, nowMs: NOW, ...extra });
const kpi = (result: InternationalReport, key: string) => {
  const found = Object.values(result.kpis).flat().find((entry) => entry.key === key);
  assert.ok(found, key);
  return found;
};

test('cancelled and unpaid orders are not sales', () => {
  const result = report([fact(), fact({ total: 300 }), fact({ status: 'canceled', total: 999 }), fact({ status: 'payment_pending', pendingPayment: true, total: 999 })]);
  assert.equal(kpi(result, 'orders').value, 2);
  assert.equal(kpi(result, 'revenue').value, 400);
  assert.equal(kpi(result, 'aov').value, 200);
  assert.equal(kpi(result, 'revenueShare').value, 40);
  assert.equal(kpi(result, 'cancelPct').value, 25);
  assert.equal(kpi(result, 'canceledValue').value, 999);
  // Abroad 200 an order; in the Kingdom 600 over 8 orders = 75.
  assert.ok(Math.abs((kpi(result, 'aovVsDomestic').value ?? 0) - 166.67) < 0.01);
});

test('previous period is compared, live counts are not', () => {
  const result = report([fact({ total: 200 }), fact({ total: 100, placedAt: NOW - 40 * DAY })]);
  assert.equal(kpi(result, 'revenue').previous, 100);
  assert.equal(kpi(result, 'inTransit').previous, null);
  assert.equal(result.countries[0].previousRevenue, 100);
  assert.equal(kpi(report([fact()], { previous: null, previousStore: null }), 'revenue').previous, null);
});

test('delivery stages and carrier time', () => {
  const placedAt = NOW - 20 * DAY;
  const result = report([
    fact({ placedAt, packedAt: placedAt + 10 * HOUR, labelAt: placedAt + 20 * HOUR, shippedAt: placedAt + 48 * HOUR, deliveredAt: placedAt + 6 * DAY }),
    // No "shipped" event: the waybill starts the carrier's clock.
    fact({ placedAt, labelAt: placedAt + DAY, deliveredAt: placedAt + 9 * DAY }),
  ]);
  assert.equal(kpi(result, 'deliveryMedian').value, 7.5 * 24);
  assert.equal(kpi(result, 'transitMedian').value, 6 * 24);
  assert.equal(kpi(result, 'within7Pct').value, 50);
  assert.equal(kpi(result, 'label24Pct').value, 100);
  assert.deepEqual(result.deliveryBuckets.map((row) => row.count), [0, 0, 1, 1, 0, 0]);
  assert.equal(result.funnel.at(-1)?.count, 2);
});

test('funnel never grows, even when a step has no record of its own', () => {
  const { funnel } = report([fact(), fact({ status: 'completed', packedAt: NOW }), fact({ status: 'under_review' }), fact({ status: 'canceled' })]);
  assert.deepEqual(funnel.map((row) => row.count), [4, 3, 2, 1, 1, 1]);
});

test('late orders are listed with why; returned and delivered ones are not', () => {
  const { attention } = report([
    fact({ status: 'shipped', shippedAt: NOW - 15 * DAY }),
    fact({ status: 'under_review', placedAt: NOW - 6 * DAY, infoRequest: { sentAt: NOW - 6 * DAY, submittedAt: null, status: 'pending', holdActive: true } }),
    fact({ status: 'under_review', placedAt: NOW - 2 * DAY }),
    fact({ status: 'restored', shippedAt: NOW - 18 * DAY }),
    fact(),
  ]);
  assert.deepEqual(attention.rows.map((row) => row.days), [15, 6]);
  assert.equal(attention.rows[1].reason, 'بانتظار بيانات العميلة');
});

test('filters narrow the figures but keep every option', () => {
  const facts = [fact(), fact({ country: 'QA', courier: 'أرامكس', total: 50 })];
  const result = report(facts, { country: 'QA' });
  assert.equal(kpi(result, 'revenue').value, 50);
  assert.deepEqual(result.filters.countries.map((row) => row.key), ['AE', 'QA']);
  assert.equal(result.countries.length, 1);
});

test('customers, returns and answers', () => {
  const result = report([
    fact({ customer: 'a' }), fact({ customer: 'a', returning: true }), fact({ customer: 'b', returning: true, returns: [{ type: 'exchange', status: 'completed', reason: 'size_issue' }] }),
    fact({ customer: 'c', returns: [{ type: 'return', status: 'cancelled', reason: 'other' }], infoRequest: { sentAt: NOW - DAY, submittedAt: NOW - DAY + 3 * HOUR, status: 'applied', holdActive: false } }),
  ]);
  assert.equal(kpi(result, 'customers').value, 3);
  assert.equal(kpi(result, 'newCustomers').value, 2);
  assert.equal(kpi(result, 'returningPct').value, 50);
  assert.equal(kpi(result, 'returnPct').value, 25);
  assert.equal(kpi(result, 'infoAnswerHours').value, 3);
  assert.deepEqual(result.returnReasons.map((row) => row.key), ['size_issue']);
});

test('an empty period gives no NaN', () => {
  const result = report([], { store: { orders: 0, revenue: 0, canceled: 0, placed: 0 } });
  for (const entry of Object.values(result.kpis).flat()) assert.ok(entry.value === null || Number.isFinite(entry.value), entry.key);
  assert.deepEqual(result.insights, []);
});

test('trend buckets use Riyadh days and lose no order', () => {
  const from = Date.parse('2026-12-01T00:00:00+03:00');
  const to = Date.parse('2026-12-04T00:00:00+03:00');
  const facts = [fact({ placedAt: Date.parse('2026-12-01T22:30:00Z') }), fact({ placedAt: from })];
  assert.deepEqual(buildTrend(facts, from, to, 'day').map((point) => [point.label, point.orders]), [['1/12', 1], ['2/12', 1], ['3/12', 0]]);
  assert.deepEqual(buildTrend(facts, Date.parse('2026-11-15T00:00:00+03:00'), to, 'month').map((point) => [point.label, point.orders]), [['11/26', 0], ['12/26', 2]]);
});

test('periods', () => {
  const year = resolveInternationalPeriod({ preset: '12m' }, NOW);
  assert.equal(year.current.from.toISOString(), '2025-12-22T21:00:00.000Z');
  assert.equal(year.previous, null);
  const month = resolveInternationalPeriod({ preset: '30d' }, NOW);
  assert.equal(month.previous?.to.getTime(), month.current.to.getTime() - 30 * DAY);
  const custom = resolveInternationalPeriod({ preset: 'custom', from: '2026-06-10', to: '2026-06-01' }, NOW);
  assert.equal(custom.current.from.toISOString(), '2026-05-31T21:00:00.000Z');
  assert.equal(custom.current.to.toISOString(), '2026-06-10T21:00:00.000Z');
  assert.equal(resolveInternationalPeriod({ preset: 'custom', from: 'x' }, NOW).current.key, '30d');
});

test('labels merge spellings', () => {
  assert.equal(countryKey('الامارات'), 'AE');
  assert.equal(countryKey('Kuwait | الكويت'), 'KW');
  assert.equal(countryKey('ae'), 'AE');
  assert.equal(cityLabel(' Dubai '), 'دبي');
  assert.equal(courierLabel('DHL Express'), 'DHL');
  assert.equal(courierLabel('أرامكس - شحن دولي'), 'أرامكس');
  assert.equal(sourceLabel('سناب شات'), sourceLabel('Snapchat'));
});

test('csv escapes quotes and formulas', () => {
  const csv = factsToCsv([fact({ city: '=HYPERLINK("x")' })]);
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.equal(csv.split('\r\n').length, 2);
});
