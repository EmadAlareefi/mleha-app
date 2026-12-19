import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';

import {
  buildJourneyNotificationData,
  extractJourneyRatingLink,
  extractJourneyShipment,
  isDeliveredJourneyStatus,
  normalizeJourneyTrackingLink,
  stepForJourneyEvent,
} from '../customer-journey-notifications';
import {
  createSignedCustomerDocumentUrl,
  signCustomerDocument,
  verifyCustomerDocumentSignature,
} from '../customer-document-links';
import {
  buildInvoiceData,
  generateSallaInvoicePdf,
  paginateInvoiceLineItems,
} from '../salla-invoice-pdf';

test('maps only trust-relevant Salla milestones', () => {
  assert.equal(stepForJourneyEvent('order.created', 'under_review'), 'order_received');
  assert.equal(stepForJourneyEvent('order.updated', 'in_progress'), null);
  assert.equal(stepForJourneyEvent('shipment.created', ''), 'shipped');
  assert.equal(stepForJourneyEvent('order.updated', 'delivering'), null);
  assert.equal(stepForJourneyEvent('order.updated', 'completed'), null);
  assert.equal(stepForJourneyEvent('order.updated', 'delivered'), 'product_rating');
  assert.equal(stepForJourneyEvent('order.updated', 'تم التوصيل'), 'product_rating');
  assert.equal(stepForJourneyEvent('order.refunded', 'restored'), 'refunded');
  assert.equal(stepForJourneyEvent('order.updated', 'restoring'), null);
});

test('recognizes only Salla delivered statuses as the rating milestone', () => {
  assert.equal(isDeliveredJourneyStatus('delivered'), true);
  assert.equal(isDeliveredJourneyStatus('تم التوصيل'), true);
  assert.equal(isDeliveredJourneyStatus('  تم   التوصيل  '), true);
  assert.equal(isDeliveredJourneyStatus('completed'), false);
  assert.equal(isDeliveredJourneyStatus('تم التنفيذ'), false);
});

test('extracts outbound shipment fields from current nested Salla payloads', () => {
  assert.deepEqual(
    extractJourneyShipment({
      shipping: {
        company: 'SMSA',
        shipment: {
          tracking_number: 'ABC123',
          tracking_link: 'https://tracking.example/ABC123',
          label: { url: 'https://labels.example/ABC123.pdf' },
        },
      },
    }),
    {
      carrier: 'SMSA',
      trackingNumber: 'ABC123',
      trackingLink: 'https://tracking.example/ABC123',
      labelUrl: 'https://labels.example/ABC123.pdf',
    }
  );
});

test('rejects Salla placeholder tracking links used before a label is ready', () => {
  const placeholders = [
    '0',
    'https://www.smsaexpress.com/en/gb/track-shipment?track=0',
    'https://mydhl.express.dhl/sa/en/tracking.html#/results?id=0',
  ];

  for (const placeholder of placeholders) {
    assert.equal(normalizeJourneyTrackingLink(placeholder), '');
  }
});

test('uses a later valid carrier link instead of an earlier Salla placeholder', () => {
  const trackingLink = 'https://aj-ex.com/tracking?tracking_number=AJA100017301176';
  const result = extractJourneyShipment(
    { shipping: { shipment: { tracking_link: '0' } } },
    { shipping: { shipment: { tracking_link: trackingLink } } }
  );

  assert.equal(result.trackingLink, trackingLink);
});

test('ignores return candidates when an outbound shipment is available', () => {
  const result = extractJourneyShipment({
    shipments: [
      { type: 'return', tracking_number: 'RETURN1' },
      { type: 'shipment', tracking_number: 'OUT1', courier_name: 'AJEX' },
    ],
  });
  assert.equal(result.trackingNumber, 'OUT1');
  assert.equal(result.carrier, 'AJEX');
});

test('uses the current Salla rating URL and builds safe customer data', () => {
  const order = {
    id: 42,
    reference_id: 10042,
    customer: { first_name: 'نورة', mobile: '0500000000', mobile_code: '+966' },
    urls: {
      rating: 'https://store.example/rate/order-token',
      customer: 'https://store.example/order/order-token',
    },
  };
  assert.equal(extractJourneyRatingLink(order), order.urls.rating);
  assert.deepEqual(buildJourneyNotificationData(order), {
    customerName: 'نورة',
    orderNumber: '10042',
    carrier: undefined,
    trackingNumber: undefined,
    trackingLink: undefined,
    ratingLink: order.urls.rating,
    customerOrderLink: order.urls.customer,
    refundAmount: undefined,
    currency: undefined,
  });
});

test('signs expiring document links and rejects tampering or expiry', () => {
  process.env.CUSTOMER_DOCUMENT_SIGNING_SECRET = 'test-secret-that-is-at-least-32-characters-long';
  process.env.CUSTOMER_DOCUMENT_BASE_URL = 'https://app.example';
  const exp = 2_000_000_000;
  const signature = signCustomerDocument('invoice', 'merchant-1', 'order-1', exp);
  assert.equal(
    verifyCustomerDocumentSignature({
      kind: 'invoice',
      merchantId: 'merchant-1',
      orderId: 'order-1',
      expiresAt: exp,
      signature,
      nowSeconds: exp - 1,
    }),
    true
  );
  assert.equal(
    verifyCustomerDocumentSignature({
      kind: 'invoice',
      merchantId: 'merchant-1',
      orderId: 'different-order',
      expiresAt: exp,
      signature,
      nowSeconds: exp - 1,
    }),
    false
  );
  assert.equal(
    verifyCustomerDocumentSignature({
      kind: 'invoice',
      merchantId: 'merchant-1',
      orderId: 'order-1',
      expiresAt: exp,
      signature,
      nowSeconds: exp + 1,
    }),
    false
  );
  const url = new URL(
    createSignedCustomerDocumentUrl({
      kind: 'invoice',
      merchantId: 'merchant-1',
      orderId: 'order-1',
      expiresAt: exp,
    })
  );
  assert.equal(url.pathname, '/api/public/order-documents/invoice/merchant-1/order-1');
  assert.equal(url.searchParams.get('exp'), String(exp));
});

test('local invoice fallback uses complete order amounts', () => {
  const order: any = {
    id: 1,
    reference_id: '1001',
    status: { slug: 'under_review', name: 'تحت المراجعة' },
    date: { created: '2026-08-09 10:00:00', updated: '2026-08-09 10:00:00' },
    customer: { id: 1, first_name: 'سارة', last_name: '', mobile: '0500000000', email: '' },
    amounts: {
      sub_total: { amount: 100, currency: 'SAR' },
      shipping_cost: { amount: 20, currency: 'SAR' },
      cash_on_delivery: { amount: 5, currency: 'SAR' },
      total_discount: { amount: 10, currency: 'SAR' },
      tax: { percent: 15, amount: { amount: 15, currency: 'SAR' } },
      total: { amount: 130, currency: 'SAR' },
    },
    items: [
      {
        id: 1,
        name: 'فستان',
        quantity: 1,
        currency: 'SAR',
        amounts: {
          price_without_tax: { amount: 100, currency: 'SAR' },
          total_discount: { amount: 0, currency: 'SAR' },
          tax: { percent: '15', amount: { amount: 15, currency: 'SAR' } },
          total: { amount: 115, currency: 'SAR' },
        },
      },
    ],
  };
  const invoice = buildInvoiceData(order, null);
  assert.equal(invoice.subtotal, 100);
  assert.equal(invoice.shipping, 20);
  assert.equal(invoice.codFee, 5);
  assert.equal(invoice.couponAmount, 10);
  assert.equal(invoice.taxAmount, 15);
  assert.equal(invoice.total, 130);
});

test('invoice item pagination preserves every line item in order', () => {
  const items = Array.from({ length: 27 }, (_, index) => `item-${index + 1}`);
  const pages = paginateInvoiceLineItems(items);

  assert.deepEqual(pages.map((page) => page.length), [5, 10, 10, 2]);
  assert.deepEqual(pages.flat(), items);
});

test('local invoice fallback multiplies per-unit amounts by quantity', () => {
  const order: any = {
    id: 2,
    reference_id: '1002',
    status: { slug: 'under_review', name: 'تحت المراجعة' },
    date: { created: '2026-08-09 10:00:00', updated: '2026-08-09 10:00:00' },
    customer: { id: 2, first_name: 'نورة', last_name: '', mobile: '0500000001', email: '' },
    amounts: {},
    items: [
      {
        id: 1,
        name: 'عباءة',
        quantity: 3,
        currency: 'SAR',
        amounts: {
          price_without_tax: { amount: 100, currency: 'SAR' },
          total_discount: { amount: 0, currency: 'SAR' },
          tax: { percent: '15', amount: { amount: 15, currency: 'SAR' } },
          total: { amount: 345, currency: 'SAR' },
        },
      },
    ],
  };

  const invoice = buildInvoiceData(order, null);
  assert.equal(invoice.subtotal, 300);
  assert.equal(invoice.taxAmount, 45);
  assert.equal(invoice.total, 345);
});

test('rendered invoice adds continuation pages for every product chunk', async () => {
  const items = Array.from({ length: 16 }, (_, index) => ({
    id: index + 1,
    name: `منتج ${index + 1}`,
    sku: `SKU-${index + 1}`,
    quantity: 1,
    currency: 'SAR',
    amounts: {
      price_without_tax: { amount: 10, currency: 'SAR' },
      total_discount: { amount: 0, currency: 'SAR' },
      tax: { percent: '15', amount: { amount: 1.5, currency: 'SAR' } },
      total: { amount: 11.5, currency: 'SAR' },
    },
  }));
  const order: any = {
    id: 3,
    reference_id: '1003',
    status: { slug: 'under_review', name: 'تحت المراجعة' },
    date: { created: '2026-08-09 10:00:00', updated: '2026-08-09 10:00:00' },
    customer: { id: 3, first_name: 'ريم', last_name: '', mobile: '0500000002', email: '' },
    amounts: {
      sub_total: { amount: 160, currency: 'SAR' },
      tax: { percent: 15, amount: { amount: 24, currency: 'SAR' } },
      total: { amount: 184, currency: 'SAR' },
    },
    items,
  };

  const rendered = await generateSallaInvoicePdf(buildInvoiceData(order, null));
  const pdf = await PDFDocument.load(rendered);

  // Three item-table pages (5 + 10 + 1), followed by the declaration page.
  assert.equal(pdf.getPageCount(), 4);
});

test('only fresh invoice upload failures receive up to two retries', async () => {
  const { shouldRetryInvoice } = await import('../customer-journey-notifications');
  const row = { step: 'order_received', createdAt: new Date(), attemptCount: 0 };
  const media = 'Code: 131053 Error: Media upload error';
  assert.equal(shouldRetryInvoice(row, media), true);
  assert.equal(shouldRetryInvoice({ ...row, attemptCount: 1 }, media), true);
  assert.equal(shouldRetryInvoice({ ...row, attemptCount: 2 }, media), false);
  assert.equal(shouldRetryInvoice({ ...row, step: 'shipped' }, media), false);
  assert.equal(shouldRetryInvoice({ ...row, createdAt: new Date(0) }, media), false);
  assert.equal(shouldRetryInvoice(row, 'Code: 131026'), false);
});

test('duplicate and late Zoko events cannot schedule another retry or undo a receipt', async () => {
  const { reconcileCustomerJourneyDelivery } = await import('../customer-journey-notifications');
  const row = { status: 'accepted', step: 'order_received', createdAt: new Date(), attemptCount: 0 };
  const findUnique = async () => row;
  const updateMany = async ({ where, data }: {
    where: { status: string | { in: string[] } }; data: { status: string };
  }) => {
    const allowed = typeof where.status === 'string' ? [where.status] : where.status.in;
    if (!allowed.includes(row.status)) return { count: 0 };
    row.status = data.status;
    return { count: 1 };
  };
  const db = { findUnique, updateMany } as unknown as Parameters<typeof reconcileCustomerJourneyDelivery>[1];
  const update = (deliveryStatus: string) => reconcileCustomerJourneyDelivery({
    providerMessageId: 'mock-id', deliveryStatus, failureReason: 'Code: 131053 Error: Media upload error',
  }, db);
  assert.equal((await update('failed')).count, 1);
  assert.equal(row.status, 'retrying');
  assert.equal((await update('failed')).count, 0);
  assert.equal((await update('sent')).count, 0);
  await update('seen');
  await update('delivered');
  await update('failed');
  assert.equal(row.status, 'read');
});
