import { mean, median, percentile } from '@/app/lib/analytics/stats';
import { RIYADH_OFFSET_MS } from '@/app/lib/order-prep/riyadh-time';
import { countryLabel, deviceLabel, GCC, INSTALLMENTS, paymentLabel, reasonLabel, sourceLabel } from './labels';
import type {
  AttentionRow, Better, BreakdownRow, CountRow, Fact, Format, InternationalReport, Kpi, KpiGroup, ProductRow, StageRow, StoreTotals, TrendPoint,
} from './types';

/** All KPI maths for the international analytics page. Pure: facts in, report out. */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const RETURNED = new Set(['restored', 'restoring']);
const LEFT = new Set(['shipped', 'delivering', 'delivered', 'restored', 'restoring']);
const DEAD_RETURNS = new Set(['cancelled', 'canceled', 'rejected']);
/** Placed but not yet on its way after this long needs a look; same for a parcel on the road. */
export const NOT_SHIPPED_DAYS = 4;
export const IN_TRANSIT_DAYS = 14;
/** An order younger than this may simply still be travelling. */
export const MATURE_DAYS = 14;

export const isCanceled = (fact: Fact) => fact.status === 'canceled';
/** A real sale: paid (or payable on delivery) and not cancelled. */
export const isValid = (fact: Fact) => !isCanceled(fact) && !fact.pendingPayment;
export const isReturned = (fact: Fact) => RETURNED.has(fact.status) || fact.returns.some((entry) => !DEAD_RETURNS.has(entry.status));
export const isDelivered = (fact: Fact) => fact.deliveredAt !== null || fact.status === 'delivered';
export const isShipped = (fact: Fact) => isDelivered(fact) || fact.shippedAt !== null || LEFT.has(fact.status);

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const pct = (part: number, whole: number): number | null => (whole > 0 ? (part / whole) * 100 : null);
const per = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);
const hours = (from: number | null, to: number | null): number | null => (from !== null && to !== null && to >= from ? (to - from) / HOUR : null);
const some = <T,>(list: Array<T | null>): T[] => list.filter((value): value is T => value !== null);

const placedToPacked = (f: Fact) => hours(f.placedAt, f.packedAt);
const packedToLabel = (f: Fact) => hours(f.packedAt, f.labelAt);
const placedToLabel = (f: Fact) => hours(f.placedAt, f.labelAt);
const labelToShipped = (f: Fact) => hours(f.labelAt, f.shippedAt);
/** Time with the carrier. Salla sometimes skips "shipped", so the waybill stands in for it. */
const transit = (f: Fact) => hours(f.shippedAt ?? f.labelAt, f.deliveredAt);
const placedToDelivered = (f: Fact) => hours(f.placedAt, f.deliveredAt);

type Values = Record<string, number | null>;

function measure(facts: Fact[], store: StoreTotals, days: number, nowMs: number): Values {
  const valid = facts.filter(isValid);
  const canceled = facts.filter(isCanceled);
  const n = valid.length;
  const revenue = sum(valid.map((f) => f.total));
  const units = sum(valid.flatMap((f) => f.items.map((item) => item.qty)));
  const refunded = sum(valid.map((f) => f.refunded));
  const shipping = sum(valid.map((f) => f.shipping));
  const domesticOrders = store.orders - n;
  const domesticRevenue = store.revenue - revenue;

  const byCountry = groupBy(valid, (f) => f.country);
  const countryRevenue = [...byCountry.values()].map((list) => sum(list.map((f) => f.total))).sort((a, b) => b - a);
  const gcc = valid.filter((f) => GCC.has(f.country));
  const rest = valid.filter((f) => !GCC.has(f.country));

  const known = valid.filter((f) => f.customer);
  const buyers = groupBy(known, (f) => f.customer as string);
  const firstTime = new Set(known.filter((f) => !f.returning).map((f) => f.customer));
  const affiliate = valid.filter((f) => f.source.toLowerCase() === 'affiliate');

  const delivered = some(valid.map(placedToDelivered));
  const transits = some(valid.map(transit));
  const labelled = some(valid.map(placedToLabel));
  const mature = valid.filter((f) => nowMs - f.placedAt >= MATURE_DAYS * DAY);

  const asked = facts.filter((f) => f.infoRequest?.sentAt);
  const answered = asked.filter((f) => f.infoRequest?.submittedAt);
  const products = groupBy(valid.flatMap((f) => f.items), (item) => item.key);
  const productRevenue = [...products.values()].map((list) => sum(list.map((item) => item.revenue))).sort((a, b) => b - a);

  return {
    orders: n,
    placed: facts.length,
    revenue,
    netRevenue: revenue - refunded,
    aov: per(revenue, n),
    medianOrder: median(valid.map((f) => f.total)),
    orderShare: pct(n, store.orders),
    revenueShare: pct(revenue, store.revenue),
    ordersPerDay: n / days,
    revenuePerDay: revenue / days,
    units,
    unitsPerOrder: per(units, n),
    multiItemPct: pct(valid.filter((f) => sum(f.items.map((item) => item.qty)) > 1).length, n),
    itemPrice: per(sum(valid.flatMap((f) => f.items.map((item) => item.revenue))), units),
    aovVsDomestic: domesticOrders > 0 && domesticRevenue > 0 && n > 0 ? (revenue / n / (domesticRevenue / domesticOrders) - 1) * 100 : null,
    shippingCollected: shipping,
    shippingPerOrder: per(shipping, n),
    shippingShare: pct(shipping, revenue),
    freeShippingPct: pct(valid.filter((f) => f.shipping <= 0).length, n),
    discounts: sum(valid.map((f) => f.discount)),
    discountedPct: pct(valid.filter((f) => f.discount > 0).length, n),
    tax: sum(valid.map((f) => f.tax)),
    taxedPct: pct(valid.filter((f) => f.tax > 0).length, n),
    foreignCurrencyPct: pct(valid.filter((f) => f.currency !== 'SAR').length, n),

    countries: byCountry.size,
    topCountryShare: pct(countryRevenue[0] ?? 0, revenue),
    top3Share: pct(sum(countryRevenue.slice(0, 3)), revenue),
    gccShare: pct(sum(gcc.map((f) => f.total)), revenue),
    gccAov: per(sum(gcc.map((f) => f.total)), gcc.length),
    restAov: per(sum(rest.map((f) => f.total)), rest.length),
    gccDelivery: median(some(gcc.map(placedToDelivered))),
    restDelivery: median(some(rest.map(placedToDelivered))),
    cities: new Set(valid.map((f) => `${f.country}|${f.city}`)).size,

    customers: buyers.size,
    newCustomers: firstTime.size,
    returningPct: pct(known.filter((f) => f.returning).length, known.length),
    returningRevenuePct: pct(sum(known.filter((f) => f.returning).map((f) => f.total)), revenue),
    ordersPerCustomer: per(known.length, buyers.size),
    revenuePerCustomer: per(sum(known.map((f) => f.total)), buyers.size),
    repeatInPeriodPct: pct([...buyers.values()].filter((list) => list.length > 1).length, buyers.size),
    newAov: mean(known.filter((f) => !f.returning).map((f) => f.total)),
    returningAov: mean(known.filter((f) => f.returning).map((f) => f.total)),

    affiliatePct: pct(affiliate.length, n),
    affiliateRevenue: sum(affiliate.map((f) => f.total)),
    affiliateAov: per(sum(affiliate.map((f) => f.total)), affiliate.length),
    directPct: pct(valid.filter((f) => !f.source.trim()).length, n),
    installmentPct: pct(valid.filter((f) => INSTALLMENTS.has(f.payment)).length, n),
    mobilePct: pct(valid.filter((f) => f.device.startsWith('mobile')).length, n),
    freeOrders: valid.filter((f) => f.payment === 'free').length,

    products: products.size,
    unitsPerProduct: per(units, products.size),
    top10Share: pct(sum(productRevenue.slice(0, 10)), sum(productRevenue)),
    weight: sum(some(valid.map((f) => f.weightKg))),
    weightPerOrder: mean(some(valid.map((f) => f.weightKg))),

    deliveryMedian: median(delivered),
    deliveryP90: percentile(delivered, 0.9),
    transitMedian: median(transits),
    transitP90: percentile(transits, 0.9),
    packMedian: median(some(valid.map(placedToPacked))),
    labelMedian: median(labelled),
    label24Pct: pct(labelled.filter((h) => h <= 24).length, labelled.length),
    label48Pct: pct(labelled.filter((h) => h <= 48).length, labelled.length),
    within7Pct: pct(delivered.filter((h) => h <= 7 * 24).length, delivered.length),
    within10Pct: pct(delivered.filter((h) => h <= 10 * 24).length, delivered.length),
    within14Pct: pct(delivered.filter((h) => h <= 14 * 24).length, delivered.length),
    deliveredPct: pct(mature.filter(isDelivered).length, mature.length),
    inTransit: valid.filter((f) => isShipped(f) && !isDelivered(f) && !RETURNED.has(f.status)).length,
    notShipped: valid.filter((f) => !isShipped(f)).length,

    missingPct: pct(facts.filter((f) => f.missing.length > 0).length, facts.length),
    missingName: pct(facts.filter((f) => f.missing.includes('name')).length, facts.length),
    missingDistrict: pct(facts.filter((f) => f.missing.includes('district')).length, facts.length),
    missingStreet: pct(facts.filter((f) => f.missing.includes('street')).length, facts.length),
    infoSent: asked.length,
    infoAnsweredPct: pct(answered.length, asked.length),
    infoAnswerHours: median(some(answered.map((f) => hours(f.infoRequest?.sentAt ?? null, f.infoRequest?.submittedAt ?? null)))),
    infoWaiting: facts.filter((f) => f.infoRequest?.holdActive && !isCanceled(f)).length,
    approvedAsIs: facts.filter((f) => f.approvedAsIs).length,
    doNotShip: facts.filter((f) => f.doNotShip).length,
    shippingProblems: valid.filter((f) => f.shippingProblem).length,

    canceled: canceled.length,
    cancelPct: pct(canceled.length, facts.length),
    canceledValue: sum(canceled.map((f) => f.total)),
    domesticCancelPct: pct(store.canceled - canceled.length, store.placed - facts.length),
    returned: valid.filter(isReturned).length,
    returnPct: pct(valid.filter(isReturned).length, n),
    returnRequests: valid.filter((f) => f.returns.some((r) => r.type === 'return' && !DEAD_RETURNS.has(r.status))).length,
    exchangeRequests: valid.filter((f) => f.returns.some((r) => r.type === 'exchange' && !DEAD_RETURNS.has(r.status))).length,
    refunded,
    refundPct: pct(refunded, revenue),
    complaints: sum(valid.map((f) => f.complaints)),
    carrierIssues: sum(valid.map((f) => f.carrierIssues)),
  };
}

type Definition = [key: string, label: string, format: Format, better: Better, hint?: string];

const DEFINITIONS: Record<KpiGroup, Definition[]> = {
  headline: [
    ['revenue', 'المبيعات الدولية', 'sar', 'up', 'إجمالي الطلبات غير الملغاة شامل الشحن، محوّلة إلى الريال بسعر الصرف المسجل على كل طلب'],
    ['orders', 'الطلبات', 'int', 'up', 'بدون الملغاة وغير المدفوعة'],
    ['aov', 'متوسط قيمة الطلب', 'sar', 'up'],
    ['revenueShare', 'حصتها من مبيعات المتجر', 'pct', 'up'],
    ['deliveryMedian', 'من الطلب حتى التسليم', 'hours', 'down', 'الوسيط: نصف الطلبات المسلّمة وصلت أسرع من هذا'],
    ['returningPct', 'طلبات من عميلات سابقات', 'pct', 'up', 'طلبات عميلات لهن طلب أقدم في المتجر'],
    ['cancelPct', 'نسبة الإلغاء', 'pct', 'down'],
    ['returnPct', 'نسبة الإرجاع والاستبدال', 'pct', 'down', 'طلبات مسترجعة في سلة أو عليها طلب إرجاع/استبدال قائم'],
  ],
  sales: [
    ['netRevenue', 'صافي المبيعات بعد المسترجع', 'sar', 'up'],
    ['revenuePerDay', 'المبيعات في اليوم', 'sar', 'up'],
    ['ordersPerDay', 'الطلبات في اليوم', 'dec', 'up'],
    ['orderShare', 'حصتها من طلبات المتجر', 'pct', 'up'],
    ['aovVsDomestic', 'قيمة الطلب مقارنة بالسعودية', 'pct', 'none', 'موجب يعني أن الطلب الدولي أعلى قيمة من طلب داخل السعودية'],
    ['medianOrder', 'وسيط قيمة الطلب', 'sar', 'up'],
    ['units', 'القطع المباعة', 'int', 'up'],
    ['unitsPerOrder', 'قطع في الطلب', 'dec', 'up'],
    ['multiItemPct', 'طلبات بأكثر من قطعة', 'pct', 'up'],
    ['itemPrice', 'متوسط سعر القطعة', 'sar', 'none'],
    ['shippingCollected', 'رسوم الشحن المحصّلة', 'sar', 'none', 'ما دفعته العميلات، وليس تكلفة شركة الشحن'],
    ['shippingPerOrder', 'رسوم الشحن للطلب', 'sar', 'none'],
    ['shippingShare', 'الشحن من قيمة المبيعات', 'pct', 'none'],
    ['freeShippingPct', 'طلبات بشحن مجاني', 'pct', 'none'],
    ['discounts', 'الخصومات', 'sar', 'none'],
    ['discountedPct', 'طلبات عليها خصم', 'pct', 'none'],
    ['tax', 'الضريبة المحصّلة', 'sar', 'none'],
    ['taxedPct', 'طلبات عليها ضريبة', 'pct', 'none', 'كم طلباً دولياً حُسبت عليه ضريبة القيمة المضافة'],
    ['foreignCurrencyPct', 'طلبات بعملة غير الريال', 'pct', 'none'],
    ['freeOrders', 'طلبات مدفوعة بالكامل بكوبون', 'int', 'none', 'غالباً طلبات استبدال'],
  ],
  markets: [
    ['countries', 'دول وصلنا إليها', 'int', 'up'],
    ['cities', 'مدن', 'int', 'up'],
    ['topCountryShare', 'حصة أكبر دولة', 'pct', 'none', 'كلما ارتفعت زاد الاعتماد على سوق واحد'],
    ['top3Share', 'حصة أكبر 3 دول', 'pct', 'none'],
    ['gccShare', 'حصة دول الخليج', 'pct', 'none', 'الإمارات وقطر والكويت وعُمان والبحرين'],
    ['gccAov', 'قيمة الطلب: الخليج', 'sar', 'up'],
    ['restAov', 'قيمة الطلب: بقية العالم', 'sar', 'up'],
    ['gccDelivery', 'التسليم: الخليج', 'hours', 'down'],
    ['restDelivery', 'التسليم: بقية العالم', 'hours', 'down'],
  ],
  customers: [
    ['customers', 'العميلات', 'int', 'up'],
    ['newCustomers', 'عميلات جديدات', 'int', 'up', 'أول طلب لهن في المتجر'],
    ['returningRevenuePct', 'مبيعات العميلات السابقات', 'pct', 'up'],
    ['repeatInPeriodPct', 'اشترين أكثر من مرة في الفترة', 'pct', 'up'],
    ['ordersPerCustomer', 'طلبات لكل عميلة', 'dec', 'up'],
    ['revenuePerCustomer', 'مبيعات لكل عميلة', 'sar', 'up'],
    ['newAov', 'قيمة طلب العميلة الجديدة', 'sar', 'up'],
    ['returningAov', 'قيمة طلب العميلة السابقة', 'sar', 'up'],
  ],
  marketing: [
    ['affiliatePct', 'طلبات التسويق بالعمولة', 'pct', 'none'],
    ['affiliateRevenue', 'مبيعات التسويق بالعمولة', 'sar', 'up'],
    ['affiliateAov', 'قيمة طلب التسويق بالعمولة', 'sar', 'up'],
    ['directPct', 'طلبات بلا مصدر معروف', 'pct', 'none', 'دخول مباشر أو رابط بلا وسوم تتبع'],
    ['installmentPct', 'دفع بالتقسيط', 'pct', 'none', 'تمارا وتابي'],
    ['mobilePct', 'طلبات من الجوال', 'pct', 'none'],
  ],
  products: [
    ['products', 'منتجات مختلفة بيعت', 'int', 'up'],
    ['unitsPerProduct', 'قطع لكل منتج', 'dec', 'none'],
    ['top10Share', 'حصة أعلى 10 منتجات', 'pct', 'none'],
    ['weight', 'الوزن المشحون', 'kg', 'none', 'حسب الوزن المسجل في سلة'],
    ['weightPerOrder', 'وزن الطلب', 'kg', 'none'],
  ],
  delivery: [
    ['deliveryP90', '90% وصلت خلال', 'hours', 'down', 'من الطلب حتى التسليم'],
    ['transitMedian', 'مدة شركة الشحن', 'hours', 'down', 'وسيط الوقت من خروج الشحنة حتى التسليم'],
    ['transitP90', 'مدة شركة الشحن لـ 90%', 'hours', 'down'],
    ['packMedian', 'من الطلب حتى التجهيز', 'hours', 'down'],
    ['labelMedian', 'من الطلب حتى البوليصة', 'hours', 'down'],
    ['label24Pct', 'بوليصة خلال 24 ساعة', 'pct', 'up'],
    ['label48Pct', 'بوليصة خلال 48 ساعة', 'pct', 'up'],
    ['within7Pct', 'وصلت خلال 7 أيام', 'pct', 'up', 'من الطلبات المسلّمة'],
    ['within10Pct', 'وصلت خلال 10 أيام', 'pct', 'up', 'من الطلبات المسلّمة'],
    ['within14Pct', 'وصلت خلال 14 يوماً', 'pct', 'up', 'من الطلبات المسلّمة'],
    ['deliveredPct', 'سُلّم من الطلبات القديمة', 'pct', 'up', `طلبات مضى عليها ${MATURE_DAYS} يوماً أو أكثر`],
    ['inTransit', 'في الطريق الآن', 'int', 'none'],
    ['notShipped', 'لم تُشحن بعد', 'int', 'down'],
    ['shippingProblems', 'تعذر إصدار بوليصتها', 'int', 'down'],
    ['carrierIssues', 'مشاكل شحن مسجلة', 'int', 'down'],
  ],
  quality: [
    ['missingPct', 'طلبات بياناتها ناقصة', 'pct', 'down', 'حسب بيانات الطلب الحالية في سلة، بعد أي استكمال'],
    ['missingName', 'الاسم غير ثلاثي', 'pct', 'down'],
    ['missingDistrict', 'الحي ناقص', 'pct', 'down'],
    ['missingStreet', 'الشارع ناقص', 'pct', 'down'],
    ['infoSent', 'أُرسل لهن رابط الاستكمال', 'int', 'none'],
    ['infoAnsweredPct', 'استكملن البيانات', 'pct', 'up'],
    ['infoAnswerHours', 'وقت رد العميلة', 'hours', 'down', 'وسيط الوقت من إرسال الرابط حتى تعبئته'],
    ['infoWaiting', 'موقوفة بانتظار البيانات', 'int', 'down'],
    ['approvedAsIs', 'شُحنت كما هي بموافقة', 'int', 'none'],
    ['doNotShip', 'موقوفة عن الشحن', 'int', 'down'],
  ],
  returns: [
    ['canceled', 'طلبات ملغاة', 'int', 'down'],
    ['canceledValue', 'قيمة الملغي', 'sar', 'down'],
    ['domesticCancelPct', 'الإلغاء داخل السعودية', 'pct', 'none', 'للمقارنة'],
    ['returned', 'طلبات مرتجعة', 'int', 'down'],
    ['returnRequests', 'طلبات إرجاع', 'int', 'down'],
    ['exchangeRequests', 'طلبات استبدال', 'int', 'down'],
    ['refunded', 'قيمة القطع المسترجعة', 'sar', 'down'],
    ['refundPct', 'المسترجع من المبيعات', 'pct', 'down'],
    ['complaints', 'شكاوى', 'int', 'down'],
  ],
};

/** Counts of what is open right now: comparing them with a finished period means nothing. */
const LIVE = new Set(['inTransit', 'notShipped', 'infoWaiting', 'doNotShip', 'shippingProblems', 'deliveredPct']);

function groupBy<T>(list: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of list) {
    const key = keyOf(item);
    const bucket = map.get(key);
    if (bucket) bucket.push(item);
    else map.set(key, [item]);
  }
  return map;
}

export function breakdown(
  facts: Fact[],
  previous: Fact[] | null,
  keyOf: (fact: Fact) => string,
  labelOf: (key: string) => string = (key) => key,
  nowMs: number = Date.now(),
): BreakdownRow[] {
  const before = previous ? groupBy(previous.filter(isValid), keyOf) : null;
  const total = sum(facts.filter(isValid).map((f) => f.total));
  return [...groupBy(facts, keyOf)]
    .map(([key, list]) => {
      const valid = list.filter(isValid);
      const revenue = sum(valid.map((f) => f.total));
      const known = valid.filter((f) => f.customer);
      const mature = valid.filter((f) => nowMs - f.placedAt >= MATURE_DAYS * DAY);
      const transits = some(valid.map(transit));
      const earlier = before?.get(key) ?? [];
      return {
        key,
        label: labelOf(key),
        orders: valid.length,
        previousOrders: before ? earlier.length : null,
        revenue,
        previousRevenue: before ? sum(earlier.map((f) => f.total)) : null,
        share: pct(revenue, total) ?? 0,
        aov: per(revenue, valid.length),
        shippingPerOrder: per(sum(valid.map((f) => f.shipping)), valid.length),
        newCustomerPct: pct(known.filter((f) => !f.returning).length, known.length),
        cancelPct: pct(list.filter(isCanceled).length, list.length),
        returnPct: pct(valid.filter(isReturned).length, valid.length),
        deliveredPct: pct(mature.filter(isDelivered).length, mature.length),
        deliveryMedianHours: median(some(valid.map(placedToDelivered))),
        transitMedianHours: median(transits),
        transitP90Hours: percentile(transits, 0.9),
        missingInfoPct: pct(list.filter((f) => f.missing.length > 0).length, list.length),
      };
    })
    .sort((a, b) => b.revenue - a.revenue || b.orders - a.orders);
}

const riyadh = (ms: number) => new Date(ms + RIYADH_OFFSET_MS);
const dayMonth = (ms: number) => `${riyadh(ms).getUTCDate()}/${riyadh(ms).getUTCMonth() + 1}`;

export function buildTrend(facts: Fact[], from: number, to: number, granularity: 'day' | 'week' | 'month'): TrendPoint[] {
  const starts: number[] = [];
  if (granularity === 'month') {
    const first = riyadh(from);
    for (let i = 0; ; i++) {
      const start = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i, 1) - RIYADH_OFFSET_MS;
      if (start >= to) break;
      starts.push(start);
    }
  } else {
    for (let start = from; start < to; start += (granularity === 'week' ? 7 : 1) * DAY) starts.push(start);
  }
  return starts.map((start, index) => {
    const end = starts[index + 1] ?? Infinity;
    const list = facts.filter((f) => isValid(f) && f.placedAt >= start && f.placedAt < end);
    const revenue = sum(list.map((f) => f.total));
    const month = riyadh(start);
    return {
      label: granularity === 'month' ? `${month.getUTCMonth() + 1}/${String(month.getUTCFullYear()).slice(2)}` : dayMonth(start),
      orders: list.length,
      revenue,
      aov: per(revenue, list.length),
      deliveryHours: median(some(list.map(placedToDelivered))),
    };
  });
}

function buckets(values: number[], limits: Array<[string, number]>): CountRow[] {
  let low = -Infinity;
  return limits.map(([label, high]) => {
    const count = values.filter((value) => value > low && value <= high).length;
    low = high;
    return { key: label, label, count };
  });
}

function attentionOf(facts: Fact[], nowMs: number) {
  const rows: AttentionRow[] = [];
  for (const fact of facts) {
    if (!isValid(fact) || isDelivered(fact) || RETURNED.has(fact.status)) continue;
    const row = (reason: string, since: number): AttentionRow => ({
      orderId: fact.orderId,
      orderNumber: fact.orderNumber,
      country: countryLabel(fact.country),
      courier: fact.courier,
      status: fact.statusName,
      reason,
      days: Math.floor((nowMs - since) / DAY),
      value: fact.total,
    });
    if (isShipped(fact)) {
      const since = fact.shippedAt ?? fact.labelAt ?? fact.placedAt;
      if (nowMs - since > IN_TRANSIT_DAYS * DAY) rows.push(row(`في الطريق منذ أكثر من ${IN_TRANSIT_DAYS} يوماً`, since));
    } else if (nowMs - fact.placedAt > NOT_SHIPPED_DAYS * DAY) {
      const reason = fact.doNotShip
        ? 'موقوف عن الشحن'
        : fact.infoRequest?.holdActive
          ? 'بانتظار بيانات العميلة'
          : fact.shippingProblem
            ? 'تعذر إصدار البوليصة'
            : fact.labelAt
              ? 'له بوليصة ولم يتحرك'
              : fact.packedAt
                ? 'جُهّز بلا بوليصة'
                : 'لم يُجهّز';
      rows.push(row(reason, fact.placedAt));
    }
  }
  rows.sort((a, b) => b.days - a.days);
  return { total: rows.length, rows: rows.slice(0, 100) };
}

/** Small samples swing wildly; below this, no claim is made about a group. */
const MIN_SAMPLE = 8;

function insightsOf(now: Values, before: Values | null, countries: BreakdownRow[], couriers: BreakdownRow[], attention: number): InternationalReport['insights'] {
  const out: InternationalReport['insights'] = [];
  const round = (value: number) => Math.round(value).toLocaleString('en-US');
  if (attention > 0) out.push({ tone: 'warn', text: `${attention === 1 ? 'طلب واحد متأخر يحتاج' : 'طلبات متأخرة تحتاج'} متابعة${attention === 1 ? '' : ` (${attention})`}. القائمة في تبويب الشحن والتوصيل.` });
  if (before && now.revenue !== null && before.revenue) {
    const change = (now.revenue / before.revenue - 1) * 100;
    if (Math.abs(change) >= 5) {
      const mover = [...countries]
        .filter((row) => row.previousRevenue !== null)
        .sort((a, b) => (b.revenue - (b.previousRevenue ?? 0) - (a.revenue - (a.previousRevenue ?? 0))) * Math.sign(change))[0];
      out.push({
        tone: change > 0 ? 'good' : 'warn',
        text: `المبيعات ${change > 0 ? 'ارتفعت' : 'انخفضت'} ${round(Math.abs(change))}% عن الفترة السابقة${mover ? `، وأكبر تأثير من ${mover.label}` : ''}.`,
      });
    }
  }
  const timed = couriers.filter((row) => row.orders >= MIN_SAMPLE && row.transitMedianHours !== null);
  if (timed.length >= 2) {
    const sorted = [...timed].sort((a, b) => (a.transitMedianHours ?? 0) - (b.transitMedianHours ?? 0));
    const [fast, slow] = [sorted[0], sorted[sorted.length - 1]];
    const gap = ((slow.transitMedianHours ?? 0) - (fast.transitMedianHours ?? 0)) / 24;
    if (gap >= 1) out.push({ tone: 'info', text: `${slow.label} أبطأ من ${fast.label} بنحو ${gap.toFixed(1)} يوم في التوصيل (الوسيط، وقد تختلف الدول بينهما).` });
  }
  const cancelling = countries.filter((row) => row.orders >= MIN_SAMPLE && (row.cancelPct ?? 0) >= 2 * (now.cancelPct ?? 0) && (row.cancelPct ?? 0) >= 8)[0];
  if (cancelling) out.push({ tone: 'warn', text: `الإلغاء في ${cancelling.label} ${round(cancelling.cancelPct ?? 0)}%، أي ضعف المعدل أو أكثر.` });
  if ((now.taxedPct ?? 0) > 0 && (now.orders ?? 0) >= MIN_SAMPLE) {
    out.push({ tone: 'info', text: `${round(now.taxedPct ?? 0)}% من الطلبات الدولية حُسبت عليها ضريبة، بمجموع ${round(now.tax ?? 0)} ريال.` });
  }
  if ((now.topCountryShare ?? 0) >= 50 && countries.length > 1) {
    out.push({ tone: 'info', text: `${countries[0].label} وحدها ${round(now.topCountryShare ?? 0)}% من المبيعات الدولية.` });
  }
  return out.slice(0, 5);
}

export type ReportInput = {
  facts: Fact[];
  store: StoreTotals;
  previousStore: StoreTotals | null;
  period: { from: Date; to: Date; label: string; days: number };
  previous: { from: Date; to: Date; label: string } | null;
  country?: string | null;
  courier?: string | null;
  generatedAt?: number;
  nowMs?: number;
};

export function factsInScope(input: Pick<ReportInput, 'facts' | 'period' | 'country' | 'courier'>): Fact[] {
  const [from, to] = [input.period.from.getTime(), input.period.to.getTime()];
  return input.facts.filter(
    (f) => f.placedAt >= from && f.placedAt < to && (!input.country || f.country === input.country) && (!input.courier || f.courier === input.courier),
  );
}

export function buildReport(input: ReportInput): InternationalReport {
  const nowMs = input.nowMs ?? Date.now();
  const { period, previous } = input;
  const facts = factsInScope(input);
  const earlier = previous ? factsInScope({ ...input, period: { ...previous, days: period.days } }) : null;
  const all = factsInScope({ facts: input.facts, period });
  const valid = facts.filter(isValid);

  const now = measure(facts, input.store, period.days, nowMs);
  const before = earlier && input.previousStore ? measure(earlier, input.previousStore, period.days, nowMs) : null;
  const kpis = Object.fromEntries(
    (Object.entries(DEFINITIONS) as Array<[KpiGroup, Definition[]]>).map(([group, list]) => [
      group,
      list.map(([key, label, format, better, hint]): Kpi => ({
        key, label, format, better, hint,
        value: now[key] ?? null,
        previous: LIVE.has(key) ? null : before?.[key] ?? null,
      })),
    ]),
  ) as Record<KpiGroup, Kpi[]>;

  const table = (keyOf: (fact: Fact) => string, labelOf?: (key: string) => string) => breakdown(facts, earlier, keyOf, labelOf, nowMs);
  const countries = table((f) => f.country, countryLabel);
  const couriers = table((f) => f.courier);
  const attention = attentionOf(facts, nowMs);
  const granularity = period.days <= 31 ? 'day' : period.days <= 120 ? 'week' : 'month';

  const products: ProductRow[] = [...groupBy(valid.flatMap((f) => f.items.map((item) => ({ ...item, orderId: f.orderId, country: f.country }))), (item) => item.key)]
    .map(([key, list]) => {
      const units = [...groupBy(list, (item) => item.country)].map(([country, rows]) => ({ country, qty: sum(rows.map((row) => row.qty)) })).sort((a, b) => b.qty - a.qty);
      const last = list[list.length - 1];
      return {
        key, sku: last.sku, name: last.name,
        units: sum(list.map((item) => item.qty)),
        orders: new Set(list.map((item) => item.orderId)).size,
        revenue: sum(list.map((item) => item.revenue)),
        countries: units.length,
        topCountry: countryLabel(units[0].country),
      };
    })
    .sort((a, b) => b.units - a.units || b.revenue - a.revenue)
    .slice(0, 25);

  const stage = (key: string, label: string, of: (fact: Fact) => number | null): StageRow => {
    const values = some(valid.map(of));
    return { key, label, count: values.length, medianHours: median(values), p90Hours: percentile(values, 0.9) };
  };
  const heatmap = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const fact of valid) {
    const at = riyadh(fact.placedAt);
    heatmap[at.getUTCDay()][at.getUTCHours()]++;
  }
  // A later step proves the earlier ones, even when their own record is missing.
  const shipped = valid.filter(isShipped).length;
  const labelled = valid.filter((f) => isShipped(f) || f.labelAt !== null).length;
  const packed = valid.filter((f) => isShipped(f) || f.labelAt !== null || f.packedAt !== null).length;
  const counts = (list: string[], labelOf: (key: string) => string = (key) => key): CountRow[] =>
    [...groupBy(list, (key) => key)].map(([key, rows]) => ({ key, label: labelOf(key), count: rows.length })).sort((a, b) => b.count - a.count);
  const sizes = [...groupBy(valid.flatMap((f) => f.sizes), (entry) => entry.size)]
    .map(([size, list]) => ({ key: size, label: size, count: sum(list.map((entry) => entry.qty)) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);
  const options = (list: BreakdownRow[]) => list.map(({ key, label }) => ({ key, label }));

  return {
    generatedAt: new Date(input.generatedAt ?? nowMs).toISOString(),
    period: { label: period.label, from: period.from.toISOString(), to: period.to.toISOString(), days: period.days },
    previous: previous ? { label: previous.label, from: previous.from.toISOString(), to: previous.to.toISOString() } : null,
    granularity,
    filters: {
      countries: options(breakdown(all, null, (f) => f.country, countryLabel)),
      couriers: options(breakdown(all, null, (f) => f.courier)),
    },
    kpis,
    insights: insightsOf(now, before, countries, couriers, attention.total),
    trend: buildTrend(facts, period.from.getTime(), period.to.getTime(), granularity),
    funnel: [
      { key: 'placed', label: 'طُلبت', count: facts.length },
      { key: 'valid', label: 'مؤكدة (غير ملغاة)', count: valid.length },
      { key: 'packed', label: 'جُهّزت', count: packed },
      { key: 'label', label: 'صدرت بوليصتها', count: labelled },
      { key: 'shipped', label: 'خرجت مع شركة الشحن', count: shipped },
      { key: 'delivered', label: 'سُلّمت', count: valid.filter(isDelivered).length },
    ],
    stages: [
      stage('pack', 'من الطلب حتى التجهيز', placedToPacked),
      stage('label', 'من التجهيز حتى البوليصة', packedToLabel),
      stage('handover', 'من البوليصة حتى خروج الشحنة', labelToShipped),
      stage('transit', 'مع شركة الشحن حتى التسليم', transit),
      stage('total', 'المدة كاملة', placedToDelivered),
    ],
    countries,
    cities: table((f) => `${f.city}|${f.country}`, (key) => {
      const [city, country] = key.split('|');
      return `${city}، ${countryLabel(country)}`;
    }).slice(0, 20),
    currencies: table((f) => f.currency),
    couriers,
    sources: table((f) => sourceLabel(f.source)),
    campaigns: table((f) => (f.source.toLowerCase() === 'affiliate' && f.campaign ? f.campaign : '')).filter((row) => row.key).slice(0, 15),
    payments: table((f) => f.payment, paymentLabel),
    devices: table((f) => f.device, deviceLabel),
    statuses: counts(facts.map((f) => f.statusName || f.status || 'غير محدد')),
    products,
    sizes,
    valueBuckets: buckets(valid.map((f) => f.total), [
      ['حتى 200', 200], ['201 إلى 400', 400], ['401 إلى 600', 600], ['601 إلى 1000', 1000], ['أكثر من 1000', Infinity],
    ]),
    deliveryBuckets: buckets(some(valid.map(placedToDelivered)).map((h) => h / 24), [
      ['حتى 3', 3], ['4 إلى 5', 5], ['6 إلى 7', 7], ['8 إلى 10', 10], ['11 إلى 14', 14], ['أكثر من 14', Infinity],
    ]),
    returnReasons: counts(valid.flatMap((f) => f.returns.filter((entry) => !DEAD_RETURNS.has(entry.status)).map((entry) => entry.reason)), reasonLabel),
    heatmap,
    attention,
  };
}

/** One line per order for Excel. No names, phones or addresses. */
export function factsToCsv(facts: Fact[]): string {
  const iso = (ms: number | null) => (ms === null ? '' : riyadh(ms).toISOString().slice(0, 16).replace('T', ' '));
  // A leading =, +, - or @ would run as a formula in Excel.
  const cell = (value: string | number) => {
    if (typeof value === 'number') return String(Math.round(value * 100) / 100);
    const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const header = [
    'رقم الطلب', 'تاريخ الطلب', 'الدولة', 'المدينة', 'الحالة', 'العملة', 'الإجمالي (ريال)', 'الشحن (ريال)', 'الضريبة (ريال)', 'الخصم (ريال)', 'المسترجع (ريال)',
    'القطع', 'الدفع', 'المصدر', 'الحملة', 'الجهاز', 'عميلة سابقة', 'شركة الشحن', 'التجهيز', 'البوليصة', 'خروج الشحنة', 'التسليم', 'بيانات ناقصة', 'مرتجع',
  ];
  const lines = facts.map((f) => [
    f.orderNumber, iso(f.placedAt), countryLabel(f.country), f.city, f.statusName, f.currency, f.total, f.shipping, f.tax, f.discount, f.refunded,
    sum(f.items.map((item) => item.qty)), paymentLabel(f.payment), sourceLabel(f.source), f.campaign, deviceLabel(f.device), f.returning ? 'نعم' : 'لا', f.courier,
    iso(f.packedAt), iso(f.labelAt), iso(f.shippedAt), iso(f.deliveredAt), f.missing.length > 0 ? 'نعم' : 'لا', isReturned(f) ? 'نعم' : 'لا',
  ]);
  return `\uFEFF${[header, ...lines].map((line) => line.map(cell).join(',')).join('\r\n')}`;
}
