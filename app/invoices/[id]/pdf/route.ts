import { NextRequest, NextResponse } from 'next/server';

import { getSallaOrder, getSallaOrderByReference, type SallaOrder } from '@/app/lib/salla-api';
import { renderOrderInvoicePdf } from '@/app/lib/order-invoice-pdf';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MERCHANT_ID = process.env.NEXT_PUBLIC_MERCHANT_ID || '1696031053';

/**
 * GET /invoices/[id]/pdf
 *
 * Staff-authenticated endpoint that renders a Salla order's tax invoice
 * (فاتورة ضريبية) as a PDF. Customer/Zoko document delivery uses the separate
 * expiring HMAC route under `/api/public/order-documents`.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;

  if (!id || !id.trim()) {
    return NextResponse.json({ error: 'Order id is required' }, { status: 400 });
  }

  try {
    // Accept either a Salla order id or a reference (order) number.
    let order: SallaOrder | null = await getSallaOrder(MERCHANT_ID, id).catch(() => null);
    if (!order) {
      order = await getSallaOrderByReference(MERCHANT_ID, id).catch(() => null);
    }

    if (!order) {
      return NextResponse.json(
        { error: `No order found for "${id}"` },
        { status: 404 },
      );
    }

    const rendered = await renderOrderInvoicePdf(MERCHANT_ID, order);
    if (!rendered.ok) {
      return NextResponse.json({ error: 'Invoice totals do not reconcile' }, { status: 409 });
    }

    const download = request.nextUrl.searchParams.get('download');
    const disposition = download ? 'attachment' : 'inline';
    const filename = rendered.filename;

    return new NextResponse(new Uint8Array(rendered.pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${disposition}; filename="${filename}"`,
        'Cache-Control': 'private, max-age=0, no-store',
      },
    });
  } catch (error) {
    console.error('[GET /invoices/[id]/pdf] Error:', error);
    return NextResponse.json(
      { error: 'Failed to generate invoice PDF' },
      { status: 500 },
    );
  }
}
