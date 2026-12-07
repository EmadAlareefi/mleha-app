/**
 * When a replacement (exchange) order may leave the hold, and whether Salla's
 * live status allows the move. Pure, so the rules are testable without Salla.
 *
 * A replacement order the app created waits in "تحت المراجعة حجز قطع" until the
 * customer has paid any difference AND the release trigger (returns setting)
 * is met; then it goes to "طلب جديد" so order-prep packs it:
 * - 'inspection' (default): the returned pieces are back and pass inspection.
 * - 'arrival': the return shipment is at the warehouse (carrier delivered it,
 *   or staff received or inspected it), before inspection. An exchanged piece
 *   already inspected as not good still keeps it held.
 * - 'pickup': the carrier has picked up the returned pieces. An exchanged piece
 *   already inspected as not good still keeps it held (staff decide).
 */
import { carrierDelivered } from './workflow';

export type ExchangeReleaseTrigger = 'inspection' | 'arrival' | 'pickup';
export const DEFAULT_EXCHANGE_RELEASE_TRIGGER: ExchangeReleaseTrigger = 'inspection';

/** The stored setting value; anything unknown falls back to the default. */
export function parseExchangeReleaseTrigger(value: unknown): ExchangeReleaseTrigger {
  return value === 'pickup' || value === 'arrival' ? value : DEFAULT_EXCHANGE_RELEASE_TRIGGER;
}

export type ReleaseBlock =
  | 'no_active_hold'
  | 'payment_pending'
  | 'shipment_not_received'
  | 'shipment_not_picked_up'
  | 'items_not_inspected'
  | 'items_failed';

export interface ReleasePiece {
  type?: string | null;
  conditionStatus?: string | null;
}

export interface ReleaseCandidate {
  status: string;
  receivedAt?: Date | string | null;
  /** The carrier's latest event for the return shipment (SMSA or AJEX). */
  smsaLiveStatus?: unknown;
  exchangeMode?: string | null;
  exchangePaymentStatus?: string | null;
  exchangeOrderId?: string | null;
  exchangeOrderHoldActive?: boolean | null;
  items: ReleasePiece[];
}

export const RELEASE_BLOCK_LABELS: Record<ReleaseBlock, string> = {
  no_active_hold: 'لا يوجد طلب بديل محجوز',
  payment_pending: 'العميل لم يدفع الفرق بعد',
  shipment_not_received: 'لم تصل القطعة المرتجعة للمستودع بعد',
  shipment_not_picked_up: 'لم تستلم شركة الشحن القطعة المرتجعة من العميل بعد',
  items_not_inspected: 'لم يكتمل فحص القطعة المرتجعة',
  items_failed: 'القطعة المرتجعة ليست بحالة جيدة',
};

const PAID = new Set(['paid', 'not_required']);

/** The goods are back: carrier/warehouse says so, or someone inspected them. */
export function exchangeReturnArrived(request: ReleaseCandidate): boolean {
  if (request.status === 'delivered' || request.status === 'completed') return true;
  if (request.receivedAt) return true;
  return request.items.some((item) => Boolean(item.conditionStatus));
}

/** The return shipment is at the warehouse: the carrier delivered it, or staff have it. */
export function exchangeReturnAtWarehouse(request: ReleaseCandidate): boolean {
  return exchangeReturnArrived(request) || carrierDelivered(request.smsaLiveStatus);
}

// AJEX: picked up (201/210), at a hub or in transit (300–305), out for or
// delivered (602/604/606). Not 1xx/200 (before pickup), 204 (pickup failed),
// 608/609 (going back to the customer), 802 (on hold).
const AJEX_PICKED_UP = new Set([201, 210, 300, 301, 302, 304, 305, 602, 604, 606]);
// SMSA: PU picked up, HIP/HOP/SIP/SOP sorting/origin facility, RTOPS collected
// at a retail point, plus the transit/delivery codes. PUX* are pickup failures.
const SMSA_PICKED_UP = new Set(['PU', 'RTOPS', 'HIP', 'HOP', 'SIP', 'SOP', 'IT', 'IN', 'AR', 'MA', 'TR', 'DP', 'OD', 'DL']);

/** The carrier's latest event shows it has the returned pieces. */
export function carrierPickedUp(live: unknown): boolean {
  if (!live || typeof live !== 'object') return false;
  if (carrierDelivered(live)) return true;
  const code = String((live as { code?: unknown }).code ?? '').trim().toUpperCase();
  if (!code) return false;
  if (/^\d+$/.test(code)) return AJEX_PICKED_UP.has(Number(code));
  return SMSA_PICKED_UP.has(code);
}

/** The carrier has the returned pieces (or they are already back). */
export function exchangeReturnPickedUp(request: ReleaseCandidate): boolean {
  return request.status === 'shipped' || exchangeReturnArrived(request) || carrierPickedUp(request.smsaLiveStatus);
}

/**
 * Pieces whose inspection gates the replacement. For app-created orders only the
 * exchanged pieces matter (the returned ones become money); for legacy coupon
 * orders, every piece.
 */
export function gatingPieces(request: Pick<ReleaseCandidate, 'exchangeMode' | 'items'>): ReleasePiece[] {
  return request.exchangeMode === 'order' ? request.items.filter((item) => item.type === 'exchange') : request.items;
}

export function exchangePiecesPassed(request: Pick<ReleaseCandidate, 'exchangeMode' | 'items'>): boolean {
  const pieces = gatingPieces(request);
  return pieces.length > 0 && pieces.every((item) => item.conditionStatus === 'good');
}

/** Some gating piece was inspected and is not good (worn, damaged, …). */
export function exchangePieceFailed(request: Pick<ReleaseCandidate, 'exchangeMode' | 'items'>): boolean {
  return gatingPieces(request).some((item) => Boolean(item.conditionStatus) && item.conditionStatus !== 'good');
}

/**
 * Whether the hold can be lifted now: paid, and the release trigger met (see
 * the top of this file). `force` is staff choosing to ship anyway; payment is
 * still required.
 */
export function decideExchangeRelease(
  request: ReleaseCandidate,
  options: { force?: boolean; trigger?: ExchangeReleaseTrigger } = {},
): { release: true } | { release: false; reason: ReleaseBlock } {
  if (!request.exchangeOrderId || !request.exchangeOrderHoldActive) return { release: false, reason: 'no_active_hold' };
  if (request.exchangeMode === 'order' && !PAID.has(request.exchangePaymentStatus || '')) {
    return { release: false, reason: 'payment_pending' };
  }
  if (options.force) return { release: true };
  const trigger = options.trigger ?? DEFAULT_EXCHANGE_RELEASE_TRIGGER;
  if (trigger === 'arrival') {
    if (exchangePieceFailed(request)) return { release: false, reason: 'items_failed' };
    if (!exchangeReturnAtWarehouse(request)) return { release: false, reason: 'shipment_not_received' };
    return { release: true };
  }
  if (trigger === 'pickup') {
    if (exchangePieceFailed(request)) return { release: false, reason: 'items_failed' };
    if (!exchangeReturnPickedUp(request)) return { release: false, reason: 'shipment_not_picked_up' };
    return { release: true };
  }
  if (!exchangeReturnArrived(request)) return { release: false, reason: 'shipment_not_received' };
  const pieces = gatingPieces(request);
  if (pieces.length === 0 || pieces.some((item) => !item.conditionStatus)) {
    return { release: false, reason: 'items_not_inspected' };
  }
  if (pieces.some((item) => item.conditionStatus !== 'good')) return { release: false, reason: 'items_failed' };
  return { release: true };
}

export interface ExchangeStatusIds {
  /** "تحت المراجعة حجز قطع". */
  hold: string;
  /** "طلب جديد". */
  release: string;
  /** Live statuses a hold may be written over: "طلب جديد" (custom or base id) and pending payment. */
  holdFrom: string[];
  /** Live statuses a release may be written over: the hold, the old release target, the base new-order id. */
  releaseFrom: string[];
  /** "بإنتظار الدفع" (custom and base id). */
  paymentPending: string[];
}

export interface LiveOrderStatus {
  customStatusId: string | null;
  statusSlug?: string | null;
}

/**
 * - write: Salla still has the order where this move expects it.
 * - already: it is already at the target.
 * - progressed: packing or shipping already started; never pull it back.
 * - cancelled: the order is gone.
 * - conflict: someone moved it somewhere else by hand; leave it alone.
 */
export type StatusMove = 'write' | 'already' | 'progressed' | 'cancelled' | 'conflict';

const PROGRESSED_SLUGS = new Set(['in_progress', 'completed', 'delivering', 'delivered', 'shipped', 'restoring', 'restored']);
const CANCELLED_SLUGS = new Set(['canceled', 'cancelled', 'deleted']);

export function exchangeStatusMove(
  target: 'hold' | 'release',
  live: LiveOrderStatus,
  ids: ExchangeStatusIds,
  options: { allowReleaseFromPaymentPending?: boolean } = {},
): StatusMove {
  const current = live.customStatusId ? String(live.customStatusId).trim() : null;
  const slug = String(live.statusSlug || '').toLowerCase();
  const goal = target === 'hold' ? ids.hold : ids.release;
  if (current && current === goal) return 'already';

  const fromPaymentPending = target === 'hold' || options.allowReleaseFromPaymentPending === true;
  const from = target === 'hold' ? ids.holdFrom : [...ids.releaseFrom, ...(fromPaymentPending ? ids.paymentPending : [])];
  if (current && from.includes(current)) return 'write';
  // No id in the payload at all: only "pending payment" is unambiguous by slug.
  if (!current && slug === 'payment_pending' && fromPaymentPending) return 'write';
  if (CANCELLED_SLUGS.has(slug)) return 'cancelled';
  if (PROGRESSED_SLUGS.has(slug)) return 'progressed';
  return 'conflict';
}

// ---------------------------------------------------------------------------
// Hold deadline: a paid replacement whose return the customer never sends
// ---------------------------------------------------------------------------
const HOUR_MS = 60 * 60 * 1000;
/** Staff are warned this long before the cancellation (or at once for shorter holds). */
export const HOLD_WARNING_HOURS = 24;
/** Upper bound for the setting: 60 days. */
export const MAX_HOLD_HOURS = 24 * 60;

/** The stored setting value: whole hours, 0 or anything invalid = never cancel. */
export function parseHoldMaxHours(value: unknown): number {
  const hours = Math.floor(Number(value));
  if (!Number.isFinite(hours) || hours <= 0) return 0;
  return Math.min(hours, MAX_HOLD_HOURS);
}

export type HoldDeadlinePhase = 'off' | 'ok' | 'warn' | 'cancel';

/**
 * Where a held replacement stands against the hold limit. The clock runs from
 * when the hold started; `warnAt` is HOLD_WARNING_HOURS before the deadline.
 */
export function holdDeadline(
  heldSince: Date | string | null | undefined,
  maxHours: number,
  now: Date,
): { phase: HoldDeadlinePhase; deadline: Date | null; warnAt: Date | null } {
  const start = heldSince ? new Date(heldSince) : null;
  if (!maxHours || !start || Number.isNaN(start.getTime())) return { phase: 'off', deadline: null, warnAt: null };
  const deadline = new Date(start.getTime() + maxHours * HOUR_MS);
  const warnAt = new Date(deadline.getTime() - Math.min(HOLD_WARNING_HOURS, maxHours) * HOUR_MS);
  const phase = now >= deadline ? 'cancel' : now >= warnAt ? 'warn' : 'ok';
  return { phase, deadline, warnAt };
}

/** Prefixes of the staff alerts the hold deadline raises (and staff may dismiss). */
export const HOLD_WARNING_PREFIX = 'تنبيه حجز الطلب البديل:';
export const HOLD_CANCELLED_PREFIX = 'أُلغي الطلب البديل تلقائياً:';

export function isHoldDeadlineAlert(message: string | null | undefined): boolean {
  const text = message || '';
  return text.startsWith(HOLD_WARNING_PREFIX) || text.startsWith(HOLD_CANCELLED_PREFIX);
}
