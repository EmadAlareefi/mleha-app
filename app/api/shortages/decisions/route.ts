import { NextResponse } from 'next/server';
import { readJson } from '@/app/lib/order-prep/route-responses';
import { requireShortageUser, runAction, text, whole } from '@/app/lib/shortages/api-helpers';
import { DECISIONS, type Decision } from '@/app/lib/shortages/rules';
import { decide, markRefunded, markStockFixed, refundSupplement, resolveStaff, shipSupplement } from '@/app/lib/shortages/service';
import { loadCases } from '@/app/lib/shortages/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** R's page: orders waiting for the customer's answer and what follows from it. */
export async function GET() {
  const auth = await requireShortageUser('shortage-decisions');
  if ('response' in auth) return auth.response;
  return NextResponse.json({ success: true, cases: await loadCases('decisions') });
}

export async function POST(request: Request) {
  const auth = await requireShortageUser('shortage-decisions');
  if ('response' in auth) return auth.response;
  const { actor } = auth;
  const body = await readJson(request);
  const caseId = text(body.caseId, 64);
  const version = whole(body.version);
  return runAction(() => {
    if (!caseId) return null;
    switch (body.action) {
      case 'decide':
        return DECISIONS.includes(body.decision as Decision)
          ? decide(caseId, version, body.decision as Decision, text(body.note), actor)
          : null;
      case 'resolve_staff':
        return typeof body.done === 'boolean' ? resolveStaff(caseId, version, body.done, actor) : null;
      case 'mark_refunded':
        return markRefunded(caseId, version, actor);
      case 'mark_stock': {
        const lineId = text(body.lineId, 64);
        return lineId ? markStockFixed(caseId, version, lineId, actor) : null;
      }
      case 'ship_supplement': {
        const courier = text(body.courier, 80);
        const tracking = text(body.tracking, 80);
        return courier && tracking ? shipSupplement(caseId, version, { courier, tracking }, actor) : null;
      }
      case 'refund_supplement':
        return refundSupplement(caseId, version, actor);
      default:
        return null;
    }
  }, actor);
}
