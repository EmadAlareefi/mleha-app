import { riyadhDayEnd } from '@/app/lib/order-prep/riyadh-time';

/**
 * Pure rules of the shortage cycle: which state a case is in, what R may
 * decide, which orders arriving pieces go to, and when a promise is late.
 * No I/O, so every rule has a test.
 */

export type CaseState =
  | 'sourcing'
  | 'awaiting_decision'
  | 'waiting_stock'
  | 'processing'
  | 'needs_staff'
  | 'releasing'
  | 'supplement'
  | 'closed';
export type LineState = 'sourcing' | 'expected' | 'late' | 'unavailable' | 'allocated' | 'refunded' | 'cancelled' | 'shipped';
export type Decision = 'ship_available' | 'wait' | 'refund_missing' | 'cancel_order';
export type ShelfState = 'none' | 'to_store' | 'stored' | 'to_restock' | 'restocked';

export const DECISIONS: Decision[] = ['ship_available', 'wait', 'refund_missing', 'cancel_order'];
export const DECISION_LABELS: Record<Decision, string> = {
  ship_available: 'شحن المتوفر وإبقاء الناقص',
  wait: 'الانتظار حتى اكتمال الطلب',
  refund_missing: 'استرجاع قيمة الناقص وشحن الباقي',
  cancel_order: 'إلغاء الطلب بالكامل',
};
export const CASE_STATE_LABELS: Record<CaseState, string> = {
  sourcing: 'عند التوفير',
  awaiting_decision: 'بانتظار قرار العميلة',
  waiting_stock: 'بانتظار وصول القطعة',
  processing: 'جاري التنفيذ في سلة',
  needs_staff: 'يحتاج تدخل',
  releasing: 'عاد للتجهيز',
  supplement: 'شحن تكميلي',
  closed: 'مغلق',
};
export const LINE_STATE_LABELS: Record<LineState, string> = {
  sourcing: 'بانتظار التوفير',
  expected: 'سيتوفر',
  late: 'متأخر',
  unavailable: 'غير متوفر نهائياً',
  allocated: 'تم توفيره',
  refunded: 'مسترجع',
  cancelled: 'ملغي',
  shipped: 'شُحن',
};

/** Management should look at a piece whose date was moved this many times. */
export const ESCALATE_AFTER_POSTPONEMENTS = 2;

export type LineFacts = {
  state: string;
  orderedQuantity: number;
  quantityMissing: number;
  quantityAllocated: number;
};

/** States a case can still be decided in: nothing was sent to Salla or prep yet. */
export const DECIDABLE_STATES: CaseState[] = ['sourcing', 'awaiting_decision', 'waiting_stock'];
/** Line states that still want pieces. */
export const OPEN_LINE_STATES: LineState[] = ['sourcing', 'expected', 'late', 'unavailable'];
/** Case states whose lines may receive arriving pieces. */
export const ALLOCATABLE_CASE_STATES: CaseState[] = ['sourcing', 'awaiting_decision', 'waiting_stock', 'releasing', 'supplement'];

const isOpen = (line: LineFacts) => (OPEN_LINE_STATES as string[]).includes(line.state);

export function unfilled(line: LineFacts): number {
  return isOpen(line) ? Math.max(0, line.quantityMissing - line.quantityAllocated) : 0;
}

/**
 * Units of the line that go out with the order now: what was found, plus what
 * arrived since. Missing, refunded and later-shipped units are left out even
 * when the local copy of the Salla order still lists them.
 */
export function shippableQuantity(line: LineFacts): number {
  return Math.max(0, line.orderedQuantity - Math.max(0, line.quantityMissing - line.quantityAllocated));
}

export const isComplete = (lines: LineFacts[]) => lines.every((line) => unfilled(line) === 0);

/** Where an undecided (or waiting) case belongs, from its lines. */
export function heldState(decision: string | null, lines: LineFacts[]): 'sourcing' | 'awaiting_decision' | 'waiting_stock' {
  const open = lines.filter((line) => unfilled(line) > 0);
  if (open.some((line) => line.state === 'sourcing' || line.state === 'late')) return 'sourcing';
  return decision === 'wait' ? 'waiting_stock' : 'awaiting_decision';
}

export type DecisionCheck = { ok: true } | { ok: false; message: string };

export function checkDecision(input: {
  decision: Decision;
  state: string;
  shelfState: string;
  lines: LineFacts[];
  /** Any unit of the order that is not missing (this line or another). */
  hasAvailable: boolean;
}): DecisionCheck {
  if (!(DECIDABLE_STATES as string[]).includes(input.state)) return { ok: false, message: 'لم يعد هذا الطلب بانتظار قرار' };
  if (input.shelfState === 'to_store') return { ok: false, message: 'القطع المتوفرة لم توضع على الرف بعد. انتظر حتى يؤكد الموظف الحجز' };
  if ((input.decision === 'ship_available' || input.decision === 'refund_missing') && !input.hasAvailable) {
    return { ok: false, message: 'كل قطع الطلب ناقصة. اختر الانتظار أو إلغاء الطلب' };
  }
  if (input.decision === 'wait' && input.lines.some((line) => unfilled(line) > 0 && line.state !== 'expected')) {
    return { ok: false, message: 'لا يمكن الانتظار قبل أن يحدد قسم التوفير موعداً لكل قطعة ناقصة' };
  }
  return { ok: true };
}

/**
 * Product + variant. The SKU is the same for every size, so option value ids
 * tell sizes apart; size and colour text stand in when Salla sent no ids.
 */
export function variantKey(input: {
  productId: string | null;
  sku: string | null;
  valueIds: string[];
  size: string | null;
  color: string | null;
}): string {
  const product = input.productId ? `p${input.productId}` : `s${(input.sku ?? '').trim().toUpperCase()}`;
  const clean = (value: string | null) => (value ?? '').trim().toLowerCase();
  const variant = input.valueIds.length > 0 ? [...input.valueIds].sort().join('+') : `${clean(input.size)}/${clean(input.color)}`;
  return `${product}:${variant}`;
}

export type WaitingLine = { lineId: string; placedAt: Date | null; caseCreatedAt: Date; need: number };
export type Allocation = { lineId: string; quantity: number };

/** Oldest original order first; an order with no known date goes by when it was reported. */
export function allocate(quantity: number, waiting: WaitingLine[]): { allocations: Allocation[]; remaining: number } {
  const time = (line: WaitingLine) => (line.placedAt ?? line.caseCreatedAt).getTime();
  const sorted = [...waiting].sort(
    (a, b) => time(a) - time(b) || a.caseCreatedAt.getTime() - b.caseCreatedAt.getTime() || (a.lineId < b.lineId ? -1 : 1),
  );
  const allocations: Allocation[] = [];
  let remaining = quantity;
  for (const line of sorted) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, line.need);
    if (take <= 0) continue;
    allocations.push({ lineId: line.lineId, quantity: take });
    remaining -= take;
  }
  return { allocations, remaining };
}

/** A promised Riyadh date covers its whole day: late starts the day after. */
export function isLate(expectedAt: Date | null, now: Date): boolean {
  return expectedAt !== null && expectedAt.getTime() < now.getTime();
}

export type DateCheck = { ok: true; expectedAt: Date } | { ok: false; message: string };

export function parseExpectedDate(value: unknown, now: Date): DateCheck {
  const expectedAt = typeof value === 'string' ? riyadhDayEnd(value) : undefined;
  if (!expectedAt) return { ok: false, message: 'حدد تاريخ التوفر' };
  if (expectedAt.getTime() < now.getTime()) return { ok: false, message: 'تاريخ التوفر يجب أن يكون اليوم أو بعده' };
  if (expectedAt.getTime() > now.getTime() + 366 * 86_400_000) return { ok: false, message: 'تاريخ التوفر بعيد جداً' };
  return { ok: true, expectedAt };
}

/** The first promise is kept for good; every different later one counts as a postponement. */
export function applyExpectedDate(
  line: { originalExpectedAt: Date | null; expectedAt: Date | null; postponements: number },
  next: Date,
) {
  const changed = line.expectedAt !== null && next.getTime() > line.expectedAt.getTime();
  return {
    originalExpectedAt: line.originalExpectedAt ?? next,
    expectedAt: next,
    postponements: line.postponements + (changed ? 1 : 0),
  };
}

export const needsEscalation = (postponements: number) => postponements >= ESCALATE_AFTER_POSTPONEMENTS;

/** Is this webhook shipment a second one, not an update of the order's first? */
export function isDifferentShipment(
  first: { shipmentId: string | null; tracking: string | null },
  incoming: { shipmentId: string | null; tracking: string | null },
): boolean {
  if (first.shipmentId && incoming.shipmentId) return first.shipmentId !== incoming.shipmentId;
  if (first.tracking && incoming.tracking) return first.tracking !== incoming.tracking;
  return false;
}
