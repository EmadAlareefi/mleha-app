import { prisma } from '@/lib/prisma';
import { withOrderShipTo } from './local-shipping/order-shipping-snapshot';
import { getSallaOrder, getSallaOrderInvoices } from './salla-api';
import {
  buildInvoiceData,
  generateSallaInvoicePdf,
  invoiceTotalMatchesOrder,
  selectCustomerSalesInvoice,
} from './salla-invoice-pdf';

export async function renderJourneyInvoice(merchantId: string, orderId: string) {
  const live = await getSallaOrder(merchantId, orderId);
  if (!live) return { status: 404, error: 'Order not found' } as const;
  const order = await withOrderShipTo(merchantId, live);
  const invoices = await getSallaOrderInvoices(merchantId, orderId);
  const data = buildInvoiceData(order, selectCustomerSalesInvoice(invoices, order.id));
  if (!invoiceTotalMatchesOrder(data, order)) {
    return { status: 409, error: 'Invoice totals do not reconcile' } as const;
  }
  return { status: 200, pdf: await generateSallaInvoicePdf(data) } as const;
}

export async function prepareJourneyInvoice(merchantId: string, orderId: string, url: string) {
  const expiresAt = new Date(Number(new URL(url).searchParams.get('exp')) * 1000);
  const invoice = await renderJourneyInvoice(merchantId, orderId);
  if (invoice.status !== 200) throw new Error(invoice.error);
  await prisma.journeyInvoicePdf.create({
    data: { merchantId, orderId, expiresAt, pdf: new Uint8Array(invoice.pdf) },
  });
}
