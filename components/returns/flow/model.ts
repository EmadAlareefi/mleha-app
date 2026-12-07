import { buildReturnFeeQuote, getOriginalShippingFee, RETURN_SHIPMENT_LEG_FEE, type ReturnFeeQuote } from '@/lib/returns/fees';
import { getItemAttributes } from '@/lib/returns/item-attributes';
import { getOrderItemUnitListPrice, getOrderItemUnitPrice } from '@/lib/returns/item-price';
import { pieceKey, type PieceType } from '@/lib/returns/pieces';
import { splitRequestFinancials, type SplitFinancials } from '@/lib/returns/request-financials';
import { planExchangeSettlement, type ExchangeSettlement } from '@/lib/returns/exchange-settlement';
import { CUSTOMER_REASONS } from '@/lib/returns/reasons';
import type { PublicPiece } from '@/app/lib/returns/piece-context';
import type { ExchangeCartLine } from '@/components/returns/ExchangePicker';
import type { CatalogProductSummary, CatalogSku } from '@/app/lib/returns/exchange-catalog';
import type { BarRow } from './ui';

export interface OrderItem {
  id: number;
  product_id?: number | string;
  productId?: number | string;
  name?: string;
  sku?: string;
  thumbnail?: string;
  currency?: string;
  images?: { image?: string }[];
  product?: { id?: number | string; name: string; sku?: string; price: number; thumbnail?: string };
  variant?: { id: number; name: string };
  quantity: number;
  amounts?: Record<string, unknown>;
}

export interface ReturnsOrder {
  id: number;
  reference_id: string;
  status: { name: string; slug: string } | string;
  amounts: {
    total: { amount: number; currency: string };
    shipping_cost?: { amount: number; taxable?: boolean; currency?: string };
    shipping_tax?: { amount?: number; currency?: string };
    options_total?: { amount: number; currency?: string };
  };
  items: OrderItem[];
  returnFeeQuotes?: { return: ReturnFeeQuote; exchange: ReturnFeeQuote };
  returnFeeQuoteError?: string;
  isInternational?: boolean;
  /** ISO instant the order was placed (from the lookup). */
  placedAt?: string | null;
  /** A packer has already picked the order up. */
  prepStarted?: boolean;
  /** Cancel / change before prep (null when the feature is off). */
  manage?: { cancel: boolean; swap: boolean; items: boolean; reason: string | null } | null;
}

export interface PieceState {
  selected: boolean;
  type: PieceType;
  reason: string;
  other: string;
  /** undefined until the customer answers the protection-ribbon question. */
  ribbonRemoved?: boolean;
  /** Exchange pieces: same dress in another size, another dress, or a coupon. */
  how?: ExchangeHow;
  /** how = alt: the other dress picked in the sheet (before its size). */
  alt?: CatalogProductSummary;
  /** how = size | alt: the replacement variant. */
  pick?: ReplacementPick;
}

export type ExchangeHow = 'size' | 'alt' | 'coupon';

export interface ReplacementPick {
  productId: string;
  name: string;
  imageUrl: string | null;
  sku: CatalogSku;
  variantName: string;
}

export interface PieceView {
  key: string;
  piece: PublicPiece;
  name: string;
  imageUrl: string | null;
  details: string;
  /** What the customer paid for this piece (after discounts): what is refunded. */
  price: number;
  /** Price before discounts, shown struck through when higher than `price`. */
  listPrice: number;
}

export type ExchangeMode = 'order' | 'coupon';

export const reasonLabel = (type: PieceType, value: string) =>
  CUSTOMER_REASONS[type].find((reason) => reason.value === value)?.label ?? '';

/** Fallback when /api/returns/check sent no pieces: every piece open, the server decides. */
export function piecesFromOrder(order: ReturnsOrder): PublicPiece[] {
  return (order.items ?? []).flatMap((item) =>
    Array.from({ length: Math.max(0, item.quantity) }, (_, unitIndex) => ({
      orderItemId: String(item.id),
      unitIndex,
      lineQuantity: item.quantity,
      productId: String(item.product?.id ?? item.product_id ?? item.productId ?? item.id),
      allowedTypes: ['return', 'exchange'] as PieceType[],
      alreadyRequested: false,
    })),
  );
}

export function itemImage(item: OrderItem | undefined): string | null {
  return item?.images?.[0]?.image || item?.product?.thumbnail || item?.thumbnail || null;
}

export function itemDetails(item: OrderItem | undefined): string {
  if (!item) return '';
  const { color, size } = getItemAttributes(item);
  return [size && `المقاس: ${size}`, color && `اللون: ${color}`].filter(Boolean).join(' · ') || item.variant?.name || '';
}

export function buildPieceViews(order: ReturnsOrder, pieces: PublicPiece[]): PieceView[] {
  const items = new Map((order.items ?? []).map((item) => [String(item.id), item]));
  return pieces
    .filter((piece) => items.has(piece.orderItemId))
    .map((piece) => {
      const item = items.get(piece.orderItemId)!;
      const name = item.name || item.product?.name || 'منتج';
      const paid = getOrderItemUnitPrice(item as Parameters<typeof getOrderItemUnitPrice>[0]);
      // The server's price wins: on a second exchange it adds back the first coupon.
      const price = typeof piece.unitPrice === 'number' && Number.isFinite(piece.unitPrice) ? piece.unitPrice : paid;
      const listPrice = getOrderItemUnitListPrice(item as Parameters<typeof getOrderItemUnitListPrice>[0]);
      const unit = piece.lineQuantity > 1 ? ` (القطعة ${piece.unitIndex + 1} من ${piece.lineQuantity})` : '';
      return {
        key: pieceKey(piece.orderItemId, piece.unitIndex),
        piece,
        name: `${name}${unit}`,
        imageUrl: itemImage(item),
        details: itemDetails(item),
        price,
        listPrice: Math.max(listPrice, price),
      };
    });
}

export function orderCurrency(order: ReturnsOrder) {
  return order.returnFeeQuotes?.return?.currency || order.amounts?.total?.currency || 'SAR';
}

export interface Money {
  currency: string;
  split: SplitFinancials;
  settlement: ExchangeSettlement;
  cartTotal: number;
  hasReturn: boolean;
  hasExchange: boolean;
  replacing: boolean;
  returnCount: number;
  exchangeCount: number;
}

export function computeMoney(
  order: ReturnsOrder,
  chosen: Array<{ view: PieceView; state: PieceState }>,
  mode: ExchangeMode,
  cart: ExchangeCartLine[],
): Money {
  const currency = orderCurrency(order);
  const returnQuote = order.returnFeeQuotes?.return ?? buildReturnFeeQuote('return', currency, 1, 'sar');
  const exchangeQuote = order.returnFeeQuotes?.exchange ?? buildReturnFeeQuote('exchange', currency, 1, 'sar');
  const split = splitRequestFinancials({
    pieces: chosen.map(({ view, state }) => ({ type: state.type, price: view.price })),
    originalShipping: getOriginalShippingFee(order.amounts),
    returnProcessingFee: returnQuote.processingFee,
    exchangeProcessingFee: exchangeQuote.processingFee,
  });
  const returnCount = chosen.filter(({ state }) => state.type === 'return').length;
  const exchangeCount = chosen.length - returnCount;
  const cartTotal = cart.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  return {
    currency,
    split,
    settlement: planExchangeSettlement(split.couponAmount, cartTotal),
    cartTotal,
    hasReturn: returnCount > 0,
    hasExchange: exchangeCount > 0,
    replacing: exchangeCount > 0 && mode === 'order',
    returnCount,
    exchangeCount,
  };
}

const FEE_EXCEEDS_NOTE =
  'رسوم الشحن أكبر من المبلغ المدفوع للقطعة (بعد الخصم أو الكوبون المستخدم في الطلب)، لذلك لا يوجد مبلغ يُسترد.';
const FEE_EXCEEDS_COUPON_NOTE =
  'رسوم الشحن أكبر من المبلغ المدفوع للقطعة (بعد الخصم أو الكوبون المستخدم في الطلب)، لذلك لا يتبقى رصيد للكوبون.';

/** The exchange pieces' replacements as cart lines (one per piece, same variants merged). */
export function cartFromStates(chosen: Array<{ view: PieceView; state: PieceState }>): ExchangeCartLine[] {
  const lines: ExchangeCartLine[] = [];
  for (const { state } of chosen) {
    if (state.type !== 'exchange' || (state.how !== 'size' && state.how !== 'alt') || !state.pick) continue;
    const { pick } = state;
    const found = lines.find((line) => line.skuId === pick.sku.id);
    if (found) {
      found.quantity += 1;
      found.maxQuantity += 1;
      continue;
    }
    lines.push({
      productId: pick.productId,
      skuId: pick.sku.id,
      name: pick.name,
      variantName: pick.variantName,
      imageUrl: pick.imageUrl,
      unitPrice: pick.sku.price,
      quantity: 1,
      maxQuantity: 1,
    });
  }
  return lines;
}

export interface BarCalc {
  rows: BarRow[];
  label: string;
  sub?: string;
  amount: number;
  /** What the customer pays now through the WhatsApp link (0 if nothing). */
  pay: number;
}

const ar = (value: number) => `${value % 1 ? value.toFixed(2) : value} ر.س`;

/** The bottom bar's calculation (design v2), fed by the real split and settlement. */
export function buildBarCalc(money: Money): BarCalc {
  const { split, settlement, hasReturn, hasExchange, replacing, currency } = money;
  const count = money.returnCount + money.exchangeCount;
  const ordering = replacing && money.cartTotal > 0;
  const rows: BarRow[] = [
    {
      label: count > 2 ? 'قيمة قطعك' : count === 2 ? 'قيمة قطعتيك' : 'قيمة قطعتك',
      sign: '+',
      value: split.returnItemsTotal + split.exchangeItemsTotal,
    },
  ];
  if (split.originalShipping > 0) {
    rows.push({ label: 'شحن الطلب الأصلي', sign: '+', value: split.originalShipping, breakdown: ['يُضاف لأنكِ دفعتِه عند الشراء'] });
  }
  if (ordering) rows.push({ label: money.cartTotal > 0 && money.exchangeCount > 1 ? 'الفساتين الجديدة' : 'الفستان الجديد', sign: '−', value: money.cartTotal });

  // Each shipment costs Mleha one leg; the customer pays only the fee.
  const sar = currency.trim().toUpperCase() === 'SAR';
  // Paid shipping on the original order: say it is that shipment, so the fee reads clearly.
  const firstLeg =
    split.originalShipping > 0 ? `${ar(RETURN_SHIPMENT_LEG_FEE)} رسوم الشحنة المدفوعة التي وصلت إليكِ` : `${ar(RETURN_SHIPMENT_LEG_FEE)} للشحنة الأولى`;
  const legs = [firstLeg, `${ar(RETURN_SHIPMENT_LEG_FEE)} ${hasReturn ? 'لشحنة الاسترجاع' : 'لشحنة الاستبدال'}`];
  if (ordering) legs.push(`${ar(RETURN_SHIPMENT_LEG_FEE)} للشحنة الجديدة`);
  const was = legs.length * RETURN_SHIPMENT_LEG_FEE;
  const shared = sar && was - split.processingFee >= 0.01;
  const fee: BarRow = {
    label: 'رسوم الشحن',
    sign: '−',
    value: split.processingFee,
    was: shared ? was : undefined,
    breakdown: sar ? legs : undefined,
    note: shared ? 'تتكفل مليحة بجزء من رسوم الشحن' : undefined,
  };
  rows.push(fee);

  if (ordering && settlement.needsPayment) {
    return { rows, label: 'ستدفعين', sub: 'فرق السعر', amount: settlement.amountDue, pay: settlement.amountDue };
  }
  const coupon = hasExchange ? (ordering ? settlement.leftover : split.couponAmount) : 0;
  if (hasReturn) {
    if (split.refundAmount <= 0 && coupon <= 0) fee.note = FEE_EXCEEDS_NOTE;
    return {
      rows,
      label: split.refundAmount > 0 ? 'المبلغ المسترد' : coupon > 0 ? 'رصيد الكوبون' : 'لا مبلغ مستحق',
      sub: coupon > 0 && split.refundAmount > 0 ? `+ كوبون ${formatAmount(coupon, currency)}` : 'يُحدد نهائيًا بعد الفحص',
      amount: split.refundAmount > 0 ? split.refundAmount : coupon,
      pay: 0,
    };
  }
  if (coupon > 0) return { rows, label: 'رصيد الكوبون', sub: 'بعد الشحن', amount: coupon, pay: 0 };
  if (!ordering) fee.note = FEE_EXCEEDS_COUPON_NOTE;
  return { rows, label: 'لا مبلغ مستحق', amount: 0, pay: 0 };
}

function formatAmount(value: number, currency: string) {
  const code = currency.trim().toUpperCase() || 'SAR';
  return `${value.toFixed(2)} ${code === 'SAR' ? 'ر.س' : code}`;
}

/** Option value ids on an order line as Salla returns them (the variant the customer has). */
export function itemOptionValueIds(item: OrderItem | undefined): string[] {
  const options = (item as unknown as { options?: Array<{ value?: { id?: unknown } }> })?.options;
  return Array.isArray(options)
    ? options
        .map((option) => option?.value?.id)
        .filter((id) => id !== undefined && id !== null)
        .map(String)
    : [];
}
