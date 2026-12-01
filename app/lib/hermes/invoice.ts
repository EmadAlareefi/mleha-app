import { log } from '@/app/lib/logger';
import { renderOrderInvoicePdf, type OrderInvoicePdfResult } from '@/app/lib/order-invoice-pdf';
import { getSallaOrder } from '@/app/lib/salla-api';
import type { HandlerResult, HermesContext } from './handler';
import { HermesError } from './http';
import { pickByReference } from './lookups';
import { redactForLog } from './pii';
import { parseOrderReference } from './validation';

/**
 * Order invoice PDF — the same document staff get from `/invoices/{n}/pdf`.
 * Read-only: no PrintNode job, no customer notification, no invoice record.
 */

export type InvoicePdfRenderer = (merchantId: string, sallaOrderId: string) => Promise<OrderInvoicePdfResult | null>;

const defaultRenderer: InvoicePdfRenderer = async (merchantId, sallaOrderId) => {
  const order = await getSallaOrder(merchantId, sallaOrderId);
  return order ? renderOrderInvoicePdf(merchantId, order) : null;
};

let renderer: InvoicePdfRenderer = defaultRenderer;

/** Test seam: replace the live Salla fetch + PDF render. */
export function setInvoicePdfRenderer(next: InvoicePdfRenderer | null): void {
  renderer = next ?? defaultRenderer;
}

export async function getOrderInvoicePdf(ctx: HermesContext): Promise<HandlerResult> {
  const reference = parseOrderReference(ctx.pathParams.orderReference ?? null, 'orderReference')!;
  const merchantId = ctx.credential.merchantId;
  const match = pickByReference(await ctx.store.findOrdersByReference(merchantId, reference), reference);
  if (!match) throw new HermesError('not_found');

  let rendered: OrderInvoicePdfResult | null;
  try {
    rendered = await renderer(merchantId, match.orderId);
  } catch (error) {
    log.error('hermes.invoice_pdf_failed', { requestId: ctx.requestId, orderId: match.orderId, error: redactForLog(error) });
    throw new HermesError('document_unavailable', { details: { reason: 'generation_failed' } });
  }
  if (!rendered) throw new HermesError('not_found');
  if (!rendered.ok) throw new HermesError('document_unavailable', { details: { reason: rendered.reason } });

  return {
    data: null,
    file: { body: rendered.pdf, contentType: 'application/pdf', filename: rendered.filename },
    audit: { targetType: 'order', targetId: match.id, resultCount: 1, classification: 'pii:full' },
  };
}
