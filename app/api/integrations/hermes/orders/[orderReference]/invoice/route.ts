import { createHermesHandler } from '@/app/lib/hermes/handler';
import { getOrderInvoicePdf } from '@/app/lib/hermes/invoice';
import { HERMES_SCOPES } from '@/app/lib/hermes/scopes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Invoice PDF for one customer-facing order number (application/pdf).
 * Contains the customer's full name, phone and address, so it needs the PII
 * scope. Contract: docs/hermes-openapi.json.
 */
const handler = createHermesHandler(
  {
    action: 'orders.invoice_pdf',
    scope: HERMES_SCOPES.MANAGER_PII,
    allowedParams: [],
  },
  getOrderInvoicePdf
);

export const GET = handler;
