import { NextResponse } from 'next/server';
import { log } from '@/app/lib/logger';
import { isCronAuthorized } from '@/app/lib/order-prep/route-auth';
import { runShipmentDetection } from '@/app/lib/complaints/shipping-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Vercel Cron, hourly: find delivery problems on SMSA/AJEX shipments from the last 30 days. */
export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const summary = await runShipmentDetection();
    log.info('complaints: shipment detection done', summary);
    return NextResponse.json({ success: true, ...summary });
  } catch (error) {
    log.error('complaints: shipment detection failed', { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ success: false, error: 'Detection failed' }, { status: 500 });
  }
}
