import type { Prisma, ShortageLine } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { MERCHANT_ID } from './cases';
import { ALLOCATABLE_CASE_STATES, OPEN_LINE_STATES, needsEscalation, unfilled } from './rules';

/** What the two shortage pages show. */

export type LineView = {
  id: string;
  name: string;
  sku: string | null;
  size: string | null;
  color: string | null;
  imageUrl: string | null;
  variantKey: string;
  reason: string;
  state: string;
  missing: number;
  need: number;
  allocated: number;
  originalExpectedAt: string | null;
  expectedAt: string | null;
  postponements: number;
  escalate: boolean;
  note: string | null;
  stockFix: string;
  stockFixQuantity: number;
  stockFixError: string | null;
};
export type CaseView = {
  id: string;
  version: number;
  orderId: string;
  orderNumber: string;
  placedAt: string | null;
  createdAt: string;
  state: string;
  decision: string | null;
  decisionByName: string | null;
  decisionAt: string | null;
  shelfState: string;
  available: Array<{ name: string; size: string | null; quantity: number; imageUrl: string | null }>;
  reportedByName: string | null;
  reportNote: string | null;
  lastError: string | null;
  refundStatus: string;
  refundAmount: number | null;
  refundCurrency: string | null;
  refundError: string | null;
  supplementState: string;
  supplementCourier: string | null;
  supplementTracking: string | null;
  supplementLabelUrl: string | null;
  events: Array<{ at: string; action: string; by: string; note?: string | null }>;
  lines: LineView[];
  /** Only for R: the customer to call. */
  customer?: { name: string | null; phone: string | null; total: number | null; currency: string | null; paymentMethod: string | null };
};

const iso = (date: Date | null) => date?.toISOString() ?? null;

const lineView = (line: ShortageLine): LineView => ({
  id: line.id,
  name: line.name,
  sku: line.sku,
  size: line.size,
  color: line.color,
  imageUrl: line.imageUrl,
  variantKey: line.variantKey,
  reason: line.reason,
  state: line.state,
  missing: line.quantityMissing,
  need: unfilled(line),
  allocated: line.quantityAllocated,
  originalExpectedAt: iso(line.originalExpectedAt),
  expectedAt: iso(line.expectedAt),
  postponements: line.postponements,
  escalate: needsEscalation(line.postponements),
  note: line.note,
  stockFix: line.stockFix,
  stockFixQuantity: line.stockFixQuantity,
  stockFixError: line.stockFixError,
});

const asArray = (value: Prisma.JsonValue): any[] => (Array.isArray(value) ? value : []);

const REFUND_WORK = ['pending', 'manual', 'failed', 'unknown'];

/** Cases a person still has something to do with, oldest order first. */
export async function loadCases(audience: 'sourcing' | 'decisions'): Promise<CaseView[]> {
  const rows = await prisma.shortageCase.findMany({
    where: {
      merchantId: MERCHANT_ID,
      OR:
        audience === 'sourcing'
          ? [{ state: { in: ALLOCATABLE_CASE_STATES }, lines: { some: { state: { in: OPEN_LINE_STATES } } } }]
          : [{ state: { not: 'closed' } }, { refundStatus: { in: REFUND_WORK } }, { lines: { some: { stockFix: 'failed' } } }],
    },
    include: { lines: { orderBy: { createdAt: 'asc' } } },
    orderBy: [{ placedAt: 'asc' }, { createdAt: 'asc' }],
    take: 500,
  });
  const customers =
    audience === 'decisions'
      ? await prisma.sallaOrder.findMany({
          where: { merchantId: MERCHANT_ID, orderId: { in: rows.map((row) => row.orderId) } },
          select: { orderId: true, customerName: true, customerMobile: true, totalAmount: true, currency: true, paymentMethod: true },
        })
      : [];
  const byOrder = new Map(customers.map((order) => [order.orderId, order]));
  return rows.map((row) => {
    const customer = byOrder.get(row.orderId);
    return {
      id: row.id,
      version: row.version,
      orderId: row.orderId,
      orderNumber: row.orderNumber ?? row.orderId,
      placedAt: iso(row.placedAt),
      createdAt: row.createdAt.toISOString(),
      state: row.state,
      decision: row.decision,
      decisionByName: row.decisionByName,
      decisionAt: iso(row.decisionAt),
      shelfState: row.shelfState,
      available: asArray(row.shelfItems).map((item) => ({
        name: String(item?.name ?? ''),
        size: item?.size ?? null,
        quantity: Number(item?.quantity) || 1,
        imageUrl: item?.imageUrl ?? null,
      })),
      reportedByName: row.reportedByName,
      reportNote: row.reportNote,
      lastError: row.lastError,
      refundStatus: row.refundStatus,
      refundAmount: row.refundAmount === null ? null : Number(row.refundAmount),
      refundCurrency: row.refundCurrency,
      refundError: row.refundError,
      supplementState: row.supplementState,
      supplementCourier: row.supplementCourier,
      supplementTracking: row.supplementTracking,
      supplementLabelUrl: row.supplementLabelUrl,
      events: asArray(row.events),
      lines: row.lines.map(lineView),
      ...(audience === 'decisions'
        ? {
            customer: {
              name: customer?.customerName ?? null,
              phone: customer?.customerMobile ?? null,
              total: customer?.totalAmount == null ? null : Number(customer.totalAmount),
              currency: customer?.currency ?? null,
              paymentMethod: customer?.paymentMethod ?? null,
            },
          }
        : {}),
    };
  });
}

export type ArrivalView = {
  id: string;
  name: string;
  size: string | null;
  quantity: number;
  remaining: number;
  source: string;
  allocations: Array<{ orderNumber: string | null; orderId: string; quantity: number }>;
  createdByName: string | null;
  createdAt: string;
};

export async function loadArrivals(): Promise<ArrivalView[]> {
  const rows = await prisma.stockArrival.findMany({ where: { merchantId: MERCHANT_ID }, orderBy: { createdAt: 'desc' }, take: 50 });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    size: row.size,
    quantity: row.quantity,
    remaining: row.remaining,
    source: row.source,
    allocations: asArray(row.allocations),
    createdByName: row.createdByName,
    createdAt: row.createdAt.toISOString(),
  }));
}

export type ShortageCounts = { held: number; late: number; escalated: number; toDecide: number; toSource: number; staff: number };

export async function loadShortageCounts(): Promise<ShortageCounts> {
  const open = { merchantId: MERCHANT_ID, state: { in: ALLOCATABLE_CASE_STATES } };
  const [held, late, escalated, toDecide, toSource, staff] = await Promise.all([
    prisma.shortageCase.count({ where: { merchantId: MERCHANT_ID, holdActive: true } }),
    prisma.shortageCase.count({ where: { ...open, lines: { some: { state: 'late' } } } }),
    prisma.shortageCase.count({
      where: { ...open, lines: { some: { state: { in: OPEN_LINE_STATES }, postponements: { gte: 2 } } } },
    }),
    prisma.shortageCase.count({ where: { merchantId: MERCHANT_ID, state: 'awaiting_decision' } }),
    prisma.shortageLine.count({ where: { state: { in: ['sourcing', 'late'] }, case: open } }),
    prisma.shortageCase.count({
      where: {
        merchantId: MERCHANT_ID,
        OR: [
          { state: 'needs_staff' },
          { state: 'supplement', supplementState: 'ready' },
          { refundStatus: { in: ['manual', 'failed', 'unknown'] } },
          { lines: { some: { stockFix: 'failed' } } },
        ],
      },
    }),
  ]);
  return { held, late, escalated, toDecide, toSource, staff };
}
