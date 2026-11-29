import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { syncLocalReturnPickupTask } from '@/app/lib/returns/local-return-pickup';
import { cancelAjexShipment } from '@/app/lib/ajex-api';
import { isAjexReturnRequest } from '@/lib/returns/return-provider';
import { voidReturnLabelForRequest } from '@/app/lib/returns/return-label-void';

/**
 * Cancel a return / exchange request because the customer changed their mind.
 * Shared by the customer flow (POST /api/returns/cancel) and staff
 * (POST /api/returns/cancel-request). The row is kept with status "cancelled"
 * — never deleted — so its history and the pieces' audit trail stay.
 *
 * The customer can cancel before the parcel moves; staff can also cancel one
 * that is in transit, but never once it reached the warehouse or was inspected.
 */

export type CancelActor = { kind: 'customer' } | { kind: 'staff'; name: string };

export type CancelResult =
  | { ok: true; request: { id: string; status: string; updatedAt: Date } }
  | { ok: false; status: number; code: string; message: string };

const CUSTOMER_CANCELLABLE = ['pending_review', 'approved'];
const STAFF_CANCELLABLE = ['pending_review', 'approved', 'shipped'];

export function cancellableStatuses(actor: CancelActor): string[] {
  return actor.kind === 'staff' ? STAFF_CANCELLABLE : CUSTOMER_CANCELLABLE;
}

export async function cancelReturnRequest(input: { id: string; actor: CancelActor; reason?: string }): Promise<CancelResult> {
  const { id, actor } = input;
  const staff = actor.kind === 'staff';
  const request = await prisma.returnRequest.findUnique({ where: { id }, include: { items: { select: { conditionStatus: true } } } });
  if (!request) return { ok: false, status: 404, code: 'NOT_FOUND', message: 'لم يتم العثور على الطلب' };

  if (request.status === 'cancelled') {
    return { ok: false, status: 400, code: 'ALREADY_CANCELLED', message: 'هذا الطلب ملغى بالفعل' };
  }
  // A replacement order may already be paid or held for this request;
  // cancelling here would orphan it.
  if (request.exchangeMode === 'order' && request.exchangeOrderId) {
    return {
      ok: false,
      status: 400,
      code: 'HAS_EXCHANGE_ORDER',
      message: staff
        ? 'يوجد طلب بديل مرتبط بهذا الطلب. ألغي الطلب البديل أولاً.'
        : 'تم إنشاء طلب استبدال لهذا الطلب، يرجى التواصل مع خدمة العملاء لإلغائه',
    };
  }
  if (request.couponCode || request.refundStatus === 'refunded' || request.processingStatus === 'processing') {
    return {
      ok: false,
      status: 400,
      code: 'ALREADY_PROCESSED',
      message: staff ? 'تمت معالجة الطلب أو هو قيد المعالجة (كوبون أو استرجاع مالي)، لا يمكن إلغاؤه.' : 'لا يمكن إلغاء هذا الطلب في حالته الحالية',
    };
  }
  if (request.receivedAt || request.items.some((item) => Boolean(item.conditionStatus))) {
    return {
      ok: false,
      status: 400,
      code: 'ALREADY_RECEIVED',
      message: staff ? 'وصلت القطع للمستودع أو بدأ فحصها، لا يمكن إلغاء الطلب.' : 'لا يمكن إلغاء هذا الطلب في حالته الحالية',
    };
  }
  const allowed = cancellableStatuses(actor);
  if (!allowed.includes(request.status)) {
    return {
      ok: false,
      status: 400,
      code: 'NOT_CANCELLABLE',
      message: staff ? 'لا يمكن إلغاء الطلب في حالته الحالية.' : 'لا يمكن إلغاء هذا الطلب في حالته الحالية',
    };
  }

  const now = new Date();
  const reason = (input.reason || '').trim().slice(0, 500) || 'العميل غيّر رأيه';
  const auditEntry = {
    at: now.toISOString(),
    step: 'cancel',
    result: 'info',
    by: staff ? actor.name : 'العميل',
    details: { reason, fromStatus: request.status, trackingNumber: request.smsaTrackingNumber || undefined },
  };

  // Compare-and-set on status + processing status so it never races a
  // carrier update, a staff action or a running process.
  const claimed = await prisma.$transaction(async (tx) => {
    const updated = await tx.returnRequest.updateMany({
      where: { id, status: request.status, processingStatus: request.processingStatus, receivedAt: null, couponCode: null },
      data: {
        status: 'cancelled',
        ...(staff ? { reviewedBy: actor.name, reviewedAt: now } : {}),
      },
    });
    if (updated.count === 0) return false;
    const current = await tx.returnRequest.findUnique({ where: { id }, select: { processingAudit: true } });
    const audit = Array.isArray(current?.processingAudit) ? (current!.processingAudit as unknown[]) : [];
    await tx.returnRequest.update({ where: { id }, data: { processingAudit: [...audit, auditEntry] as any } });
    return true;
  });
  if (!claimed) {
    return { ok: false, status: 409, code: 'CONFLICT', message: 'تغيرت حالة الطلب للتو، حدّثي الصفحة وحاولي مرة أخرى' };
  }

  await syncLocalReturnPickupTask(id).catch((error) => log.error('Pickup task sync after cancel failed', { id, error }));

  // Release the courier too. Best effort: the request is already cancelled
  // either way. AJEX pickups were booked by us; every other waybill was issued
  // by Salla on our SMSA account. A waybill Salla issues after this point is
  // voided by the shipment webhook (voidLateLabelOfCancelledRequest).
  if (!isAjexReturnRequest(request.smsaResponse) && request.smsaTrackingNumber) {
    await voidReturnLabelForRequest(id, request.smsaTrackingNumber, staff ? 'staff-cancel' : 'customer-cancel');
  }
  if (isAjexReturnRequest(request.smsaResponse) && request.smsaTrackingNumber) {
    const cancelled = await cancelAjexShipment(request.smsaTrackingNumber).catch((error) => ({ success: false, error }));
    if (!cancelled.success) {
      log.warn('Failed to cancel AJEX return shipment', {
        returnRequestId: id,
        trackingNumber: request.smsaTrackingNumber,
        error: cancelled.error,
      });
    }
  }

  log.info('Return request cancelled', { returnRequestId: id, previousStatus: request.status, by: auditEntry.by });
  const updated = await prisma.returnRequest.findUniqueOrThrow({ where: { id }, select: { id: true, status: true, updatedAt: true } });
  return { ok: true, request: updated };
}
