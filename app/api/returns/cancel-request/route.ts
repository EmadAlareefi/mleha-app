import { NextRequest, NextResponse } from 'next/server';
import { requireReturnsStaff, staffActorName } from '@/app/lib/returns/staff-auth';
import { cancelReturnRequest } from '@/app/lib/returns/cancel-service';
import { log } from '@/app/lib/logger';

export const runtime = 'nodejs';

/**
 * POST /api/returns/cancel-request { id, reason? }
 * Staff cancel a return / exchange request because the customer changed their
 * mind. The request is kept as "cancelled" (not deleted); the pieces become
 * free for a new request and an AJEX pickup is released.
 */
export async function POST(request: NextRequest) {
  const auth = await requireReturnsStaff();
  if (auth.response) return auth.response;

  const body = await request.json().catch(() => null);
  const id = typeof body?.id === 'string' ? body.id : '';
  if (!id) return NextResponse.json({ error: 'معرف الطلب مطلوب' }, { status: 400 });

  try {
    const result = await cancelReturnRequest({
      id,
      actor: { kind: 'staff', name: staffActorName(auth.session) },
      reason: typeof body?.reason === 'string' ? body.reason : undefined,
    });
    if (!result.ok) return NextResponse.json({ error: result.message, code: result.code }, { status: result.status });
    return NextResponse.json({ success: true, returnRequest: result.request, message: 'تم إلغاء الطلب.' });
  } catch (error) {
    log.error('Staff cancel of return request failed', { id, error });
    return NextResponse.json({ error: 'حدث خطأ أثناء إلغاء الطلب' }, { status: 500 });
  }
}
