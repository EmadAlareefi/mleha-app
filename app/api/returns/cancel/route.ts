import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { isPhoneProofRequired, orderBelongsToPhone } from '@/app/lib/returns/customer-phone';
import { isRateLimited } from '@/app/lib/returns/public-rate-limit';
import { cancelReturnRequest } from '@/app/lib/returns/cancel-service';
import { verifyReturnStatusToken } from '@/app/lib/returns/status-token';

export const runtime = 'nodejs';

/**
 * POST /api/returns/cancel { returnRequestId, merchantId, customerMobile }
 *                        | { returnRequestId, statusToken }
 *
 * Public: the customer cancels their own return / exchange request (changed
 * their mind) from the thank-you screen, the "existing request" screen (proof:
 * the order's mobile) or the status page (proof: its signed link token).
 * Rules live in app/lib/returns/cancel-service.ts.
 */
export async function POST(request: NextRequest) {
  if (isRateLimited(request, 'returns-cancel', 10)) {
    return NextResponse.json({ error: 'طلبات كثيرة، حاول مرة أخرى بعد قليل' }, { status: 429 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const { returnRequestId, merchantId, customerMobile, statusToken } = body;

    // The status page link is signed per request: it is proof enough.
    if (returnRequestId && typeof statusToken === 'string' && statusToken) {
      if (!verifyReturnStatusToken(String(returnRequestId), statusToken)) {
        return NextResponse.json({ error: 'غير مصرح لك بإلغاء هذا الطلب' }, { status: 403 });
      }
      const result = await cancelReturnRequest({ id: String(returnRequestId), actor: { kind: 'customer' } });
      if (!result.ok) {
        return NextResponse.json({ error: result.message, code: result.code }, { status: result.status });
      }
      return NextResponse.json({ success: true, returnRequest: result.request });
    }

    if (!returnRequestId || !merchantId) {
      return NextResponse.json({ error: 'returnRequestId and merchantId are required' }, { status: 400 });
    }

    const returnRequest = await prisma.returnRequest.findUnique({
      where: { id: String(returnRequestId) },
      select: { id: true, merchantId: true, customerPhone: true },
    });
    if (!returnRequest) {
      return NextResponse.json({ error: 'لم يتم العثور على طلب الإرجاع' }, { status: 404 });
    }
    if (returnRequest.merchantId !== merchantId) {
      return NextResponse.json({ error: 'غير مصرح لك بإلغاء هذا الطلب' }, { status: 403 });
    }
    // The caller must know the customer's mobile, the same proof used to look
    // the order up. The stored phone is already normalized.
    if (
      isPhoneProofRequired() &&
      !orderBelongsToPhone({ customer: { mobile: returnRequest.customerPhone } }, customerMobile)
    ) {
      log.warn('Rejected return cancel without matching customer mobile', { returnRequestId });
      return NextResponse.json({ error: 'غير مصرح لك بإلغاء هذا الطلب' }, { status: 403 });
    }

    const result = await cancelReturnRequest({ id: returnRequest.id, actor: { kind: 'customer' } });
    if (!result.ok) {
      return NextResponse.json({ error: result.message, code: result.code }, { status: result.status });
    }
    return NextResponse.json({ success: true, returnRequest: result.request });
  } catch (error) {
    log.error('Error cancelling return request', { error });
    return NextResponse.json({ error: 'حدث خطأ أثناء إلغاء طلب الإرجاع' }, { status: 500 });
  }
}
