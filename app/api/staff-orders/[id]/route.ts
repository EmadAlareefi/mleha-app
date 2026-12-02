import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import {
  approveStaffOrder,
  cancelStaffOrder,
  rejectStaffOrder,
  serializeOrder,
  staffOrderInclude,
  syncStaffOrderStock,
} from '@/app/lib/staff-orders';
import { errorResponse, forbidden, getStaffSession, unauthorized } from '../_shared';

export const runtime = 'nodejs';

// cancel: the order's owner while pending. approve/reject/retry-stock: managers.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getStaffSession();
  if (!auth) return unauthorized();
  const { id } = await params;

  try {
    const body = await request.json().catch(() => ({}));
    const action = body?.action;

    if (action === 'cancel') {
      if (!auth.userId) return forbidden();
      await cancelStaffOrder(id, auth.userId);
    } else if (action === 'approve' || action === 'reject' || action === 'retry-stock') {
      if (!auth.canManage) return forbidden();
      if (action === 'approve') {
        await approveStaffOrder(id, body?.costs, auth.actor);
      } else if (action === 'reject') {
        await rejectStaffOrder(id, typeof body?.reason === 'string' ? body.reason.slice(0, 1000) : null, auth.actor);
      } else {
        await syncStaffOrderStock(id);
      }
    } else {
      return NextResponse.json({ error: 'إجراء غير معروف' }, { status: 400 });
    }

    const order = await prisma.staffOrder.findUnique({ where: { id }, include: staffOrderInclude });
    return NextResponse.json({ order: order ? serializeOrder(order) : null });
  } catch (error) {
    return errorResponse(error, `order action`);
  }
}
