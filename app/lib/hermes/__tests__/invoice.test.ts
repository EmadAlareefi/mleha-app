import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { GET as getInvoice } from '@/app/api/integrations/hermes/orders/[orderReference]/invoice/route';
import { setHermesStore } from '../handler';
import { setInvoicePdfRenderer } from '../invoice';
import { HERMES_SCOPES } from '../scopes';
import { addCredential, createMemoryStore, emptyDb, makeOrder, MERCHANT_B, request, routeParams, TEST_PEPPER, type FixtureDb } from './fixtures';

process.env.HERMES_API_KEY_PEPPER = TEST_PEPPER;
process.env.HERMES_API_ENABLED = 'true';

const PDF = new TextEncoder().encode('%PDF-1.7 fake');
let db: FixtureDb;
let calls: string[];

beforeEach(() => {
  db = emptyDb();
  calls = [];
  setHermesStore(createMemoryStore(db));
  setInvoicePdfRenderer(async (merchantId, orderId) => {
    calls.push(`${merchantId}:${orderId}`);
    return { ok: true, pdf: PDF, filename: 'invoice-INV 1/2.pdf', invoiceNumber: 'INV 1/2' };
  });
});
afterEach(() => setInvoicePdfRenderer(null));

const call = (reference: string, apiKey: string) =>
  getInvoice(request(`/api/integrations/hermes/orders/${reference}/invoice`, { apiKey }), routeParams({ orderReference: reference }));

test('returns the invoice PDF for the order number and audits it as full PII', async () => {
  const order = makeOrder({ referenceId: '76000001' });
  db.orders.push(order);
  const { apiKey } = addCredential(db, [HERMES_SCOPES.MANAGER_PII]);

  const res = await call('76000001', apiKey);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.equal(res.headers.get('content-disposition'), 'attachment; filename="invoice-INV_1_2.pdf"');
  assert.equal(res.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.ok(res.headers.get('x-request-id'));
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), PDF);
  assert.deepEqual(calls, [`${order.merchantId}:${order.orderId}`]);

  const audit = db.audits.at(-1)!;
  assert.equal(audit.action, 'orders.invoice_pdf');
  assert.equal(audit.outcome, 'success');
  assert.equal(audit.classification, 'pii:full');
  assert.equal(audit.targetId, order.id);
});

test('support-only credentials cannot download invoices', async () => {
  db.orders.push(makeOrder({ referenceId: '76000001' }));
  const { apiKey } = addCredential(db, [HERMES_SCOPES.SUPPORT_READ]);
  const res = await call('76000001', apiKey);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error.details.required_scope, HERMES_SCOPES.MANAGER_PII);
  assert.deepEqual(calls, []);
});

test('unknown or other-merchant orders are not_found without rendering', async () => {
  db.orders.push(makeOrder({ referenceId: '76000002', merchantId: MERCHANT_B }));
  const { apiKey } = addCredential(db, [HERMES_SCOPES.MANAGER_PII]);
  for (const reference of ['76000002', '76009999']) {
    const res = await call(reference, apiKey);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'not_found');
  }
  assert.deepEqual(calls, []);
  assert.equal(db.audits.at(-1)!.outcome, 'not_found');
});

test('an order missing in Salla is not_found', async () => {
  db.orders.push(makeOrder({ referenceId: '76000001' }));
  setInvoicePdfRenderer(async () => null);
  const { apiKey } = addCredential(db, [HERMES_SCOPES.MANAGER_PII]);
  assert.equal((await call('76000001', apiKey)).status, 404);
});

test('generation problems return document_unavailable with a reason', async () => {
  db.orders.push(makeOrder({ referenceId: '76000001' }));
  const { apiKey } = addCredential(db, [HERMES_SCOPES.MANAGER_PII]);

  setInvoicePdfRenderer(async () => ({ ok: false, reason: 'totals_do_not_reconcile' }));
  let res = await call('76000001', apiKey);
  assert.equal(res.status, 422);
  let body = await res.json();
  assert.equal(body.error.code, 'document_unavailable');
  assert.equal(body.error.details.reason, 'totals_do_not_reconcile');

  setInvoicePdfRenderer(async () => {
    throw new Error('Salla 500 for customer 0555555555');
  });
  res = await call('76000001', apiKey);
  assert.equal(res.status, 422);
  body = await res.json();
  assert.equal(body.error.details.reason, 'generation_failed');
  assert.ok(!JSON.stringify(body).includes('0555555555'));
  assert.equal(db.audits.at(-1)!.outcome, 'error');
});

test('rejects malformed order numbers', async () => {
  const { apiKey } = addCredential(db, [HERMES_SCOPES.MANAGER_PII]);
  assert.equal((await call('abc;drop', apiKey)).status, 400);
});
