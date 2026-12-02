import { getShippingTotal } from './shipping';

const roundCurrency = (value: number) => Math.round(value * 100) / 100;
const BASE_FEE_CURRENCY = 'SAR';

/**
 * `repeat_exchange` is the second exchange of an order that was itself bought
 * with an exchange coupon: coupon only, charged like a return (60 SAR).
 */
export type ReturnFeeKind = 'return' | 'exchange' | 'repeat_exchange';

export type ReturnFeeExchangeRateSource = 'sar' | 'salla' | 'env' | 'stored';

export interface ReturnFeeQuote {
  currency: string;
  baseCurrency: typeof BASE_FEE_CURRENCY;
  exchangeRate: number;
  exchangeRateSource: ReturnFeeExchangeRateSource;
  shipmentLegFee: number;
  returnShipmentFee: number;
  processingFee: number;
  shipmentLegFeeSar: number;
  processingFeeSar: number;
}

/**
 * Flat per-leg shipment fees. The refund is computed from the order total
 * (items + original shipping incl. VAT) minus two equal legs: the original
 * outbound shipment and the return/exchange shipment.
 *
 * Returns charge 30 SAR per leg (60 total); exchanges only 20 SAR per leg
 * (40 total) to encourage exchanges over returns.
 */
export const RETURN_SHIPMENT_LEG_FEE = 30;
export const EXCHANGE_SHIPMENT_LEG_FEE = 20;
/** Second exchange of an already-exchanged order: 30 per leg, 60 total. */
export const REPEAT_EXCHANGE_SHIPMENT_LEG_FEE = 30;
export const RETURN_FEE_BASE_CURRENCY = BASE_FEE_CURRENCY;

export function getShipmentLegFee(type: ReturnFeeKind): number {
  if (type === 'repeat_exchange') return REPEAT_EXCHANGE_SHIPMENT_LEG_FEE;
  return type === 'exchange' ? EXCHANGE_SHIPMENT_LEG_FEE : RETURN_SHIPMENT_LEG_FEE;
}

/** The fee kind for exchange pieces of a request. */
export function exchangeFeeKind(repeatExchange?: boolean | null): ReturnFeeKind {
  return repeatExchange ? 'repeat_exchange' : 'exchange';
}

/**
 * Total processing fee deducted from the order total: both shipment legs
 * (original outbound + return/exchange). 60 SAR for returns, 40 SAR for
 * exchanges.
 */
export function getProcessingFee(type: ReturnFeeKind): number {
  return getShipmentLegFee(type) * 2;
}

/**
 * Whether the exchange coupon should also grant free shipping on the replacement
 * order.
 *
 * The coupon amount already refunds the original outbound shipping (it is part of
 * `refundableSubtotal` in `./exchange-coupon-amount.ts`). Granting free shipping on
 * top of that credits the same leg twice and quietly cuts the 40 SAR exchange fee
 * down to ~24. Only orders that shipped free to begin with carry no shipping inside
 * the coupon, so only those get free shipping back.
 */
export function shouldGrantCouponFreeShipping(originalShipping: number): boolean {
  return !(Number.isFinite(originalShipping) && originalShipping > 0);
}

export function normalizeReturnCurrency(value: unknown): string {
  if (typeof value !== 'string') {
    return BASE_FEE_CURRENCY;
  }

  const normalized = value.trim().toUpperCase();
  return normalized || BASE_FEE_CURRENCY;
}

export function convertSarFeeToCurrency(amountSar: number, sarPerCurrencyUnit: number): number {
  const safeAmount = Number.isFinite(amountSar) ? Math.max(0, amountSar) : 0;
  const safeRate =
    Number.isFinite(sarPerCurrencyUnit) && sarPerCurrencyUnit > 0 ? sarPerCurrencyUnit : 1;
  return roundCurrency(safeAmount / safeRate);
}

export function buildReturnFeeQuote(
  type: ReturnFeeKind,
  currencyInput?: unknown,
  sarPerCurrencyUnit = 1,
  exchangeRateSource: ReturnFeeExchangeRateSource = 'sar',
): ReturnFeeQuote {
  const currency = normalizeReturnCurrency(currencyInput);
  const exchangeRate = currency === BASE_FEE_CURRENCY ? 1 : sarPerCurrencyUnit;
  const safeRate =
    Number.isFinite(exchangeRate) && exchangeRate > 0 ? exchangeRate : 1;
  const shipmentLegFeeSar = getShipmentLegFee(type);
  const processingFeeSar = getProcessingFee(type);
  const processingFee = convertSarFeeToCurrency(processingFeeSar, safeRate);
  const baseShipmentFee = Math.floor(processingFee * 100 / 2) / 100;

  return {
    currency,
    baseCurrency: BASE_FEE_CURRENCY,
    exchangeRate: safeRate,
    exchangeRateSource: currency === BASE_FEE_CURRENCY ? 'sar' : exchangeRateSource,
    shipmentLegFee: baseShipmentFee,
    returnShipmentFee: roundCurrency(processingFee - baseShipmentFee),
    processingFee,
    shipmentLegFeeSar,
    processingFeeSar,
  };
}

interface OrderShippingAmounts {
  shipping_cost?: { amount?: number | string | null; taxable?: boolean } | null;
  shipping_tax?: { amount?: number | string | null } | null;
}

type OrderOptionAmount = number | string | { amount?: number | string | null } | null | undefined;

export interface PaidOrderOption {
  quantity?: number | null;
  amounts?: {
    price_without_tax?: { amount?: OrderOptionAmount } | null;
    tax?: { amount?: OrderOptionAmount } | null;
    total_discount?: { amount?: OrderOptionAmount } | null;
    total?: { amount?: OrderOptionAmount } | null;
  } | null;
}

const toOrderOptionAmount = (value: OrderOptionAmount): number | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (value && typeof value === 'object' && 'amount' in value) {
    return toOrderOptionAmount(value.amount);
  }
  return null;
};

/**
 * Paid order-level options (such as gift packaging) are returned separately
 * from product items by Salla. Their detailed amounts are tax-exclusive, so
 * rebuild the tax-inclusive customer-paid value for refund calculations.
 */
export function getOrderOptionsTotal(options?: PaidOrderOption[] | null): number {
  if (!Array.isArray(options)) {
    return 0;
  }

  const total = options.reduce((sum, option) => {
    const amounts = option?.amounts;
    const priceWithoutTax = toOrderOptionAmount(amounts?.price_without_tax?.amount);
    const tax = toOrderOptionAmount(amounts?.tax?.amount);
    const discount = toOrderOptionAmount(amounts?.total_discount?.amount);
    const statedTotal = toOrderOptionAmount(amounts?.total?.amount);
    const hasDetailedAmounts = priceWithoutTax !== null || tax !== null || discount !== null;
    const unitAmount = hasDetailedAmounts
      ? Math.max(0, (priceWithoutTax ?? 0) + (tax ?? 0) - (discount ?? 0))
      : Math.max(0, statedTotal ?? 0);
    const quantity =
      typeof option.quantity === 'number' && Number.isFinite(option.quantity)
        ? Math.max(0, option.quantity)
        : 1;

    return sum + unitAmount * quantity;
  }, 0);

  return roundCurrency(total);
}

/**
 * Original outbound shipping the customer actually paid at checkout, gross
 * (including shipping VAT). When the tax isn't itemized the net cost is grossed
 * up by the VAT rate (e.g. 26.09 → 30.00). Free-shipping orders return 0.
 */
export function getOriginalShippingFee(amounts?: OrderShippingAmounts | null): number {
  return getShippingTotal(amounts?.shipping_cost ?? undefined, amounts?.shipping_tax ?? undefined);
}

interface ReturnFeeCalculation {
  baseAmount: number;
  effectiveFee: number;
}

interface ReturnFeeBreakdown {
  baseShipmentFee: number;
  returnShipmentFee: number;
}

export function calculateReturnFee(baseFee: number): ReturnFeeCalculation {
  const normalizedBase = Number.isFinite(baseFee) ? Math.max(0, baseFee) : 0;
  const baseAmount = roundCurrency(normalizedBase);

  return {
    baseAmount,
    effectiveFee: baseAmount,
  };
}

export function getEffectiveReturnFee(baseFee: number): number {
  return calculateReturnFee(baseFee).effectiveFee;
}

export function splitReturnFee(fee: number): ReturnFeeBreakdown {
  const totalInHalalas = Math.round(getEffectiveReturnFee(fee) * 100);
  const baseShipmentInHalalas = Math.floor(totalInHalalas / 2);

  return {
    baseShipmentFee: baseShipmentInHalalas / 100,
    returnShipmentFee: (totalInHalalas - baseShipmentInHalalas) / 100,
  };
}
