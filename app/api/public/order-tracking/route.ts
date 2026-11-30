import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { MERCHANT_ID } from '@/app/lib/order-manage/access-service';
import { TOO_MANY, jsonNoStore, readJson, rejectForeignOrigin, requestIpHash } from '@/app/lib/order-manage/http';
import { normalizeAwb, trackOrders } from '@/app/lib/order-tracking/service';
import { normalizeOrderReference } from '@/app/lib/salla-order-reference';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Same ledger and budget as the other public order lookups (returns, /my-order). */
const WINDOW_MS = 10 * 60_000;
const MAX_REQUESTS_PER_IP = 30;
const MAX_MISSES_PER_IP = 10;

async function isLimited(ipHash: string | null): Promise<boolean> {
  if (!ipHash) return false;
  const since = new Date(Date.now() - WINDOW_MS);
  const [total, misses] = await Promise.all([
    prisma.publicOrderLookupAttempt.count({ where: { ipHash, createdAt: { gte: since } } }),
    prisma.publicOrderLookupAttempt.count({ where: { ipHash, found: false, createdAt: { gte: since } } }),
  ]);
  return total >= MAX_REQUESTS_PER_IP || misses >= MAX_MISSES_PER_IP;
}

/** Kept for abuse triage; a mobile number is never stored, only that one was tried. */
function ledgerReference(by: unknown, value: unknown): string {
  if (by === 'order') return `track:order:${normalizeOrderReference(value) ?? '?'}`;
  if (by === 'awb') return `track:awb:${normalizeAwb(value) ?? '?'}`;
  return 'track:phone';
}

/**
 * POST /api/public/order-tracking { by: 'order' | 'awb' | 'phone', value, mobile? }
 *
 * Public tracking for /track. An unknown order and a wrong mobile get the same
 * answer, so the route cannot be used to test which numbers exist.
 */
export async function POST(request: NextRequest) {
  const foreign = rejectForeignOrigin(request);
  if (foreign) return foreign;

  const ipHash = requestIpHash(request);
  try {
    if (await isLimited(ipHash)) return jsonNoStore(TOO_MANY, 429);

    const body = await readJson(request);
    const result = await trackOrders({ by: body.by, value: body.value, mobile: body.mobile });
    if (result.status === 'invalid') return jsonNoStore({ error: result.message, code: 'invalid' }, 400);

    const found = result.status === 'found';
    if (ipHash) {
      await prisma.publicOrderLookupAttempt
        .create({ data: { ipHash, merchantId: MERCHANT_ID, reference: ledgerReference(body.by, body.value), found } })
        .catch((error) => log.warn('Tracking: failed to record attempt', { error: error instanceof Error ? error.message : error }));
    }

    if (!found) {
      return jsonNoStore({ error: 'لم نجد طلباً بهذه البيانات. تأكدي من الرقم وحاولي مرة أخرى.', code: 'not_found' }, 404);
    }
    return jsonNoStore({ orders: result.orders });
  } catch (error) {
    log.error('Order tracking failed', { error: error instanceof Error ? error.message : error });
    return jsonNoStore({ error: 'حدث خطأ، يرجى المحاولة لاحقاً.' }, 500);
  }
}
