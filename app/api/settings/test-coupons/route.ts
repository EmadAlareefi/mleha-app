import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { log } from '@/app/lib/logger';
import { NEW_ORDER_STATUS_ID } from '@/app/lib/order-prep/sync-rules';
import { MERCHANT_ID } from '@/app/lib/order-prep/queue';
import { getTestCouponCodes, getTestCouponUsage, saveTestCouponCodes } from '@/app/lib/test-coupons';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function isAdminSession() {
  const session = await getServerSession(authOptions);
  const user = session?.user as { role?: string; roles?: string[] } | undefined;
  return user?.role === 'admin' || (Array.isArray(user?.roles) && user.roles.includes('admin'));
}

async function respond(codes: string[]) {
  const usage = await getTestCouponUsage(MERCHANT_ID, codes, NEW_ORDER_STATUS_ID).catch((error) => {
    log.warn('Failed to count test coupon orders', { error: error instanceof Error ? error.message : error });
    return codes.map((code) => ({ code, waitingPrep: 0, last30Days: 0 }));
  });
  return NextResponse.json({ success: true, codes, usage });
}

/** GET /api/settings/test-coupons — the list and how many orders use each code. */
export async function GET() {
  if (!(await isAdminSession())) return NextResponse.json({ error: 'غير مصرح لك بإدارة الإعدادات' }, { status: 403 });
  return respond(await getTestCouponCodes({ fresh: true }));
}

/** PUT /api/settings/test-coupons { codes: string[] } — replaces the list. */
export async function PUT(request: NextRequest) {
  if (!(await isAdminSession())) return NextResponse.json({ error: 'غير مصرح لك بإدارة الإعدادات' }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { codes?: unknown } | null;
  if (!body || !Array.isArray(body.codes)) return NextResponse.json({ error: 'قائمة الكوبونات غير صالحة' }, { status: 400 });
  try {
    const codes = await saveTestCouponCodes(body.codes);
    log.info('Test coupons updated', { count: codes.length });
    return respond(codes);
  } catch (error) {
    log.error('Failed to save test coupons', { error: error instanceof Error ? error.message : error });
    return NextResponse.json({ error: 'فشل حفظ كوبونات الاختبار' }, { status: 500 });
  }
}
