import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { normalizeE164Phone } from '@/app/lib/phone';
import { normalizeOrderReference } from '@/app/lib/salla-order-reference';
import { orderBelongsToPhone } from '@/app/lib/returns/customer-phone';
import { loadCarrierMovements, type CarrierMovement } from '@/app/lib/carrier-movements';
import { MERCHANT_ID } from '@/app/lib/order-manage/access-service';
import {
  STAGE_HINTS,
  STAGE_LABELS,
  buildSteps,
  combineStages,
  stageFromCarrierLabel,
  stageFromLocalStatus,
  stageFromSallaStatus,
  type TrackingStage,
  type TrackingStep,
} from './stage';

/**
 * Public order tracking (/track). Reads the local mirror only, so anonymous
 * traffic never costs a Salla or carrier call.
 *
 * What each lookup proves, and so what it may see:
 *  - order number + mobile: owns the order → order number and waybill shown;
 *  - waybill: holds the label or the carrier SMS → shipment progress only;
 *  - mobile alone: anyone may know a number → progress only, never the order
 *    or waybill number (order number + mobile opens the returns flow).
 * No lookup returns names, addresses, items or amounts.
 */

export type TrackBy = 'order' | 'awb' | 'phone';

export interface PublicMovement {
  label: string;
  city: string | null;
  at: string | null;
}

export interface PublicTrackedOrder {
  /** Only when the caller supplied it with the matching mobile. */
  orderNumber: string | null;
  placedAt: string | null;
  piecesCount: number | null;
  stage: TrackingStage;
  stageLabel: string;
  stageHint: string;
  steps: TrackingStep[] | null;
  carrier: { name: string; trackingNumber: string | null; trackingUrl: string | null } | null;
  /** Newest first. */
  movements: PublicMovement[];
  updatedAt: string | null;
}

export type TrackResult =
  | { status: 'found'; orders: PublicTrackedOrder[] }
  | { status: 'not_found' }
  | { status: 'invalid'; message: string };

const MAX_PHONE_ORDERS = 5;
const PHONE_LOOKBACK_MS = 120 * 24 * 60 * 60 * 1000;
const AWB_PATTERN = /^[A-Za-z0-9-]{6,40}$/;

const ORDER_SELECT = {
  orderId: true,
  orderNumber: true,
  referenceId: true,
  statusSlug: true,
  fulfillmentCompany: true,
  trackingNumber: true,
  placedAt: true,
  updatedAtRemote: true,
} as const;

type OrderRow = {
  orderId: string;
  orderNumber: string | null;
  referenceId: string | null;
  statusSlug: string | null;
  fulfillmentCompany: string | null;
  trackingNumber: string | null;
  placedAt: Date | null;
  updatedAtRemote: Date | null;
};

function foldDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
}

export function normalizeAwb(input: unknown): string | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const value = foldDigits(String(input)).replace(/[\s#]/g, '').toUpperCase();
  return AWB_PATTERN.test(value) ? value : null;
}

/** Customer-facing carrier name and, where the carrier has no feed here, its own tracking page. */
function describeCarrier(company: string | null, trackingNumber: string | null, showNumber: boolean, isLocal: boolean) {
  const name = (company ?? '').trim();
  if (!name && !trackingNumber && !isLocal) return null;
  const isDhl = !isLocal && /dhl/i.test(name);
  return {
    name: isLocal || name.includes('مندوب') ? 'مندوب مليحة' : name || 'شركة الشحن',
    trackingNumber: showNumber ? trackingNumber : null,
    trackingUrl:
      showNumber && isDhl && trackingNumber
        ? `https://www.dhl.com/sa-ar/home/tracking/tracking-express.html?submit=1&tracking-id=${encodeURIComponent(trackingNumber)}`
        : null,
  };
}

function publicMovements(movements: CarrierMovement[]): PublicMovement[] {
  return movements
    .filter((movement) => movement.label || movement.description)
    .map((movement) => ({
      // The shared Arabic label; the carrier's English wording only when unclassified.
      label: movement.label || movement.description || '',
      city: movement.city?.trim() || null,
      at: movement.at,
    }))
    .reverse();
}

const LOCAL_SELECT = {
  orderId: true,
  trackingNumber: true,
  status: true,
  createdAt: true,
  deliveredAt: true,
  cancelledAt: true,
  // Agent identity, delivery proof and failure notes are deliberately not selected.
  assignment: { select: { status: true, assignedAt: true, pickedUpAt: true, deliveredAt: true, failedAt: true, cancelledAt: true } },
} as const;

type LocalRow = {
  orderId: string;
  trackingNumber: string;
  status: string;
  createdAt: Date;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  assignment: {
    status: string;
    assignedAt: Date;
    pickedUpAt: Date | null;
    deliveredAt: Date | null;
    failedAt: Date | null;
    cancelledAt: Date | null;
  } | null;
};

/** Own-agent delivery history, built from the shipment and assignment timestamps. Oldest first. */
export function localMovements(local: LocalRow): Array<{ label: string; at: string | null }> {
  const events: Array<{ label: string; at: Date | null }> = [{ label: 'تم تجهيز الشحنة للتوصيل', at: local.createdAt }];
  const assignment = local.assignment;
  if (assignment) {
    events.push({ label: 'تم إسناد الشحنة إلى المندوب', at: assignment.assignedAt });
    if (assignment.pickedUpAt) events.push({ label: 'استلم المندوب الشحنة', at: assignment.pickedUpAt });
    if (assignment.status === 'in_transit') events.push({ label: 'المندوب في الطريق إليك', at: null });
    if (assignment.failedAt) events.push({ label: 'تعذرت محاولة التسليم', at: assignment.failedAt });
  }
  const delivered = assignment?.deliveredAt ?? local.deliveredAt;
  if (delivered || local.status === 'delivered' || assignment?.status === 'delivered') {
    events.push({ label: 'تم التسليم', at: delivered });
  }
  const cancelled = local.cancelledAt ?? assignment?.cancelledAt ?? null;
  if (cancelled || local.status === 'cancelled') events.push({ label: 'تم إلغاء شحنة التوصيل', at: cancelled });
  return events.map((event) => ({ label: event.label, at: event.at?.toISOString() ?? null }));
}

async function buildTracked(orders: OrderRow[], reveal: { orderNumber: boolean; awb: boolean }): Promise<PublicTrackedOrder[]> {
  if (orders.length === 0) return [];
  const orderIds = orders.map((order) => order.orderId);

  const [sallaShipments, localShipments, pieces] = await Promise.all([
    prisma.sallaShipment.findMany({
      where: { merchantId: MERCHANT_ID, orderId: { in: orderIds } },
      select: { orderId: true, trackingNumber: true, awbNumber: true, courierName: true },
    }),
    prisma.localShipment.findMany({
      where: { merchantId: MERCHANT_ID, orderId: { in: orderIds } },
      select: LOCAL_SELECT,
    }) as Promise<LocalRow[]>,
    prisma.sallaOrderItem.groupBy({
      by: ['orderId'],
      where: { merchantId: MERCHANT_ID, orderId: { in: orderIds } },
      _sum: { quantity: true },
    }),
  ]);

  const carrierTrackingFor = (order: OrderRow) => {
    const shipment = sallaShipments.find((row) => row.orderId === order.orderId);
    // Local-delivery orders carry a placeholder («0») rather than a waybill.
    const candidates = [order.trackingNumber, shipment?.awbNumber, shipment?.trackingNumber];
    return candidates.map((value) => value?.trim() ?? '').find((value) => AWB_PATTERN.test(value)) || null;
  };
  const localFor = (order: OrderRow) => localShipments.find((row) => row.orderId === order.orderId) ?? null;
  // A local shipment replaced by a carrier keeps the carrier waybill on the order.
  const trackingNumbers = orders.map(carrierTrackingFor).filter((value): value is string => Boolean(value));
  const movements = await loadCarrierMovements(trackingNumbers).catch((error) => {
    log.warn('Tracking: carrier movements failed', { error: error instanceof Error ? error.message : error });
    return [] as CarrierMovement[];
  });

  return orders.map((order) => {
    const carrierTracking = carrierTrackingFor(order);
    const shipment = sallaShipments.find((row) => row.orderId === order.orderId);
    const own = carrierTracking ? movements.filter((movement) => movement.trackingNumber === carrierTracking) : [];
    const latest = own.at(-1);
    // Own-agent delivery, unless the order went out with a carrier after all.
    const local = carrierTracking ? null : localFor(order);
    const isLocal = Boolean(local);
    const trackingNumber = carrierTracking ?? local?.trackingNumber ?? null;
    const localMoves = local ? localMovements(local) : [];
    const latestLocal = [...localMoves].reverse().find((move) => move.at);

    const stage = combineStages(stageFromSallaStatus(order.statusSlug), [
      stageFromCarrierLabel(latest?.label),
      stageFromLocalStatus(local?.assignment?.status),
      stageFromLocalStatus(local?.status),
      // A label exists: at least ready for pickup.
      trackingNumber ? 'ready' : null,
    ]);
    // Delivered on the order (e.g. after a failed attempt) but not on the agent's record.
    if (local && stage === 'delivered' && localMoves.at(-1)?.label !== 'تم التسليم') {
      localMoves.push({ label: 'تم التسليم', at: null });
    }
    const sum = pieces.find((row) => row.orderId === order.orderId)?._sum.quantity ?? null;

    return {
      orderNumber: reveal.orderNumber ? order.referenceId ?? order.orderNumber : null,
      placedAt: order.placedAt?.toISOString() ?? null,
      piecesCount: sum && sum > 0 ? sum : null,
      stage,
      stageLabel: STAGE_LABELS[stage],
      stageHint: STAGE_HINTS[stage],
      steps: buildSteps(stage),
      carrier: describeCarrier(order.fulfillmentCompany || shipment?.courierName || null, trackingNumber, reveal.awb, isLocal),
      movements: own.length > 0 ? publicMovements(own) : localMoves.map((move) => ({ ...move, city: null })).reverse(),
      updatedAt: latest?.at ?? latestLocal?.at ?? order.updatedAtRemote?.toISOString() ?? null,
    };
  });
}

async function byOrder(rawOrder: unknown, rawMobile: unknown): Promise<TrackResult> {
  const reference = normalizeOrderReference(rawOrder);
  if (!reference) return { status: 'invalid', message: 'يرجى إدخال رقم طلب صحيح.' };
  if (!normalizeE164Phone(String(rawMobile ?? ''))) {
    return { status: 'invalid', message: 'يرجى إدخال رقم الجوال المسجل في الطلب.' };
  }
  const rows = await prisma.sallaOrder.findMany({
    where: { merchantId: MERCHANT_ID, OR: [{ referenceId: reference }, { orderNumber: reference }] },
    select: { ...ORDER_SELECT, rawOrder: true },
    take: 3,
  });
  const owned = rows.find((row) => orderBelongsToPhone(row.rawOrder, rawMobile));
  if (!owned) return { status: 'not_found' };
  return { status: 'found', orders: await buildTracked([owned], { orderNumber: true, awb: true }) };
}

async function byAwb(rawAwb: unknown): Promise<TrackResult> {
  const awb = normalizeAwb(rawAwb);
  if (!awb) return { status: 'invalid', message: 'يرجى إدخال رقم شحنة صحيح.' };

  let order = await prisma.sallaOrder.findFirst({
    where: { merchantId: MERCHANT_ID, trackingNumber: awb },
    select: ORDER_SELECT,
    orderBy: { placedAt: 'desc' },
  });
  if (!order) {
    const shipment = await prisma.sallaShipment.findFirst({
      where: { merchantId: MERCHANT_ID, OR: [{ trackingNumber: awb }, { awbNumber: awb }] },
      select: { orderId: true },
    });
    if (shipment) {
      order = await prisma.sallaOrder.findUnique({
        where: { merchantId_orderId: { merchantId: MERCHANT_ID, orderId: shipment.orderId } },
        select: ORDER_SELECT,
      });
    }
  }
  if (!order) {
    const local = await prisma.localShipment.findUnique({ where: { trackingNumber: awb }, select: { merchantId: true, orderId: true } });
    if (local?.merchantId === MERCHANT_ID) {
      order = await prisma.sallaOrder.findUnique({
        where: { merchantId_orderId: { merchantId: MERCHANT_ID, orderId: local.orderId } },
        select: ORDER_SELECT,
      });
    }
  }
  if (order) {
    // The caller already holds the waybill, so it is shown back; the order number is not.
    return { status: 'found', orders: await buildTracked([order], { orderNumber: false, awb: true }) };
  }
  return { status: 'not_found' };
}

async function byPhone(rawMobile: unknown): Promise<TrackResult> {
  const phone = normalizeE164Phone(foldDigits(String(rawMobile ?? '')));
  if (!phone) return { status: 'invalid', message: 'يرجى إدخال رقم جوال صحيح.' };
  const rows = await prisma.sallaOrder.findMany({
    where: {
      merchantId: MERCHANT_ID,
      customerMobile: phone,
      placedAt: { gte: new Date(Date.now() - PHONE_LOOKBACK_MS) },
    },
    select: ORDER_SELECT,
    orderBy: { placedAt: 'desc' },
    take: MAX_PHONE_ORDERS,
  });
  if (rows.length === 0) return { status: 'not_found' };
  return { status: 'found', orders: await buildTracked(rows, { orderNumber: false, awb: false }) };
}

export function trackOrders(input: { by: unknown; value: unknown; mobile?: unknown }): Promise<TrackResult> {
  switch (input.by) {
    case 'order':
      return byOrder(input.value, input.mobile);
    case 'awb':
      return byAwb(input.value);
    case 'phone':
      return byPhone(input.value);
    default:
      return Promise.resolve({ status: 'invalid', message: 'طريقة البحث غير معروفة.' });
  }
}
