import { NextResponse } from 'next/server';
import { readJson } from '@/app/lib/order-prep/route-responses';
import { requireShortageUser, runAction, text, whole } from '@/app/lib/shortages/api-helpers';
import { recordArrival, setSourcing } from '@/app/lib/shortages/service';
import { loadArrivals, loadCases } from '@/app/lib/shortages/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Saleh's page: what is missing, and what arrived lately. */
export async function GET() {
  const auth = await requireShortageUser('shortage-sourcing');
  if ('response' in auth) return auth.response;
  const [cases, arrivals] = await Promise.all([loadCases('sourcing'), loadArrivals()]);
  return NextResponse.json({ success: true, cases, arrivals });
}

export async function POST(request: Request) {
  const auth = await requireShortageUser('shortage-sourcing');
  if ('response' in auth) return auth.response;
  const { actor } = auth;
  const body = await readJson(request);
  return runAction(() => {
    if (body.action === 'arrival') {
      const requestId = text(body.requestId, 64);
      const variantKey = text(body.variantKey, 300);
      const quantity = whole(body.quantity);
      return requestId && variantKey && quantity >= 1 && quantity <= 1000 ? recordArrival({ requestId, variantKey, quantity }, actor) : null;
    }
    const caseId = text(body.caseId, 64);
    const lineId = text(body.lineId, 64);
    if (!caseId || !lineId || (body.result !== 'expected' && body.result !== 'unavailable')) return null;
    return setSourcing(caseId, whole(body.version), { lineId, result: body.result, date: body.date, note: text(body.note) }, actor);
  }, actor);
}
