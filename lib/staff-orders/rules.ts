// Pure rules for staff dress orders (no Prisma / Salla), unit-tested in
// lib/staff-orders/__tests__/rules.test.ts.

export const STAFF_ORDER_MAX_LINES = 10;
export const STAFF_ORDER_MAX_QTY = 5;
export const STAFF_ORDER_CHARGE_REFERENCE = 'staff-order';

export type StaffOrderStatusValue = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type StaffOrderAction = 'cancel' | 'approve' | 'reject' | 'retry-stock';

export type StaffOrderItemInput = {
  productId: number;
  variantId: string | null;
  quantity: number;
};

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Validates and normalizes the cart a staff member submits; merges duplicate lines. */
export function parseStaffOrderItems(
  raw: unknown
): { ok: true; items: StaffOrderItemInput[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: 'أضف فستاناً واحداً على الأقل' };
  }

  const merged = new Map<string, StaffOrderItemInput>();
  for (const entry of raw) {
    const productId = Number((entry as any)?.productId);
    const rawVariant = (entry as any)?.variantId;
    const variantId =
      rawVariant === undefined || rawVariant === null || String(rawVariant).trim() === ''
        ? null
        : String(rawVariant).trim();
    const quantity = Number((entry as any)?.quantity);

    if (!Number.isInteger(productId) || productId <= 0) {
      return { ok: false, error: 'منتج غير صالح' };
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > STAFF_ORDER_MAX_QTY) {
      return { ok: false, error: `الكمية يجب أن تكون بين 1 و ${STAFF_ORDER_MAX_QTY}` };
    }

    const key = `${productId}:${variantId ?? ''}`;
    const existing = merged.get(key);
    if (existing) {
      existing.quantity += quantity;
      if (existing.quantity > STAFF_ORDER_MAX_QTY) {
        return { ok: false, error: `الكمية يجب أن تكون بين 1 و ${STAFF_ORDER_MAX_QTY}` };
      }
    } else {
      merged.set(key, { productId, variantId, quantity });
    }
  }

  if (merged.size > STAFF_ORDER_MAX_LINES) {
    return { ok: false, error: `الحد الأقصى ${STAFF_ORDER_MAX_LINES} أصناف في الطلب الواحد` };
  }

  return { ok: true, items: [...merged.values()] };
}

/**
 * Validates the per-line costs a manager enters on approval. Every item must
 * get a cost >= 0; returns the rounded costs and their total.
 */
export function parseApprovalCosts(
  itemIds: string[],
  raw: unknown
):
  | { ok: true; costs: Record<string, number>; total: number }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'أدخل التكلفة لكل صنف' };
  }
  const costs: Record<string, number> = {};
  let total = 0;
  for (const id of itemIds) {
    const value = (raw as Record<string, unknown>)[id];
    const parsed = typeof value === 'string' ? Number.parseFloat(value) : Number(value);
    if (value === undefined || value === null || value === '' || !Number.isFinite(parsed) || parsed < 0) {
      return { ok: false, error: 'أدخل تكلفة صحيحة لكل صنف' };
    }
    costs[id] = round2(parsed);
    total += costs[id];
  }
  return { ok: true, costs, total: round2(total) };
}

/** Default cost of a line before the manager edits it: Salla unit price × quantity. */
export function defaultLineCost(unitPrice: number | null | undefined, quantity: number): number {
  if (typeof unitPrice !== 'number' || !Number.isFinite(unitPrice) || unitPrice < 0) return 0;
  return round2(unitPrice * quantity);
}

export function canApplyAction(
  status: StaffOrderStatusValue,
  action: StaffOrderAction
): boolean {
  switch (action) {
    case 'cancel':
    case 'approve':
    case 'reject':
      return status === 'PENDING';
    case 'retry-stock':
      return status === 'APPROVED';
    default:
      return false;
  }
}

/** Overall stock-sync status of an approved order from its items' statuses. */
export function summarizeStockSync(
  statuses: Array<string | null | undefined>
): 'success' | 'partial' | 'failed' | 'pending' {
  if (statuses.length === 0) return 'success';
  const ok = statuses.filter((status) => status === 'success').length;
  const failed = statuses.filter((status) => status === 'failed').length;
  if (ok === statuses.length) return 'success';
  if (failed === statuses.length) return 'failed';
  if (ok > 0 && ok + failed === statuses.length) return 'partial';
  return failed > 0 ? 'partial' : 'pending';
}

/** Sum of signed ledger amounts (negative = the staff member owes). */
export function sumBalance(amounts: Array<number | string | { toString(): string }>): number {
  return round2(
    amounts.reduce<number>((sum, amount) => sum + Number(amount.toString()), 0)
  );
}

/** Parses a manager-entered ledger amount: positive, max 2 decimals worth. */
export function parseLedgerAmount(raw: unknown): number | null {
  const parsed = typeof raw === 'string' ? Number.parseFloat(raw) : Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1_000_000) return null;
  return round2(parsed);
}
