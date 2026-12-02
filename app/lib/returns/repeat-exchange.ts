import { prisma } from '@/lib/prisma';
import { extractAppliedCouponCodes } from '@/app/lib/returns/exchange-order';
import { computeRepeatExchangeCredit, isExchangeCouponCode } from '@/lib/returns/repeat-exchange';

/**
 * Whether an order is the result of an earlier exchange, and if so whether it
 * may be exchanged once more (coupon only, 60 SAR fee). The policy and the math
 * live in lib/returns/repeat-exchange.ts.
 */
export type RepeatExchangeResolution =
  | { kind: 'none' }
  /** Already a second exchange: a third one is refused. */
  | { kind: 'blocked'; sourceCouponCode: string }
  | {
      kind: 'repeat';
      sourceCouponCode: string;
      sourceRequestId: string | null;
      couponUsed: number;
      unitCreditByOrderItemId: Record<string, number>;
    };

const num = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export async function resolveRepeatExchange(merchantId: string, order: any): Promise<RepeatExchangeResolution> {
  const codes = extractAppliedCouponCodes(order ?? {}).filter(isExchangeCouponCode);
  if (codes.length === 0) return { kind: 'none' };

  const insensitive = (field: 'couponCode' | 'leftoverCouponCode') =>
    codes.map((code) => ({ [field]: { equals: code, mode: 'insensitive' as const } }));
  const orderId = order?.id !== undefined && order?.id !== null ? String(order.id) : null;

  // The request whose credit paid for this order: its exchange coupon, the
  // leftover coupon of a replacement order, or the app-created replacement
  // order itself (paid with an EXO… credit coupon).
  const source = await prisma.returnRequest.findFirst({
    where: {
      merchantId,
      OR: [
        ...insensitive('couponCode'),
        ...insensitive('leftoverCouponCode'),
        ...(orderId ? [{ exchangeOrderId: orderId }] : []),
      ],
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      repeatExchange: true,
      couponCode: true,
      couponAmount: true,
      couponAmountOverride: true,
      leftoverCouponCode: true,
      leftoverCouponAmount: true,
      exchangeOrderId: true,
      exchangeCreditApplied: true,
    },
  });

  const upper = (value: string | null | undefined) => (value ?? '').trim().toUpperCase();
  const sourceCouponCode =
    codes.find((code) => code === upper(source?.couponCode)) ??
    codes.find((code) => code === upper(source?.leftoverCouponCode)) ??
    codes[0];

  if (source?.repeatExchange) return { kind: 'blocked', sourceCouponCode };

  let sourceCouponAmount: number | null = null;
  if (source) {
    if (sourceCouponCode === upper(source.couponCode)) {
      const override = num(source.couponAmountOverride);
      sourceCouponAmount = override !== null && override > 0 ? override : num(source.couponAmount);
    } else if (sourceCouponCode === upper(source.leftoverCouponCode)) {
      sourceCouponAmount = num(source.leftoverCouponAmount);
    } else if (orderId && source.exchangeOrderId === orderId) {
      sourceCouponAmount = num(source.exchangeCreditApplied);
    }
  }

  const credit = computeRepeatExchangeCredit({ order, couponCode: sourceCouponCode, sourceCouponAmount });
  return {
    kind: 'repeat',
    sourceCouponCode,
    sourceRequestId: source?.id ?? null,
    couponUsed: credit.couponUsed,
    unitCreditByOrderItemId: credit.unitCreditByOrderItemId,
  };
}
