import { getSallaOrderInvoices, type SallaOrder } from '@/app/lib/salla-api';
import { withOrderShipTo } from '@/app/lib/local-shipping/order-shipping-snapshot';
import {
  buildInvoiceData,
  generateSallaInvoicePdf,
  invoiceTotalMatchesOrder,
  selectCustomerSalesInvoice,
} from '@/app/lib/salla-invoice-pdf';

export type OrderInvoicePdfResult =
  | { ok: true; pdf: Buffer | Uint8Array; filename: string; invoiceNumber: string | null }
  | { ok: false; reason: 'totals_do_not_reconcile' };

/**
 * Renders the staff-facing tax invoice (فاتورة ضريبية) for one Salla order —
 * the same PDF `/invoices/[id]/pdf` serves. Read-only: it fetches the order's
 * official Salla invoice and the stored ship-to address, and writes nothing.
 */
export async function renderOrderInvoicePdf(merchantId: string, order: SallaOrder): Promise<OrderInvoicePdfResult> {
  const invoices = await getSallaOrderInvoices(merchantId, order.id).catch(() => []);
  const taxInvoice = selectCustomerSalesInvoice(invoices, order.id);
  const data = buildInvoiceData(await withOrderShipTo(merchantId, order), taxInvoice);
  if (!invoiceTotalMatchesOrder(data, order)) return { ok: false, reason: 'totals_do_not_reconcile' };
  const pdf = await generateSallaInvoicePdf(data);
  return {
    ok: true,
    pdf,
    filename: `invoice-${data.invoiceNumber || order.id}.pdf`,
    invoiceNumber: data.invoiceNumber || null,
  };
}
