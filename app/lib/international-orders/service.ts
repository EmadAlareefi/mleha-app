import { prisma } from '@/lib/prisma';
import { detectInternationalOrder } from '@/app/lib/order-destination';
import { extractShippingInfo, findMissingFields, type MissingField } from '@/app/lib/shipping-info/rules';
import { customerPhoneOf, orderNumberOf, releaseShippingInfoHold, sendShippingInfoMessage } from '@/app/lib/shipping-info/service';
import { log } from '@/app/lib/logger';
import { STATE_LABELS, type ShippingState } from '@/app/lib/shipping/rules';
import { requeueInternationalTask } from '@/app/lib/shipping/worker';

/**
 * The international-orders review page: an optional extra look at the
 * customer's shipping details before the warehouse ships the order.
 *
 * Complete orders need nothing from this page: the warehouse packs them and
 * the shipment worker makes the waybill. An order with a 2-part name or a
 * missing district/street waits at shipping until staff decide here:
 * "ship as is" (an InternationalShipApproval row) or "don't ship" (an
 * OrderDoNotShipFlag, which the prep queue, the shipping station, the
 * shipment worker and create-shipment already respect).
 */

type AnyRecord = Record<string, any>;

const MERCHANT_ID = process.env.NEXT_PUBLIC_MERCHANT_ID || '1696031053';

/** Notes of holds placed from this page start with this, so only those can be released here. */
export const INTERNATIONAL_HOLD_PREFIX = 'مراجعة الطلبات الدولية';

/** Orders already out of the warehouse's hands. */
const CLOSED_SLUGS = ['canceled', 'completed', 'delivered', 'delivering', 'shipped', 'restoring', 'refunded'];
const LOOKBACK_DAYS = 14;

const asRecord = (value: unknown): AnyRecord => (value && typeof value === 'object' && !Array.isArray(value) ? (value as AnyRecord) : {});
const text = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return text((value as AnyRecord).name ?? (value as AnyRecord).value ?? '');
  return String(value).trim();
};

export type Stage = 'new' | 'preparing' | 'prepared' | 'label_ready' | 'other';

export type InternationalOrderRow = {
  orderId: string;
  orderNumber: string;
  placedAt: string | null;
  statusName: string;
  stage: Stage;
  packerName: string | null;
  country: string;
  countryCode: string;
  city: string;
  district: string;
  street: string;
  buildingNumber: string;
  postalCode: string;
  shortAddress: string;
  addressLine: string;
  receiverName: string;
  receiverPhone: string;
  receiverEmail: string;
  customerName: string;
  customerPhone: string;
  courier: string;
  trackingNumber: string | null;
  paymentMethod: string;
  total: string;
  missing: MissingField[];
  /** Staff let it ship with the data as it is. */
  approval: { by: string | null; at: string; notes: string | null; missing: string[] } | null;
  /** Where the shipping station is with it. */
  shipping: { state: string; label: string; reason: string | null } | null;
  hold: { notes: string; by: string | null; at: string; ownHold: boolean } | null;
  shippingInfo: {
    status: string;
    holdActive: boolean;
    sentAt: string | null;
    reminderSentAt: string | null;
    sendError: string | null;
    submittedAt: string | null;
  } | null;
};

function shippingDetails(raw: unknown) {
  const order = asRecord(raw);
  const shipping = asRecord(order.shipping);
  const address = asRecord(shipping.address);
  const receiver = asRecord(shipping.receiver);
  const topReceiver = asRecord(order.receiver);
  const customer = asRecord(order.customer);
  const info = extractShippingInfo(raw);
  const phoneOf = (code: unknown, number: unknown) => {
    const n = text(number);
    if (!n) return '';
    const c = text(code);
    return c && !n.startsWith('+') && !n.startsWith(c.replace('+', '')) ? `${c}${n}` : n.startsWith('+') ? n : `+${n}`;
  };
  const total = asRecord(asRecord(order.amounts).total);
  return {
    info,
    shortAddress: text(address.short_address),
    addressLine: text(address.shipping_address ?? address.address_line),
    receiverName: text(receiver.name ?? topReceiver.name) || info.name,
    receiverPhone: phoneOf('', receiver.phone ?? topReceiver.phone),
    receiverEmail: text(receiver.email ?? topReceiver.email),
    customerName: text(customer.full_name) || [text(customer.first_name), text(customer.last_name)].filter(Boolean).join(' '),
    customerPhone: phoneOf(customer.mobile_code, customer.mobile),
    courier: text(shipping.company),
    paymentMethod: text(order.payment_method),
    total: total.amount !== undefined ? `${total.amount} ${text(total.currency) || 'SAR'}` : '',
  };
}

/** Open international orders (not shipped, not cancelled) from the last two weeks, newest first. */
export async function listInternationalOrders(): Promise<InternationalOrderRow[]> {
  const since = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60_000);
  // Cheap first cut in SQL: drop orders whose ship-to country is plainly Saudi.
  // Anything without a country code still goes through the full JS check.
  const candidates = await prisma.$queryRaw<Array<{ orderId: string }>>`
    SELECT "orderId" FROM "SallaOrder"
    WHERE "merchantId" = ${MERCHANT_ID}
      AND "placedAt" >= ${since}
      AND ("statusSlug" IS NULL OR NOT ("statusSlug" = ANY(${CLOSED_SLUGS}::text[])))
      AND UPPER(COALESCE("rawOrder"->'shipping'->'address'->>'country_code', '')) <> 'SA'
  `;
  if (candidates.length === 0) return [];
  const orders = await prisma.sallaOrder.findMany({
    where: { merchantId: MERCHANT_ID, orderId: { in: candidates.map((row) => row.orderId) } },
    select: { orderId: true, orderNumber: true, referenceId: true, placedAt: true, statusName: true, rawOrder: true },
    orderBy: { placedAt: 'desc' },
    take: 2000,
  });
  const international = orders.filter((order) => detectInternationalOrder(order.rawOrder).isInternational);
  if (international.length === 0) return [];

  const ids = international.map((order) => order.orderId);
  const where = { merchantId: MERCHANT_ID, orderId: { in: ids } };
  const [assignments, shipments, flags, requests, approvals, tasks] = await Promise.all([
    prisma.orderPrepAssignment.findMany({ where, select: { orderId: true, status: true, user: { select: { name: true } } } }),
    prisma.sallaShipment.findMany({ where, select: { orderId: true, trackingNumber: true } }),
    prisma.orderDoNotShipFlag.findMany({ where, select: { orderId: true, notes: true, createdByName: true, createdAt: true } }),
    prisma.shippingInfoRequest.findMany({ where, select: { orderId: true, status: true, holdActive: true, sentAt: true, reminderSentAt: true, sendError: true, submittedAt: true } }),
    prisma.internationalShipApproval.findMany({ where, select: { orderId: true, createdByName: true, createdAt: true, notes: true, missingFields: true } }),
    prisma.shippingTask.findMany({ where, select: { orderId: true, state: true, blockReason: true, lastError: true } }),
  ]);
  const byOrder = <T extends { orderId: string }>(rows: T[]) => new Map(rows.map((row) => [row.orderId, row]));
  const assignmentOf = byOrder(assignments);
  const shipmentOf = byOrder(shipments);
  const flagOf = byOrder(flags);
  const requestOf = byOrder(requests);
  const approvalOf = byOrder(approvals);
  const taskOf = byOrder(tasks);

  return international.map((order) => {
    const details = shippingDetails(order.rawOrder);
    const { info } = details;
    const assignment = assignmentOf.get(order.orderId);
    const shipment = shipmentOf.get(order.orderId);
    const flag = flagOf.get(order.orderId);
    const request = requestOf.get(order.orderId);
    const approval = approvalOf.get(order.orderId);
    const task = taskOf.get(order.orderId);
    const stage: Stage = shipment
      ? 'label_ready'
      : assignment?.status === 'completed'
        ? 'prepared'
        : assignment && assignment.status !== 'cancelled'
          ? 'preparing'
          : assignment
            ? 'other'
            : 'new';
    return {
      orderId: order.orderId,
      orderNumber: order.referenceId || order.orderNumber || order.orderId,
      placedAt: order.placedAt?.toISOString() ?? null,
      statusName: order.statusName ?? '',
      stage,
      packerName: assignment?.user?.name ?? null,
      country: info.country || detectInternationalOrder(order.rawOrder).country,
      countryCode: info.countryCode,
      city: info.city,
      district: info.district,
      street: info.street,
      buildingNumber: info.buildingNumber,
      postalCode: info.postalCode,
      shortAddress: details.shortAddress,
      addressLine: details.addressLine,
      receiverName: details.receiverName,
      receiverPhone: details.receiverPhone,
      receiverEmail: details.receiverEmail,
      customerName: details.customerName,
      customerPhone: details.customerPhone,
      courier: details.courier,
      trackingNumber: shipment?.trackingNumber || null,
      paymentMethod: details.paymentMethod,
      total: details.total,
      missing: findMissingFields({ name: details.receiverName, district: info.district, street: info.street }),
      approval: approval
        ? { by: approval.createdByName, at: approval.createdAt.toISOString(), notes: approval.notes, missing: approval.missingFields }
        : null,
      shipping: task
        ? {
            state: task.state,
            label: STATE_LABELS[task.state as ShippingState] ?? task.state,
            reason: task.state === 'blocked' || task.state === 'manual_international' ? task.blockReason : task.state === 'failed' ? task.lastError : null,
          }
        : null,
      hold: flag
        ? {
            notes: flag.notes ?? '',
            by: flag.createdByName,
            at: flag.createdAt.toISOString(),
            ownHold: (flag.notes ?? '').startsWith(INTERNATIONAL_HOLD_PREFIX),
          }
        : null,
      shippingInfo: request
        ? {
            status: request.status,
            holdActive: request.holdActive,
            sentAt: request.sentAt?.toISOString() ?? null,
            reminderSentAt: request.reminderSentAt?.toISOString() ?? null,
            sendError: request.sendError,
            submittedAt: request.submittedAt?.toISOString() ?? null,
          }
        : null,
    };
  });
}

export type Actor = { id: string | null; name: string | null; username: string | null };

/** Stops the order in the warehouse (no prep, no shipment) until it is released. */
export async function holdInternationalOrder(
  input: { orderId: string; orderNumber?: string | null; reason: string },
  actor: Actor,
): Promise<{ ok: boolean; error?: string }> {
  const reason = input.reason.trim().slice(0, 500);
  if (!reason) return { ok: false, error: 'اكتب سبب الإيقاف' };
  const order = await prisma.sallaOrder.findUnique({
    where: { merchantId_orderId: { merchantId: MERCHANT_ID, orderId: input.orderId } },
    select: { orderId: true, orderNumber: true, referenceId: true },
  });
  if (!order) return { ok: false, error: 'الطلب غير موجود' };
  const existing = await prisma.orderDoNotShipFlag.findUnique({
    where: { merchantId_orderId: { merchantId: MERCHANT_ID, orderId: input.orderId } },
  });
  if (existing) return { ok: false, error: 'الطلب موقوف عن الشحن مسبقًا' };
  // "Don't ship" replaces an earlier "ship as is".
  await prisma.internationalShipApproval.deleteMany({ where: { merchantId: MERCHANT_ID, orderId: input.orderId } });
  await prisma.orderDoNotShipFlag.create({
    data: {
      merchantId: MERCHANT_ID,
      orderId: order.orderId,
      orderNumber: order.referenceId || order.orderNumber || null,
      notes: `${INTERNATIONAL_HOLD_PREFIX}: ${reason}`,
      createdById: actor.id,
      createdByName: actor.name,
      createdByUsername: actor.username,
    },
  });
  return { ok: true };
}

/** Lifts a hold placed from this page; the order goes back to the normal warehouse flow. */
export async function releaseInternationalOrder(orderId: string): Promise<{ ok: boolean; error?: string }> {
  const key = { merchantId_orderId: { merchantId: MERCHANT_ID, orderId } };
  const flag = await prisma.orderDoNotShipFlag.findUnique({ where: key });
  if (!flag) return { ok: true };
  if (!(flag.notes ?? '').startsWith(INTERNATIONAL_HOLD_PREFIX)) {
    return { ok: false, error: 'هذا الإيقاف وُضع من صفحة أخرى، يُزال من صفحة البحث عن الطلبات' };
  }
  await prisma.orderDoNotShipFlag.delete({ where: key });
  return { ok: true };
}

/**
 * Sends the customer the WhatsApp link to complete the shipping info (the same
 * form as the automatic hold). When the order has no request yet, one is made
 * WITHOUT a hold: the warehouse keeps going, and whatever the customer submits
 * is written to Salla as long as the order has not shipped.
 */
export async function sendCompletionMessage(orderId: string): Promise<{ ok: boolean; error?: string }> {
  const key = { merchantId_orderId: { merchantId: MERCHANT_ID, orderId } };
  let request = await prisma.shippingInfoRequest.findUnique({ where: key });
  if (request && (request.submittedAt || request.status === 'applied')) {
    return { ok: false, error: 'العميلة أرسلت بياناتها مسبقًا' };
  }
  if (request && !['pending', 'failed'].includes(request.status)) {
    return { ok: false, error: 'طلب استكمال البيانات مغلق لهذا الطلب' };
  }
  if (!request) {
    const order = await prisma.sallaOrder.findUnique({ where: key, select: { rawOrder: true, statusCustomId: true } });
    if (!order) return { ok: false, error: 'الطلب غير موجود' };
    const raw = (order.rawOrder ?? {}) as AnyRecord;
    const info = extractShippingInfo(raw);
    const phone = customerPhoneOf(raw);
    if (!phone) return { ok: false, error: 'لا يوجد رقم جوال للعميلة' };
    try {
      request = await prisma.shippingInfoRequest.create({
        data: {
          merchantId: MERCHANT_ID,
          orderId,
          orderNumber: orderNumberOf(raw) || null,
          missingFields: findMissingFields(info),
          country: info.countryCode || info.country || null,
          customerPhone: phone,
          customerName: info.name || null,
          originalStatusId: order.statusCustomId,
          holdActive: false,
          holdStatusSet: false,
        },
      });
    } catch {
      request = await prisma.shippingInfoRequest.findUnique({ where: key });
      if (!request) return { ok: false, error: 'تعذر إنشاء الطلب' };
    }
  }
  const result = await sendShippingInfoMessage(request.id);
  return result.sent ? { ok: true } : { ok: false, error: result.error ?? 'تعذر الإرسال' };
}

/**
 * Staff decision: ship the order with the data it has (2-part name, missing
 * district or street). Lifts this page's own hold and the automatic
 * shipping-info hold, then sends the order's waiting shipment to Salla.
 */
export async function approveInternationalOrder(
  input: { orderId: string; notes?: string | null },
  actor: Actor,
): Promise<{ ok: boolean; error?: string; message?: string }> {
  const key = { merchantId_orderId: { merchantId: MERCHANT_ID, orderId: input.orderId } };
  const order = await prisma.sallaOrder.findUnique({
    where: key,
    select: { orderId: true, orderNumber: true, referenceId: true, rawOrder: true },
  });
  if (!order) return { ok: false, error: 'الطلب غير موجود' };

  const flag = await prisma.orderDoNotShipFlag.findUnique({ where: key });
  if (flag && !(flag.notes ?? '').startsWith(INTERNATIONAL_HOLD_PREFIX)) {
    return { ok: false, error: 'الطلب موقوف من صفحة أخرى، يُزال الإيقاف من صفحة البحث عن الطلبات أولًا' };
  }

  const details = shippingDetails(order.rawOrder);
  const missing = findMissingFields({ name: details.receiverName, district: details.info.district, street: details.info.street });
  const notes = input.notes?.trim().slice(0, 500) || null;
  await prisma.internationalShipApproval.upsert({
    where: key,
    create: {
      merchantId: MERCHANT_ID,
      orderId: order.orderId,
      orderNumber: order.referenceId || order.orderNumber || null,
      missingFields: missing,
      notes,
      createdById: actor.id,
      createdByName: actor.name,
    },
    update: { missingFields: missing, notes, createdById: actor.id, createdByName: actor.name, createdAt: new Date() },
  });
  if (flag) await prisma.orderDoNotShipFlag.delete({ where: key });

  const request = await prisma.shippingInfoRequest.findUnique({ where: key, select: { id: true, holdActive: true } });
  if (request?.holdActive) {
    const released = await releaseShippingInfoHold(request.id, actor.name || actor.username || 'international-orders');
    if (!released.ok) {
      log.warn('International orders: shipping-info hold not released', { orderId: order.orderId, error: released.error });
      return { ok: true, message: 'تمت الموافقة، لكن تعذر إخراج الطلب من حالة «بانتظار استكمال بيانات الشحن» في سلة — غيّريها يدويًا' };
    }
  }

  const outcome = await requeueInternationalTask(MERCHANT_ID, order.orderId).catch((error) => {
    log.warn('International orders: requeue after approval failed', { orderId: order.orderId, error: error instanceof Error ? error.message : error });
    return null;
  });
  const message =
    outcome === 'created'
      ? 'تمت الموافقة وطُلبت البوليصة من سلة'
      : outcome === 'blocked'
        ? 'تمت الموافقة، لكن محطة الشحن أوقفت الطلب — راجعي السبب'
        : 'تمت الموافقة — يُشحن الطلب بعد تجهيزه';
  return { ok: true, message };
}

/** Takes back a "ship as is": the order waits at shipping again (unless its waybill was already made). */
export async function revokeInternationalApproval(orderId: string): Promise<{ ok: boolean; error?: string }> {
  await prisma.internationalShipApproval.deleteMany({ where: { merchantId: MERCHANT_ID, orderId } });
  return { ok: true };
}
