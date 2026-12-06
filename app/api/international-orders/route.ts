import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { getAuditUser } from '@/app/lib/audit';
import { hasServiceAccess } from '@/app/lib/service-access';
import { log } from '@/app/lib/logger';
import {
  approveInternationalOrder,
  holdInternationalOrder,
  revokeInternationalApproval,
  listInternationalOrders,
  releaseInternationalOrder,
  sendCompletionMessage,
} from '@/app/lib/international-orders/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function requireUser() {
  const session = await getServerSession(authOptions);
  if (!session?.user) return { response: NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 }) };
  if (!hasServiceAccess(session, 'international-orders')) {
    return { response: NextResponse.json({ success: false, error: 'غير مصرح للوصول' }, { status: 403 }) };
  }
  return { user: session.user as any };
}

/** GET: open international orders with their shipping details. */
export async function GET() {
  const auth = await requireUser();
  if ('response' in auth) return auth.response;
  try {
    const orders = await listInternationalOrders();
    return NextResponse.json({ success: true, orders });
  } catch (error) {
    log.error('International orders: list failed', { error: error instanceof Error ? error.message : error });
    return NextResponse.json({ success: false, error: 'تعذر تحميل الطلبات' }, { status: 500 });
  }
}

/**
 * POST { action: 'hold', orderId, reason } | { action: 'approve', orderId, notes? }
 *   | { action: 'release' | 'revoke_approval' | 'send_message', orderId }.
 */
export async function POST(request: Request) {
  const auth = await requireUser();
  if ('response' in auth) return auth.response;
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    if (!orderId) return NextResponse.json({ success: false, error: 'طلب غير صالح' }, { status: 400 });
    const actor = getAuditUser(auth.user);

    if (body.action === 'hold') {
      const result = await holdInternationalOrder(
        { orderId, reason: typeof body.reason === 'string' ? body.reason : '' },
        { id: actor.id, name: actor.name || null, username: actor.username || null },
      );
      log.info('International orders: hold', { orderId, by: actor.name, ok: result.ok });
      return NextResponse.json({ success: result.ok, error: result.error }, { status: result.ok ? 200 : 400 });
    }
    if (body.action === 'approve') {
      const result = await approveInternationalOrder(
        { orderId, notes: typeof body.notes === 'string' ? body.notes : null },
        { id: actor.id, name: actor.name || null, username: actor.username || null },
      );
      log.info('International orders: ship as is', { orderId, by: actor.name, ok: result.ok });
      return NextResponse.json({ success: result.ok, error: result.error, message: result.message }, { status: result.ok ? 200 : 400 });
    }
    if (body.action === 'revoke_approval') {
      const result = await revokeInternationalApproval(orderId);
      log.info('International orders: ship-as-is revoked', { orderId, by: actor.name });
      return NextResponse.json({ success: result.ok, error: result.error }, { status: result.ok ? 200 : 400 });
    }
    if (body.action === 'release') {
      const result = await releaseInternationalOrder(orderId);
      log.info('International orders: release', { orderId, by: actor.name, ok: result.ok });
      return NextResponse.json({ success: result.ok, error: result.error }, { status: result.ok ? 200 : 400 });
    }
    if (body.action === 'send_message') {
      const result = await sendCompletionMessage(orderId);
      log.info('International orders: completion message', { orderId, by: actor.name, ok: result.ok, error: result.error });
      return NextResponse.json({ success: result.ok, error: result.error }, { status: result.ok ? 200 : 400 });
    }
    return NextResponse.json({ success: false, error: 'إجراء غير معروف' }, { status: 400 });
  } catch (error) {
    log.error('International orders: action failed', { error: error instanceof Error ? error.message : error });
    return NextResponse.json({ success: false, error: 'تعذر تنفيذ الإجراء' }, { status: 500 });
  }
}
