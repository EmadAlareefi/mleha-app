import { Prisma, type ShippingInfoRequest } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { env } from '@/app/lib/env';
import { log } from '@/app/lib/logger';
import { normalizePhoneWithDialCode } from '@/app/lib/phone';
import { sendWhatsAppButtonTemplate, sendWhatsAppTemplate } from '@/app/lib/zoko';
import { PAYMENT_STATUS_ID, balanceOf } from '@/app/lib/order-manage/items';
import { sallaMakeRequest } from '@/app/lib/salla-oauth';
import { updateSallaOrderStatus } from '@/app/lib/salla-order-status';
import { deriveStatusCustomId } from '@/app/lib/salla-orders';
import { detectInternationalOrder } from '@/app/lib/order-destination';
import { fetchLiveOrder, refreshMirrorFromLive } from '@/app/lib/order-prep/salla-live';
import { NEW_ORDER_STATUS_ID } from '@/app/lib/order-prep/sync-rules';
import { createShippingInfoUrl } from './links';
import {
  addressDiffers,
  buildReceiverUpdatePayload,
  extractShippingInfo,
  feeDropped,
  findMissingFields,
  fullNameOf,
  parseSubmission,
  shippingFeeOf,
  type SubmissionError,
} from './rules';
import { getShippingInfoSettings } from './settings';

type AnyRecord = Record<string, any>;

/** A request that still holds its order (the prep queue checks the same flag). */
const OPEN_STATUSES = ['pending', 'applying', 'failed'];
/** The form is in, but staff must finish in Salla (enter the address, or look at a lost shipping fee). */
export const STAFF_STATUSES = ['needs_address', 'fee_dropped'];
/** An "applying" row older than this is treated as abandoned and may be retried. */
const APPLY_LOCK_MS = 5 * 60_000;

const asRecord = (value: unknown): AnyRecord => (value && typeof value === 'object' ? (value as AnyRecord) : {});

export function customerPhoneOf(order: AnyRecord): string {
  const customer = asRecord(order.customer);
  return normalizePhoneWithDialCode(
    customer.mobile ?? customer.phone ?? '',
    customer.mobile_code ?? customer.mobileCode ?? customer.phone_code ?? customer.country_code ?? '',
  );
}

export function orderNumberOf(order: AnyRecord): string {
  return String(order.reference_id ?? order.referenceId ?? order.order_number ?? order.id ?? '').trim();
}

const isPendingPayment = (order: AnyRecord): boolean =>
  order.is_pending_payment === true || asRecord(order.status).slug === 'payment_pending';

/**
 * Called from the order webhooks. Holds an international order whose shipping
 * info is incomplete: moves it to the hold status in Salla and messages the
 * customer a link to complete it. Safe to call repeatedly — one row per order.
 * Never throws; the webhook must not fail because of this.
 */
export async function maybeHoldIncompleteInternationalOrder(input: {
  merchantId: string | null | undefined;
  order: AnyRecord;
}): Promise<{ held: boolean; reason?: string }> {
  try {
    const merchantId = String(input.merchantId ?? '').trim();
    const order = input.order ?? {};
    const orderId = String(order.id ?? order.order_id ?? '').trim();
    if (!merchantId || !orderId) return { held: false, reason: 'missing_ids' };

    const settings = await getShippingInfoSettings();
    if (!settings.enabled) return { held: false, reason: 'disabled' };
    if (!settings.holdStatusId) return { held: false, reason: 'no_hold_status' };

    // Only orders that just reached "طلب جديد" and are paid: earlier is too soon,
    // later means staff already took it.
    if (deriveStatusCustomId(order) !== NEW_ORDER_STATUS_ID) return { held: false, reason: 'not_new_order' };
    if (isPendingPayment(order)) return { held: false, reason: 'pending_payment' };

    const destination = detectInternationalOrder(order);
    if (!destination.isInternational) return { held: false, reason: 'domestic' };

    const info = extractShippingInfo(order);
    const missing = findMissingFields(info);
    if (missing.length === 0) return { held: false, reason: 'complete' };

    const phone = customerPhoneOf(order);
    if (settings.pilotMobiles.length > 0 && !settings.pilotMobiles.includes(phone)) {
      return { held: false, reason: 'not_in_pilot' };
    }

    let row: ShippingInfoRequest;
    try {
      row = await prisma.shippingInfoRequest.create({
        data: {
          merchantId,
          orderId,
          orderNumber: orderNumberOf(order) || null,
          missingFields: missing,
          country: info.countryCode || info.country || destination.country || null,
          customerPhone: phone || null,
          customerName: info.name || null,
          originalStatusId: NEW_ORDER_STATUS_ID,
        },
      });
    } catch (error) {
      // Already handled for this order (webhook retry, or created then updated).
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { held: false, reason: 'already_requested' };
      }
      throw error;
    }

    const statusResult = await updateSallaOrderStatus(merchantId, orderId, {
      statusId: settings.holdStatusId,
      timeoutMs: 10_000,
    });
    if (statusResult.success) {
      // Mirror right away so nothing reads the order as "new" before Salla's webhook lands.
      await prisma.sallaOrder
        .updateMany({ where: { merchantId, orderId }, data: { statusCustomId: settings.holdStatusId } })
        .catch(() => undefined);
    } else {
      // The row still keeps the order out of the prep queue; staff see the error.
      log.warn('Shipping info: could not move order to hold status', { orderId, error: statusResult.error });
    }
    await prisma.shippingInfoRequest.update({
      where: { id: row.id },
      data: {
        holdStatusSet: statusResult.success,
        lastError: statusResult.success ? null : `hold_status_failed: ${statusResult.error ?? 'unknown'}`,
      },
    });

    await sendShippingInfoMessage(row.id);
    log.info('Shipping info: international order held', { orderId, missing });
    return { held: true };
  } catch (error) {
    log.error('Shipping info: hold check failed', {
      orderId: input.order?.id,
      error: error instanceof Error ? error.message : error,
    });
    return { held: false, reason: 'error' };
  }
}

/** Sends (or resends) the WhatsApp message with the form link. */
export async function sendShippingInfoMessage(
  requestId: string,
  options: { reminder?: boolean } = {},
): Promise<{ sent: boolean; error?: string }> {
  const row = await prisma.shippingInfoRequest.findUnique({ where: { id: requestId } });
  if (!row) return { sent: false, error: 'not_found' };

  const fail = async (error: string) => {
    await prisma.shippingInfoRequest.update({ where: { id: row.id }, data: { sendError: error } });
    return { sent: false, error };
  };

  const templateId = env.ZOKO_TPL_SHIPPING_INFO_REQUEST;
  if (!templateId) return fail('template_not_configured');
  if (!row.customerPhone) return fail('no_phone');

  try {
    const url = createShippingInfoUrl({ merchantId: row.merchantId, orderId: row.orderId });
    const firstName = (row.customerName ?? '').split(' ')[0] || 'العميلة';
    // Button template (21_11_26_template_u7jk): {{1}} name in the body, {{2}} the
    // button's URL (the whole signed link, like the tracking/rating buttons).
    await sendWhatsAppButtonTemplate({
      to: row.customerPhone,
      templateId,
      templateArgs: [firstName, url],
    });
    const now = new Date();
    await prisma.shippingInfoRequest.update({
      where: { id: row.id },
      data: options.reminder ? { reminderSentAt: now, sendError: null } : { sentAt: now, sendError: null },
    });
    return { sent: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error('Shipping info: WhatsApp send failed', { orderId: row.orderId, error: message });
    return fail(message.slice(0, 500));
  }
}

export type PublicRequestView = {
  state: 'open' | 'done' | 'closed';
  orderNumber: string;
  countryCode: string;
  country: string;
  city: string;
  missingFields: string[];
  rawOrder: unknown;
};

/** What the customer page needs; null when there is no request for this order. */
export async function loadRequestForCustomer(merchantId: string, orderId: string): Promise<PublicRequestView | null> {
  const row = await prisma.shippingInfoRequest.findUnique({ where: { merchantId_orderId: { merchantId, orderId } } });
  if (!row) return null;
  const stored = await prisma.sallaOrder.findUnique({
    where: { merchantId_orderId: { merchantId, orderId } },
    select: { rawOrder: true },
  });
  const info = extractShippingInfo(stored?.rawOrder);
  const state =
    row.status === 'applied' || row.submittedAt ? 'done' : OPEN_STATUSES.includes(row.status) ? 'open' : 'closed';
  return {
    state,
    orderNumber: row.orderNumber || orderId,
    countryCode: info.countryCode,
    country: info.country,
    city: info.city,
    missingFields: row.missingFields,
    rawOrder: stored?.rawOrder ?? null,
  };
}

export type SubmitResult =
  | { ok: true; applied: boolean }
  | { ok: false; code: 'not_found' | 'closed' | 'invalid' | 'busy'; errors?: SubmissionError[] };

/**
 * Salla's GET /orders/{id} no longer carries `shipping` (seen 2026-12-01), so the
 * ship-to ids, coordinates and receiver phone the PUT needs are read from the
 * order's shipments and attached as `shipments`, which the rules already read.
 */
async function withShipmentShipTo(merchantId: string, orderId: string, detail: AnyRecord): Promise<AnyRecord> {
  const order = asRecord(detail);
  const shipping = asRecord(order.shipping);
  if (asRecord(shipping.address).country_code || (Array.isArray(order.shipments) && order.shipments.length > 0)) {
    return order;
  }
  const body = await sallaMakeRequest<AnyRecord>(merchantId, `/orders/${encodeURIComponent(orderId)}/shipments`, {
    method: 'GET',
    throwOnError: true,
  });
  const shipments: AnyRecord[] = Array.isArray(body?.data) ? body.data : [];
  const outbound = shipments.filter((s) => String(s?.type || '').toLowerCase() !== 'return' && s?.ship_to);
  return { ...order, shipments: outbound };
}

/** The customer submitted the form. */
export async function submitShippingInfo(
  merchantId: string,
  orderId: string,
  input: Record<string, unknown>,
): Promise<SubmitResult> {
  const row = await prisma.shippingInfoRequest.findUnique({ where: { merchantId_orderId: { merchantId, orderId } } });
  if (!row) return { ok: false, code: 'not_found' };
  if (row.submittedAt || row.status === 'applied') return { ok: true, applied: row.status === 'applied' };
  if (!OPEN_STATUSES.includes(row.status)) return { ok: false, code: 'closed' };

  const parsed = parseSubmission(input);
  if (!parsed.ok) return { ok: false, code: 'invalid', errors: parsed.errors };

  const saved = await prisma.shippingInfoRequest.updateMany({
    where: { id: row.id, submittedAt: null },
    data: { submittedAt: new Date(), submittedData: parsed.value as unknown as Prisma.InputJsonValue },
  });
  if (saved.count === 0) return { ok: true, applied: false };

  const result = await applyShippingInfo(row.id);
  return { ok: true, applied: result.ok };
}

/** Shipping fee before our first write and at the last check, kept next to the answers in submittedData. */
type FeeCheck = { before: number | null; after: number | null; currency: string };

export function feeCheckOf(submittedData: unknown): FeeCheck | null {
  const fee = asRecord(asRecord(submittedData).shippingFee);
  return 'before' in fee ? (fee as FeeCheck) : null;
}

async function saveFeeCheck(row: ShippingInfoRequest, fee: FeeCheck): Promise<void> {
  await prisma.shippingInfoRequest.update({
    where: { id: row.id },
    data: { submittedData: { ...asRecord(row.submittedData), shippingFee: fee } as Prisma.InputJsonValue },
  });
}

/** Leaves the order where it is and puts it on the staff list. */
async function parkForStaff(row: ShippingInfoRequest, status: string, detail: AnyRecord): Promise<void> {
  await refreshMirrorFromLive(row.merchantId, detail);
  await prisma.shippingInfoRequest.update({ where: { id: row.id }, data: { status, lastError: null } });
}

/** Back to the status it came from, unless staff already moved it elsewhere; then closes the request. */
async function restoreAndClose(
  row: ShippingInfoRequest,
  detail: AnyRecord,
  resolvedByName?: string,
): Promise<{ ok: boolean; error?: string }> {
  const settings = await getShippingInfoSettings({ fresh: true });
  if (row.holdStatusSet && deriveStatusCustomId(detail) === settings.holdStatusId) {
    const restored = await updateSallaOrderStatus(row.merchantId, row.orderId, {
      statusId: row.originalStatusId || NEW_ORDER_STATUS_ID,
      timeoutMs: 10_000,
    });
    if (!restored.success) return { ok: false, error: `status_restore: ${restored.error ?? 'unknown'}` };
    const reread = await fetchLiveOrder(row.merchantId, row.orderId, { timeoutMs: 10_000 });
    if (reread.kind === 'ok') detail = reread.detail;
  }
  await refreshMirrorFromLive(row.merchantId, detail);
  await prisma.shippingInfoRequest.update({
    where: { id: row.id },
    data: { status: 'applied', holdActive: false, lastError: null, ...(resolvedByName ? { resolvedByName } : {}) },
  });
  return { ok: true };
}

/**
 * Writes the receiver name to Salla and puts the order back to its original
 * status. An address that differs from the order's is left for staff, because
 * writing it through the API wipes the shipping fee. Retry-safe: the name is
 * not written twice (appliedAt).
 */
export async function applyShippingInfo(requestId: string): Promise<{ ok: boolean; error?: string }> {
  const lockCutoff = new Date(Date.now() - APPLY_LOCK_MS);
  const locked = await prisma.shippingInfoRequest.updateMany({
    where: {
      id: requestId,
      submittedAt: { not: null },
      OR: [{ status: { in: ['pending', 'failed'] } }, { status: 'applying', updatedAt: { lt: lockCutoff } }],
    },
    data: { status: 'applying', attempts: { increment: 1 } },
  });
  if (locked.count === 0) return { ok: false, error: 'busy_or_not_ready' };
  const row = await prisma.shippingInfoRequest.findUniqueOrThrow({ where: { id: requestId } });

  const fail = async (error: string) => {
    log.error('Shipping info: apply failed', { orderId: row.orderId, error });
    await prisma.shippingInfoRequest.update({
      where: { id: row.id },
      data: { status: 'failed', lastError: error.slice(0, 1000) },
    });
    return { ok: false, error };
  };

  try {
    const parsed = parseSubmission(asRecord(row.submittedData));
    if (!parsed.ok) return fail(`invalid_submission: ${parsed.errors.join(',')}`);

    const live = await fetchLiveOrder(row.merchantId, row.orderId, { timeoutMs: 10_000 });
    if (live.kind !== 'ok') return fail(`salla_read_${live.kind}${live.kind === 'error' ? `: ${live.message}` : ''}`);
    const slug = asRecord(live.detail.status).slug;
    if (slug === 'canceled' || slug === 'completed' || slug === 'delivered' || slug === 'shipped') {
      return fail(`order_status_${slug}`);
    }

    let detail = live.detail;
    let withShipTo: AnyRecord;
    try {
      withShipTo = await withShipmentShipTo(row.merchantId, row.orderId, detail);
    } catch (error) {
      return fail(`salla_shipments_read: ${error instanceof Error ? error.message : String(error)}`);
    }
    // Decided on the order as the customer saw it, before anything is written.
    const needsAddress = addressDiffers(withShipTo, parsed.value);

    // The fee before our first write; a retry keeps the original one.
    const fee: FeeCheck = feeCheckOf(row.submittedData) ?? {
      before: shippingFeeOf(detail),
      after: null,
      currency: String(asRecord(asRecord(detail.amounts).shipping_cost).currency || 'SAR'),
    };
    await saveFeeCheck(row, fee);

    // 1) The receiver name.
    if (!row.appliedAt) {
      try {
        await sallaMakeRequest(row.merchantId, `/orders/${encodeURIComponent(row.orderId)}`, {
          method: 'PUT',
          body: JSON.stringify(buildReceiverUpdatePayload(withShipTo, parsed.value)),
          throwOnError: true,
        });
      } catch (error) {
        return fail(`salla_update: ${error instanceof Error ? error.message : String(error)}`);
      }
      await prisma.shippingInfoRequest.update({ where: { id: row.id }, data: { appliedAt: new Date() } });
      // Without this read the fee cannot be checked, so the order must not go on.
      const reread = await fetchLiveOrder(row.merchantId, row.orderId, { timeoutMs: 10_000 });
      if (reread.kind !== 'ok') return fail(`salla_reread_${reread.kind}`);
      detail = reread.detail;
      const after = extractShippingInfo(await withShipmentShipTo(row.merchantId, row.orderId, detail).catch(() => detail));
      if (after.name !== fullNameOf(parsed.value)) {
        // Salla answered OK but did not keep the name: worth a staff look.
        log.warn('Shipping info: Salla name differs after update', { orderId: row.orderId });
      }
    }

    // 2) Staff finish the cases that would cost the shipping fee.
    fee.after = shippingFeeOf(detail);
    await saveFeeCheck(row, fee);
    if (feeDropped(fee.before, fee.after)) {
      log.warn('Shipping info: shipping fee went down after the update', { orderId: row.orderId, before: fee.before, after: fee.after });
      await parkForStaff(row, 'fee_dropped', detail);
      return { ok: true };
    }
    if (needsAddress) {
      log.info('Shipping info: address waits for staff', { orderId: row.orderId });
      await parkForStaff(row, 'needs_address', detail);
      return { ok: true };
    }

    // 3) If the order now costs more than was paid, park it in "بإنتظار الدفع"
    // and send the payment link; the worker puts it back once Salla shows it paid.
    const balance = balanceOf(detail);
    if (balance.due > 0) return requestShippingFeePayment(row, balance.due, String(asRecord(asRecord(detail.amounts).total).currency || 'SAR'));

    // 4) Back to the preparation queue.
    const closed = await restoreAndClose(row, detail);
    if (!closed.ok) return fail(closed.error ?? 'status_restore');
    log.info('Shipping info: applied and released', { orderId: row.orderId });
    return { ok: true };
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Staff: the address was entered (or the fee corrected) in Salla. Checks the
 * live order before letting it go on, so a lost fee is caught here too.
 */
export async function confirmStaffUpdate(requestId: string, actorName: string): Promise<{ ok: boolean; error?: string }> {
  const row = await prisma.shippingInfoRequest.findUnique({ where: { id: requestId } });
  if (!row || !STAFF_STATUSES.includes(row.status)) return { ok: false, error: 'الطلب ليس بانتظار تحديث الفريق' };

  const live = await fetchLiveOrder(row.merchantId, row.orderId, { timeoutMs: 10_000 });
  if (live.kind !== 'ok') return { ok: false, error: 'تعذر قراءة الطلب من سلة، حاولي مرة أخرى' };
  let order: AnyRecord;
  try {
    order = await withShipmentShipTo(row.merchantId, row.orderId, live.detail);
  } catch {
    return { ok: false, error: 'تعذر قراءة عنوان الطلب من سلة، حاولي مرة أخرى' };
  }

  const fee = feeCheckOf(row.submittedData);
  const after = shippingFeeOf(live.detail);
  if (fee) await saveFeeCheck(row, { ...fee, after });
  if (fee && feeDropped(fee.before, after)) {
    // The address may still be missing too; the next confirm checks it.
    await prisma.shippingInfoRequest.update({ where: { id: row.id }, data: { status: 'fee_dropped' } });
    return { ok: false, error: `رسوم الشحن في سلة ${after} ${fee.currency} وكانت ${fee.before} ${fee.currency}` };
  }
  if (findMissingFields(extractShippingInfo(order)).some((field) => field !== 'name')) {
    await prisma.shippingInfoRequest.update({ where: { id: row.id }, data: { status: 'needs_address' } });
    return { ok: false, error: 'الحي أو الشارع ما زال ناقصًا في سلة' };
  }

  const balance = balanceOf(live.detail);
  if (balance.due > 0) return requestShippingFeePayment(row, balance.due, String(asRecord(asRecord(live.detail.amounts).total).currency || 'SAR'));
  return restoreAndClose(row, live.detail, actorName);
}

/**
 * The update raised the order total: move it to "بإنتظار الدفع" (that
 * is when Salla issues a checkout link for the remaining amount, as verified
 * for order self-service) and send the customer the link. The hold stays on.
 */
async function requestShippingFeePayment(
  row: ShippingInfoRequest,
  amount: number,
  currency: string,
): Promise<{ ok: boolean; error?: string }> {
  const park = async (lastError: string | null, sendError: string | null = null) => {
    await prisma.shippingInfoRequest.update({
      where: { id: row.id },
      data: { status: 'awaiting_payment', holdActive: true, lastError, sendError },
    });
  };

  const moved = await updateSallaOrderStatus(row.merchantId, row.orderId, { statusId: String(PAYMENT_STATUS_ID), timeoutMs: 10_000 });
  if (!moved.success) {
    // Still owed, but no link: staff follow up from the list.
    await park(`payment_status_failed: ${moved.error ?? 'unknown'} (due ${amount.toFixed(2)} ${currency})`);
    return { ok: false, error: 'payment_status_failed' };
  }
  const live = await fetchLiveOrder(row.merchantId, row.orderId, { timeoutMs: 10_000 });
  if (live.kind === 'ok') await refreshMirrorFromLive(row.merchantId, live.detail).catch(() => undefined);
  const remaining = asRecord(asRecord(live.kind === 'ok' ? live.detail.payment_actions : null).remaining_action);
  const url = live.kind === 'ok' ? String(remaining.checkout_url || asRecord(live.detail.urls).checkout || '') : '';
  if (!url) {
    await park(`no_checkout_url (due ${amount.toFixed(2)} ${currency})`);
    return { ok: false, error: 'no_checkout_url' };
  }

  const templateId = process.env.ZOKO_TPL_SHIPPING_FEE_PAYMENT;
  if (!templateId || !row.customerPhone) {
    await park(`payment link not sent (due ${amount.toFixed(2)} ${currency})`, templateId ? 'no_phone' : 'payment_template_not_configured');
    return { ok: true };
  }
  try {
    // Args: 1 first name, 2 order number, 3 amount due, 4 payment link.
    await sendWhatsAppTemplate({
      to: row.customerPhone,
      templateId,
      args: [
        (row.customerName ?? '').split(' ')[0] || 'العميلة',
        row.orderNumber ?? row.orderId,
        `${amount.toFixed(2)} ${currency === 'SAR' ? 'ر.س' : currency}`,
        url,
      ],
    });
    await park(null);
  } catch (error) {
    await park(`payment link not sent (due ${amount.toFixed(2)} ${currency})`, error instanceof Error ? error.message : String(error));
  }
  log.info('Shipping info: shipping fee difference requested', { orderId: row.orderId, amount });
  return { ok: true };
}

/** Staff: let the order go on without the customer's answers. */
export async function releaseShippingInfoHold(requestId: string, actorName: string): Promise<{ ok: boolean; error?: string }> {
  const row = await prisma.shippingInfoRequest.findUnique({ where: { id: requestId } });
  if (!row) return { ok: false, error: 'not_found' };
  if (!row.holdActive) {
    // Sent by staff without a hold: nothing to restore in Salla, just close it.
    if (STAFF_STATUSES.includes(row.status)) {
      await prisma.shippingInfoRequest.update({ where: { id: row.id }, data: { status: 'released', resolvedByName: actorName } });
    }
    return { ok: true };
  }

  const settings = await getShippingInfoSettings({ fresh: true });
  const live = await fetchLiveOrder(row.merchantId, row.orderId, { timeoutMs: 10_000 });
  const liveStatus = live.kind === 'ok' ? deriveStatusCustomId(live.detail) : null;
  const parkedForPayment = row.status === 'awaiting_payment' && liveStatus === String(PAYMENT_STATUS_ID);
  if (live.kind === 'ok' && ((row.holdStatusSet && liveStatus === settings.holdStatusId) || parkedForPayment)) {
    const restored = await updateSallaOrderStatus(row.merchantId, row.orderId, {
      statusId: row.originalStatusId || NEW_ORDER_STATUS_ID,
      timeoutMs: 10_000,
    });
    if (!restored.success) return { ok: false, error: restored.error ?? 'status_restore_failed' };
    const reread = await fetchLiveOrder(row.merchantId, row.orderId, { timeoutMs: 10_000 });
    if (reread.kind === 'ok') await refreshMirrorFromLive(row.merchantId, reread.detail);
  }
  await prisma.shippingInfoRequest.update({
    where: { id: row.id },
    data: { status: 'released', holdActive: false, resolvedByName: actorName },
  });
  return { ok: true };
}

const REMINDER_AFTER_MS = 24 * 60 * 60_000;

/** Once Salla shows the difference paid, put the order back where it came from. */
async function settleShippingFeePayment(row: ShippingInfoRequest): Promise<'paid' | 'cancelled' | 'waiting'> {
  const live = await fetchLiveOrder(row.merchantId, row.orderId, { timeoutMs: 10_000 });
  if (live.kind !== 'ok') return 'waiting';
  if (asRecord(live.detail.status).slug === 'canceled') {
    await prisma.shippingInfoRequest.update({
      where: { id: row.id },
      data: { status: 'cancelled', holdActive: false, resolvedByName: 'Salla (order cancelled while awaiting payment)' },
    });
    return 'cancelled';
  }
  if (balanceOf(live.detail).due > 0) return 'waiting';

  let detail = live.detail;
  if (deriveStatusCustomId(detail) === String(PAYMENT_STATUS_ID)) {
    const restored = await updateSallaOrderStatus(row.merchantId, row.orderId, {
      statusId: row.originalStatusId || NEW_ORDER_STATUS_ID,
      timeoutMs: 10_000,
    });
    if (!restored.success) {
      await prisma.shippingInfoRequest.update({ where: { id: row.id }, data: { lastError: `status_restore: ${restored.error ?? 'unknown'}` } });
      return 'waiting';
    }
    const reread = await fetchLiveOrder(row.merchantId, row.orderId, { timeoutMs: 10_000 });
    if (reread.kind === 'ok') detail = reread.detail;
  }
  await refreshMirrorFromLive(row.merchantId, detail);
  await prisma.shippingInfoRequest.update({
    where: { id: row.id },
    data: { status: 'applied', holdActive: false, lastError: null, sendError: null },
  });
  log.info('Shipping info: fee difference paid, order released', { orderId: row.orderId });
  return 'paid';
}

/**
 * Cron: one reminder after 24h, and close requests whose order left the hold
 * status in Salla some other way (staff moved it, or it was cancelled).
 */
export async function runShippingInfoWorker(): Promise<Record<string, number>> {
  const summary: Record<string, number> = { reminded: 0, released: 0, cancelled: 0, retried: 0, paid: 0 };
  const settings = await getShippingInfoSettings({ fresh: true });

  const due = await prisma.shippingInfoRequest.findMany({
    where: {
      status: 'pending',
      submittedAt: null,
      reminderSentAt: null,
      sentAt: { lt: new Date(Date.now() - REMINDER_AFTER_MS) },
    },
    select: { id: true },
    take: 25,
  });
  for (const { id } of due) {
    if ((await sendShippingInfoMessage(id, { reminder: true })).sent) summary.reminded += 1;
  }

  // Orders that moved out of the hold status without the form.
  if (settings.holdStatusId) {
    const open = await prisma.shippingInfoRequest.findMany({
      where: {
        holdActive: true,
        holdStatusSet: true,
        OR: [{ status: 'pending', submittedAt: null }, { status: { in: STAFF_STATUSES } }],
      },
      select: { id: true, merchantId: true, orderId: true },
      take: 200,
    });
    if (open.length > 0) {
      const mirrors = await prisma.sallaOrder.findMany({
        where: { OR: open.map((r) => ({ merchantId: r.merchantId, orderId: r.orderId })) },
        select: { merchantId: true, orderId: true, statusCustomId: true, statusSlug: true },
      });
      const byKey = new Map(mirrors.map((m) => [`${m.merchantId}:${m.orderId}`, m]));
      for (const row of open) {
        const mirror = byKey.get(`${row.merchantId}:${row.orderId}`);
        if (!mirror?.statusCustomId || mirror.statusCustomId === settings.holdStatusId) continue;
        const cancelled = mirror.statusSlug === 'canceled';
        await prisma.shippingInfoRequest.update({
          where: { id: row.id },
          data: {
            status: cancelled ? 'cancelled' : 'released',
            holdActive: false,
            resolvedByName: 'Salla (status changed outside the form)',
          },
        });
        summary[cancelled ? 'cancelled' : 'released'] += 1;
      }
    }
  }

  // Submissions whose first apply attempt failed on something transient.
  const retry = await prisma.shippingInfoRequest.findMany({
    where: { status: 'failed', submittedAt: { not: null }, attempts: { lt: 3 }, updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } },
    select: { id: true },
    take: 10,
  });
  for (const { id } of retry) {
    if ((await applyShippingInfo(id)).ok) summary.retried += 1;
  }

  // Orders waiting for the shipping fee difference.
  const awaiting = await prisma.shippingInfoRequest.findMany({ where: { status: 'awaiting_payment' }, take: 50 });
  for (const row of awaiting) {
    const outcome = await settleShippingFeePayment(row).catch(() => 'error');
    if (outcome === 'paid') summary.paid += 1;
    if (outcome === 'cancelled') summary.cancelled += 1;
  }
  return summary;
}
