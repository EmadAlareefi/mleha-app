/**
 * Second exchange of an order that was itself bought with an exchange coupon.
 *
 * Policy (owner decision, 2026-12-02):
 * - exchange only, coupon only: no money back and no replacement order;
 * - the fee is 60 SAR (`repeat_exchange` in ./fees.ts), the first exchange took 40;
 * - the coupon starts from what the customer paid for the pieces: the cash
 *   she added plus her share of the first coupon, then minus the 60;
 * - a third exchange is refused.
 *
 * Salla records the exchange coupon as an order-level discount
 * (`amounts.discounts[] = { code: "EXCHANGE-…", discount: "<net of VAT>" }`) and
 * spreads it into each line's `total_discount`, so the per-unit price the rest
 * of the returns code uses (`getOrderItemUnitPrice`) is the cash part only. The
 * credit computed here is added back per unit.
 *
 * Pure, so it can be tested without Salla or a DB.
 */

import { SALLA_CUSTOMER_MARKUP } from './exchange-coupon-amount';

const roundCurrency = (value: number) => Math.round(value * 100) / 100;

type AnyRecord = Record<string, any>;

export const EXCHANGE_COUPON_PREFIX = 'EX';

export const REPEAT_EXCHANGE_ONLY_MESSAGE =
  'هذا الطلب تم شراؤه بكوبون استبدال؛ متاح للاستبدال مرة أخرى بكوبون فقط، وتُخصم رسوم 60 ريال';

export const REPEAT_EXCHANGE_RETURN_BLOCKED_MESSAGE =
  'هذا الطلب تم شراؤه بكوبون استبدال، لذلك يُقبل فيه الاستبدال بكوبون فقط (بدون إرجاع مبلغ أو طلب بديل).';

/** A third exchange: the order was bought with a second-exchange coupon. */
export const REPEAT_EXCHANGE_LIMIT_ERROR = 'هذا الطلب تم استبداله مسبقاً ولا يمكن إرجاعه أو استبداله مرة أخرى';
export const REPEAT_EXCHANGE_LIMIT_MESSAGE =
  'تم شراء هذا الطلب بكوبون استبدال ثانٍ، والاستبدال متاح مرة إضافية واحدة فقط، لذلك لا يمكن إنشاء طلب إرجاع أو استبدال جديد له.';

export const isExchangeCouponCode = (code: string | null | undefined): boolean =>
  typeof code === 'string' && code.trim().toUpperCase().startsWith(EXCHANGE_COUPON_PREFIX);

const toNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/,/g, '').trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (value && typeof value === 'object' && 'amount' in (value as AnyRecord)) {
    return toNumber((value as AnyRecord).amount);
  }
  return null;
};

/** The net (VAT-exclusive) discount Salla applied for `code`, or null when it is not listed. */
export function findCouponDiscountNet(order: AnyRecord | null | undefined, code: string): number | null {
  const discounts = order?.amounts?.discounts;
  if (!Array.isArray(discounts)) return null;
  const wanted = code.trim().toUpperCase();
  for (const entry of discounts) {
    const entryCode = typeof entry?.code === 'string' ? entry.code.trim().toUpperCase() : '';
    if (entryCode !== wanted) continue;
    const amount = toNumber(entry?.discount ?? entry?.amount ?? entry?.value);
    return amount !== null && amount > 0 ? amount : null;
  }
  return null;
}

export interface RepeatExchangeCreditInput {
  order: AnyRecord;
  /** The exchange coupon applied to this order. */
  couponCode: string;
  /**
   * What the first exchange's coupon was worth to the customer (the source
   * request's stored credit), when that request is known.
   */
  sourceCouponAmount?: number | null;
}

export interface RepeatExchangeCredit {
  /** How much of the first coupon this order actually used. */
  couponUsed: number;
  /** Per-unit credit to add back to each line's paid price, keyed by order-item id. */
  unitCreditByOrderItemId: Record<string, number>;
}

/**
 * How much of the first coupon went into each unit of this order.
 *
 * The coupon used is what Salla discounted grossed up by the markup the coupon
 * was created with (`issueExchangeCoupon` divides by the same 1.15), capped by
 * the first request's stored credit. It is spread over the lines in proportion
 * to their net list value, the way Salla spreads an order-wide coupon.
 */
export function computeRepeatExchangeCredit({
  order,
  couponCode,
  sourceCouponAmount,
}: RepeatExchangeCreditInput): RepeatExchangeCredit {
  const discountNet = findCouponDiscountNet(order, couponCode);
  const fromSalla = discountNet !== null ? roundCurrency(discountNet * (1 + SALLA_CUSTOMER_MARKUP)) : null;
  const source = typeof sourceCouponAmount === 'number' && sourceCouponAmount > 0 ? sourceCouponAmount : null;

  let couponUsed = 0;
  if (fromSalla !== null && source !== null) couponUsed = Math.min(fromSalla, source);
  else couponUsed = fromSalla ?? 0;
  couponUsed = roundCurrency(Math.max(0, couponUsed));

  const lines = (Array.isArray(order?.items) ? order.items : [])
    .map((line: AnyRecord) => {
      const id = String(line?.id ?? '').trim();
      const quantity = Math.max(0, Math.floor(Number(line?.quantity) || 0));
      const net = toNumber(line?.amounts?.price_without_tax?.amount) ?? 0;
      return { id, quantity, weight: Math.max(0, net) * quantity };
    })
    .filter((line: { id: string; quantity: number }) => line.id && line.quantity > 0);

  const totalWeight = lines.reduce((sum: number, line: { weight: number }) => sum + line.weight, 0);
  const unitCreditByOrderItemId: Record<string, number> = {};
  for (const line of lines) {
    const share = totalWeight > 0 ? (couponUsed * line.weight) / totalWeight : 0;
    unitCreditByOrderItemId[line.id] = roundCurrency(share / line.quantity);
  }

  return { couponUsed, unitCreditByOrderItemId };
}
