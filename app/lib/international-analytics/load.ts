import { prisma } from '@/lib/prisma';
import { detectInternationalOrder } from '@/app/lib/order-destination';
import { extractShippingInfo, findMissingFields } from '@/app/lib/shipping-info/rules';
import { cityLabel, countryKey, courierLabel } from './labels';
import type { Fact, StoreTotals } from './types';

/**
 * Loads international orders for the analytics page as flat facts. Customer
 * names and addresses are only used here (to tell whether they are complete)
 * and never leave this file.
 */

const MERCHANT_ID = process.env.NEXT_PUBLIC_MERCHANT_ID || '1696031053';

/** Plain columns pick the candidates, so Saudi orders' payloads are never decompressed. */
const SAUDI = 'سعودي|saudi|^\\s*(sa|sau|ksa)\\s*$';
const INTERNATIONAL_COURIERS = 'dhl|aramex|أرامكس|تريك|دولي';

type OrderRow = {
  orderId: string;
  orderNumber: string | null;
  referenceId: string | null;
  placedAt: Date;
  statusSlug: string | null;
  statusName: string | null;
  isPendingPayment: boolean | null;
  currency: string | null;
  rate: number | null;
  total: number | null;
  shipping: number | null;
  tax: number | null;
  discount: number | null;
  refunded: number | null;
  paymentMethod: string | null;
  campaignSource: string | null;
  campaignName: string | null;
  customerId: string | null;
  raw: Record<string, any>;
};

const ms = (value: Date | null | undefined) => (value ? value.getTime() : null);
const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

async function loadOrders(from: Date, to: Date): Promise<OrderRow[]> {
  return prisma.$queryRaw<OrderRow[]>`
    WITH period AS MATERIALIZED (
      SELECT o.id, o."orderId", o.currency, o."customerCountry"
      FROM "SallaOrder" o
      WHERE o."merchantId" = ${MERCHANT_ID} AND o."placedAt" >= ${from} AND o."placedAt" < ${to}
    ), candidate AS MATERIALIZED (
      SELECT id FROM period WHERE currency <> 'SAR' OR coalesce("customerCountry", '') !~* ${SAUDI}
      UNION
      SELECT p.id FROM period p JOIN "ShippingTask" t ON t."merchantId" = ${MERCHANT_ID} AND t."orderId" = p."orderId" AND t.method = 'international'
      UNION
      SELECT p.id FROM period p JOIN "SallaShipment" s ON s."merchantId" = ${MERCHANT_ID} AND s."orderId" = p."orderId" AND s."courierName" ~* ${INTERNATIONAL_COURIERS}
    ), opened AS MATERIALIZED (
      -- "|| '{}'" stores the payload decompressed, so each field below doesn't decompress it again.
      SELECT o.id, o."rawOrder" || '{}'::jsonb AS r FROM "SallaOrder" o JOIN candidate c ON c.id = o.id
    )
    SELECT o."orderId", o."orderNumber", o."referenceId", o."placedAt", o."statusSlug", o."statusName", o."isPendingPayment", o.currency,
      CASE WHEN r->'exchange_rate'->>'rate' ~ '^[0-9]+([.][0-9]+)?$' THEN (r->'exchange_rate'->>'rate')::float END AS rate,
      o."totalAmount"::float AS total, o."shippingAmount"::float AS shipping, o."taxAmount"::float AS tax,
      o."discountTotal"::float AS discount, o."refundedItemsTotal"::float AS refunded,
      o."paymentMethod", o."campaignSource", o."campaignName", o."customerId",
      jsonb_build_object(
        'shipping', jsonb_build_object('address', r->'shipping'->'address', 'receiver', r->'shipping'->'receiver', 'company', r->'shipping'->'company'),
        'shipments', jsonb_build_array(jsonb_build_object(
          'ship_to', r->'shipments'->0->'ship_to', 'is_international', r->'shipments'->0->'is_international', 'total_weight', r->'shipments'->0->'total_weight')),
        'customer', jsonb_build_object('full_name', r->'customer'->'full_name', 'first_name', r->'customer'->'first_name',
          'last_name', r->'customer'->'last_name', 'country', r->'customer'->'country'),
        'device', r->'source_details'->'device',
        'items', (SELECT jsonb_agg(jsonb_build_object('quantity', i->'quantity', 'options', i->'options'))
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r->'items') = 'array' THEN r->'items' ELSE '[]'::jsonb END) i)
      ) AS raw
    FROM opened JOIN "SallaOrder" o ON o.id = opened.id
    ORDER BY o."placedAt"
  `;
}

function sizesOf(raw: Record<string, any>): Fact['sizes'] {
  const sizes: Fact['sizes'] = [];
  for (const item of Array.isArray(raw.items) ? raw.items : []) {
    for (const option of Array.isArray(item?.options) ? item.options : []) {
      if (!/مقاس|size/i.test(String(option?.name ?? ''))) continue;
      const size = String(option?.value?.name ?? '').trim().toUpperCase();
      if (size) sizes.push({ size, qty: num(item.quantity) || 1 });
    }
  }
  return sizes;
}

export async function loadFacts(from: Date, to: Date): Promise<Fact[]> {
  const rows = (await loadOrders(from, to)).filter((row) => detectInternationalOrder(row.raw).isInternational);
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.orderId);
  const numbers = rows.flatMap((row) => [row.referenceId, row.orderNumber]).filter((value): value is string => Boolean(value));
  const customers = [...new Set(rows.map((row) => row.customerId).filter((value): value is string => Boolean(value)))];
  const where = { merchantId: MERCHANT_ID, orderId: { in: ids } };

  const [events, shipments, packed, items, returns, requests, approvals, flags, tasks] = await Promise.all([
    // The first time Salla reported each status is when it happened.
    prisma.$queryRaw<Array<{ orderId: string; status: string; at: Date }>>`
      SELECT "orderId", status, min("receivedAt") AS at FROM "WebhookEvent"
      WHERE "orderId" = ANY(${ids}::text[]) AND status IN ('shipped', 'delivering', 'delivered')
      GROUP BY 1, 2`,
    prisma.sallaShipment.findMany({ where, select: { orderId: true, courierName: true, createdAt: true } }),
    prisma.orderPrepAssignment.findMany({ where: { ...where, status: 'completed' }, select: { orderId: true, completedAt: true } }),
    prisma.sallaOrderItem.findMany({ where, select: { orderId: true, productId: true, sku: true, name: true, quantity: true, totalAmount: true } }),
    prisma.returnRequest.findMany({ where, select: { orderId: true, type: true, status: true, reason: true } }),
    prisma.shippingInfoRequest.findMany({ where, select: { orderId: true, status: true, holdActive: true, sentAt: true, submittedAt: true } }),
    prisma.internationalShipApproval.findMany({ where, select: { orderId: true } }),
    prisma.orderDoNotShipFlag.findMany({ where, select: { orderId: true } }),
    prisma.shippingTask.findMany({ where: { ...where, state: { in: ['failed', 'blocked'] } }, select: { orderId: true } }),
  ]);
  const [firstOrders, complaints, issues] = await Promise.all([
    prisma.$queryRaw<Array<{ customerId: string; at: Date }>>`
      SELECT "customerId", min("placedAt") AS at FROM "SallaOrder"
      WHERE "merchantId" = ${MERCHANT_ID} AND "customerId" = ANY(${customers}::text[]) AND coalesce("statusSlug", '') <> 'canceled'
      GROUP BY 1`,
    prisma.complaint.findMany({ where: { archivedAt: null, OR: [{ sallaOrderId: { in: ids } }, { orderNumber: { in: numbers } }] }, select: { sallaOrderId: true, orderNumber: true } }),
    prisma.shipmentIssue.findMany({ where: { dismissed: false, OR: [{ orderId: { in: ids } }, { orderNumber: { in: numbers } }] }, select: { orderId: true, orderNumber: true } }),
  ]);

  const group = <T extends { orderId: string }>(list: T[]) => {
    const map = new Map<string, T[]>();
    for (const row of list) map.set(row.orderId, [...(map.get(row.orderId) ?? []), row]);
    return map;
  };
  const eventsOf = group(events);
  const shipmentOf = group(shipments);
  const packedOf = group(packed);
  const itemsOf = group(items);
  const returnsOf = group(returns);
  const requestOf = group(requests);
  const approved = new Set(approvals.map((row) => row.orderId));
  const flagged = new Set(flags.map((row) => row.orderId));
  const failing = new Set(tasks.map((row) => row.orderId));
  const firstOf = new Map(firstOrders.map((row) => [row.customerId, row.at.getTime()]));

  return rows.map((row) => {
    const { raw } = row;
    const info = extractShippingInfo(raw);
    const rate = row.rate ?? 1;
    const sar = (value: number | null) => num(value) * rate;
    const at = (...statuses: string[]) => {
      const times = (eventsOf.get(row.orderId) ?? []).filter((event) => statuses.includes(event.status)).map((event) => event.at.getTime());
      return times.length ? Math.min(...times) : null;
    };
    const mine = (record: { orderNumber: string | null }, id: string | null) =>
      id === row.orderId || (record.orderNumber !== null && (record.orderNumber === row.referenceId || record.orderNumber === row.orderNumber));
    const shipment = shipmentOf.get(row.orderId)?.[0];
    const request = requestOf.get(row.orderId)?.[0];
    const placedAt = row.placedAt.getTime();
    const first = row.customerId ? firstOf.get(row.customerId) : undefined;
    const weight = num(raw.shipments?.[0]?.total_weight?.value);
    return {
      orderId: row.orderId,
      orderNumber: row.referenceId || row.orderNumber || row.orderId,
      placedAt,
      country: countryKey(info.countryCode || info.country || detectInternationalOrder(raw).country),
      city: cityLabel(info.city),
      status: row.statusSlug ?? '',
      statusName: row.statusName ?? '',
      pendingPayment: row.isPendingPayment === true || row.statusSlug === 'payment_pending',
      currency: row.currency ?? 'SAR',
      total: sar(row.total),
      shipping: sar(row.shipping),
      tax: sar(row.tax),
      discount: sar(row.discount),
      refunded: sar(row.refunded),
      payment: row.paymentMethod ?? '',
      source: row.campaignSource ?? '',
      campaign: row.campaignName ?? '',
      device: String(raw.device ?? ''),
      courier: courierLabel(shipment?.courierName || (typeof raw.shipping?.company === 'string' ? raw.shipping.company : '')),
      weightKg: weight > 0 ? weight : null,
      customer: row.customerId,
      returning: first !== undefined && first < placedAt,
      missing: findMissingFields(info),
      items: (itemsOf.get(row.orderId) ?? []).map((item) => ({
        key: item.productId || item.sku || item.name || '—',
        sku: item.sku ?? '',
        name: item.name ?? '—',
        qty: item.quantity,
        revenue: num(item.totalAmount) * rate,
      })),
      sizes: sizesOf(raw),
      packedAt: ms(packedOf.get(row.orderId)?.[0]?.completedAt),
      labelAt: ms(shipment?.createdAt),
      shippedAt: at('shipped', 'delivering'),
      deliveredAt: at('delivered'),
      returns: (returnsOf.get(row.orderId) ?? []).map(({ type, status, reason }) => ({ type, status, reason })),
      infoRequest: request
        ? { sentAt: ms(request.sentAt), submittedAt: ms(request.submittedAt), status: request.status, holdActive: request.holdActive }
        : null,
      approvedAsIs: approved.has(row.orderId),
      doNotShip: flagged.has(row.orderId),
      shippingProblem: failing.has(row.orderId),
      complaints: complaints.filter((record) => mine(record, record.sallaOrderId)).length,
      carrierIssues: issues.filter((record) => mine(record, record.orderId)).length,
    };
  });
}

export async function loadStoreTotals(from: Date, to: Date): Promise<StoreTotals> {
  const [row] = await prisma.$queryRaw<StoreTotals[]>`
    SELECT count(*)::int AS placed,
      (count(*) FILTER (WHERE s = 'canceled'))::int AS canceled,
      (count(*) FILTER (WHERE valid))::int AS orders,
      coalesce(sum(amount) FILTER (WHERE valid), 0)::float AS revenue
    FROM (
      SELECT coalesce("statusSlug", '') AS s,
        coalesce("statusSlug", '') NOT IN ('canceled', 'payment_pending') AND "isPendingPayment" IS NOT TRUE AS valid,
        coalesce("totalAmount", 0) * CASE WHEN "exchangeRate"->>'rate' ~ '^[0-9]+([.][0-9]+)?$' THEN ("exchangeRate"->>'rate')::numeric ELSE 1 END AS amount
      FROM "SallaOrder"
      WHERE "merchantId" = ${MERCHANT_ID} AND "placedAt" >= ${from} AND "placedAt" < ${to}
    ) x`;
  return row;
}

type Loaded = { facts: Fact[]; store: StoreTotals; previousStore: StoreTotals | null; at: number };
const TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; value: Promise<Loaded> }>();

/** Facts for the period and the one before it; switching filters reuses them for five minutes. */
export function loadInternational(
  key: string,
  current: { from: Date; to: Date },
  previous: { from: Date; to: Date } | null,
  fresh = false,
): Promise<Loaded> {
  const hit = cache.get(key);
  if (hit && !fresh && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = Promise.all([
    loadFacts(previous?.from ?? current.from, current.to),
    loadStoreTotals(current.from, current.to),
    previous ? loadStoreTotals(previous.from, previous.to) : Promise.resolve(null),
  ]).then(([facts, store, previousStore]) => ({ facts, store, previousStore, at: Date.now() }));
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  if (cache.size > 12) cache.delete(cache.keys().next().value as string);
  return value;
}
