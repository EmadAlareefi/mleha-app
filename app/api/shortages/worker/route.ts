import { NextResponse } from 'next/server';
import { log } from '@/app/lib/logger';
import { isCronAuthorized } from '@/app/lib/order-prep/route-auth';
import { runShortageWorker } from '@/app/lib/shortages/worker';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Vercel Cron, every 15 minutes: late pieces and anything a request left unfinished. */
export async function GET(request: Request) {
  if (!isCronAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json({ success: true, ...(await runShortageWorker()) });
  } catch (error) {
    log.error('Shortage worker failed', { error: error instanceof Error ? error.message : error });
    return NextResponse.json({ success: false, error: 'Worker failed' }, { status: 500 });
  }
}
