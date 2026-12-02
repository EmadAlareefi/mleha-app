import { Prisma, StaffBalanceTransactionType, StaffOrderStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { resolveSallaMerchantId } from '@/app/api/salla/products/merchant';
import {
  getSallaProductDetails,
  getSallaProductVariations,
  type SallaProductSummary,
  type SallaProductVariation,
} from '@/app/lib/salla-api';
import { decrementSallaStock } from '@/app/lib/salla-stock';
import { log } from '@/app/lib/logger';
import {
  STAFF_ORDER_CHARGE_REFERENCE,
  parseApprovalCosts,
  summarizeStockSync,
  sumBalance,
  type StaffOrderItemInput,
} from '@/lib/staff-orders/rules';

export type Actor = { id: string | null; name: string | null };

export class StaffOrderError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export const staffOrderInclude = {
  items: { orderBy: { productName: 'asc' } },
  user: { select: { id: true, name: true, username: true } },
} satisfies Prisma.StaffOrderInclude;

// A stock claim older than this is treated as abandoned (crashed request) and may be retried.
const STOCK_CLAIM_STALE_MS = 2 * 60 * 1000;

// ---------- Salla lookups ----------

async function requireMerchantId(): Promise<string> {
  const resolved = await resolveSallaMerchantId();
  if (!resolved.merchantId) {
    throw new StaffOrderError(resolved.error || 'لا يوجد متجر مرتبط بسلة.', 503);
  }
  return resolved.merchantId;
}

type ResolvedItem = {
  productId: number;
  variantId: string | null;
  sku: string | null;
  productName: string;
  variantName: string | null;
  imageUrl: string | null;
  quantity: number;
  sallaPrice: number | null;
};

/**
 * Re-reads every requested product/variant from Salla so names, prices and
 * images come from the store, not the client. Refuses out-of-stock sizes.
 */
async function resolveItemsFromSalla(items: StaffOrderItemInput[]): Promise<ResolvedItem[]> {
  const merchantId = await requireMerchantId();
  const productIds = [...new Set(items.map((item) => item.productId))];

  const products = new Map<number, { product: SallaProductSummary; variations: SallaProductVariation[] }>();
  await Promise.all(
    productIds.map(async (productId) => {
      try {
        const [product, variations] = await Promise.all([
          getSallaProductDetails(merchantId, productId),
          getSallaProductVariations(merchantId, productId).catch(() => [] as SallaProductVariation[]),
        ]);
        products.set(productId, { product, variations });
      } catch (error) {
        log.warn('staff-orders: could not load Salla product', { productId, error });
      }
    })
  );

  return items.map((item) => {
    const entry = products.get(item.productId);
    if (!entry) {
      throw new StaffOrderError('تعذر تحميل أحد المنتجات من سلة، حاول مرة أخرى');
    }
    const { product, variations } = entry;

    if (variations.length > 0 && !item.variantId) {
      throw new StaffOrderError(`اختر المقاس لمنتج «${product.name}»`);
    }

    let variation: SallaProductVariation | undefined;
    if (item.variantId) {
      variation = variations.find((candidate) => String(candidate.id) === item.variantId);
      if (!variation) {
        throw new StaffOrderError(`المقاس المختار غير موجود في «${product.name}»`);
      }
    }

    const available = variation ? variation.availableQuantity : product.availableQuantity;
    if (typeof available === 'number' && available < item.quantity) {
      throw new StaffOrderError(
        `الكمية المتوفرة من «${product.name}${variation ? ` - ${variation.name}` : ''}» هي ${Math.max(available, 0)} فقط`
      );
    }

    const price = variation?.priceAmount ?? product.priceAmount ?? null;
    return {
      productId: item.productId,
      variantId: variation ? String(variation.id) : null,
      sku: variation?.sku || product.sku || null,
      productName: product.name,
      variantName: variation?.name || null,
      imageUrl: product.imageUrl || null,
      quantity: item.quantity,
      sallaPrice: typeof price === 'number' && Number.isFinite(price) ? price : null,
    };
  });
}

/** Live stock for each item of an order, for the manager's review. */
export async function getLiveStockForOrder(orderId: string) {
  const order = await prisma.staffOrder.findUnique({ where: { id: orderId }, include: { items: true } });
  if (!order) throw new StaffOrderError('الطلب غير موجود', 404);
  const merchantId = await requireMerchantId();

  const productIds = [...new Set(order.items.map((item) => item.productId))];
  const byProduct = new Map<number, { product: SallaProductSummary | null; variations: SallaProductVariation[] }>();
  await Promise.all(
    productIds.map(async (productId) => {
      const [product, variations] = await Promise.all([
        getSallaProductDetails(merchantId, productId).catch(() => null),
        getSallaProductVariations(merchantId, productId).catch(() => [] as SallaProductVariation[]),
      ]);
      byProduct.set(productId, { product, variations });
    })
  );

  const stock: Record<string, number | null> = {};
  for (const item of order.items) {
    const entry = byProduct.get(item.productId);
    if (item.variantId) {
      const variation = entry?.variations.find((candidate) => String(candidate.id) === item.variantId);
      stock[item.id] = variation?.availableQuantity ?? null;
    } else {
      stock[item.id] = entry?.product?.availableQuantity ?? null;
    }
  }
  return stock;
}

// ---------- staff side ----------

export async function createStaffOrder(userId: string, items: StaffOrderItemInput[], note: string | null) {
  const user = await prisma.orderUser.findUnique({
    where: { id: userId },
    select: { id: true, isActive: true, userType: true },
  });
  if (!user || !user.isActive) {
    throw new StaffOrderError('هذه الخدمة متاحة لحسابات الموظفين فقط', 403);
  }
  if (user.userType === 'manufacturer') {
    throw new StaffOrderError('هذه الخدمة متاحة للموظفين فقط', 403);
  }

  const resolved = await resolveItemsFromSalla(items);
  return prisma.staffOrder.create({
    data: {
      userId,
      note: note?.trim() || null,
      items: {
        create: resolved.map((item) => ({
          ...item,
          sallaPrice: item.sallaPrice === null ? null : new Prisma.Decimal(item.sallaPrice),
        })),
      },
    },
    include: staffOrderInclude,
  });
}

export async function cancelStaffOrder(orderId: string, userId: string) {
  const order = await prisma.staffOrder.findUnique({ where: { id: orderId }, select: { userId: true } });
  if (!order || order.userId !== userId) throw new StaffOrderError('الطلب غير موجود', 404);
  const updated = await prisma.staffOrder.updateMany({
    where: { id: orderId, status: StaffOrderStatus.PENDING },
    data: { status: StaffOrderStatus.CANCELLED, decidedAt: new Date() },
  });
  if (updated.count === 0) throw new StaffOrderError('لا يمكن إلغاء طلب تمت معالجته', 409);
}

export async function getUserBalance(userId: string) {
  const [transactions, aggregate] = await Promise.all([
    prisma.staffBalanceTransaction.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    prisma.staffBalanceTransaction.aggregate({ where: { userId }, _sum: { amount: true } }),
  ]);
  return {
    balance: sumBalance([aggregate._sum.amount ?? 0]),
    transactions,
  };
}

// ---------- manager side ----------

export async function approveStaffOrder(orderId: string, rawCosts: unknown, actor: Actor) {
  const order = await prisma.staffOrder.findUnique({ where: { id: orderId }, include: { items: true } });
  if (!order) throw new StaffOrderError('الطلب غير موجود', 404);
  if (order.status !== StaffOrderStatus.PENDING) throw new StaffOrderError('تمت معالجة هذا الطلب مسبقاً', 409);

  const parsed = parseApprovalCosts(order.items.map((item) => item.id), rawCosts);
  if (!parsed.ok) throw new StaffOrderError(parsed.error);

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    // Guarded by status so two managers approving at once charge only once.
    const claimed = await tx.staffOrder.updateMany({
      where: { id: orderId, status: StaffOrderStatus.PENDING },
      data: {
        status: StaffOrderStatus.APPROVED,
        totalCost: new Prisma.Decimal(parsed.total),
        decidedById: actor.id,
        decidedByName: actor.name,
        decidedAt: now,
        stockSyncStatus: 'pending',
      },
    });
    if (claimed.count === 0) throw new StaffOrderError('تمت معالجة هذا الطلب مسبقاً', 409);

    for (const item of order.items) {
      await tx.staffOrderItem.update({
        where: { id: item.id },
        data: { cost: new Prisma.Decimal(parsed.costs[item.id]), stockStatus: 'pending', stockError: null },
      });
    }

    if (parsed.total > 0) {
      await tx.staffBalanceTransaction.create({
        data: {
          userId: order.userId,
          type: StaffBalanceTransactionType.ORDER_CHARGE,
          amount: new Prisma.Decimal(-parsed.total),
          referenceType: STAFF_ORDER_CHARGE_REFERENCE,
          referenceId: order.id,
          notes: `طلب فساتين (${order.items.reduce((sum, item) => sum + item.quantity, 0)} قطعة)`,
          createdById: actor.id,
          createdByName: actor.name,
        },
      });
    }
  });

  await syncStaffOrderStock(orderId);
  return prisma.staffOrder.findUnique({ where: { id: orderId }, include: staffOrderInclude });
}

export async function rejectStaffOrder(orderId: string, reason: string | null, actor: Actor) {
  const updated = await prisma.staffOrder.updateMany({
    where: { id: orderId, status: StaffOrderStatus.PENDING },
    data: {
      status: StaffOrderStatus.REJECTED,
      rejectionReason: reason?.trim() || null,
      decidedById: actor.id,
      decidedByName: actor.name,
      decidedAt: new Date(),
    },
  });
  if (updated.count === 0) throw new StaffOrderError('تمت معالجة هذا الطلب مسبقاً أو غير موجود', 409);
}

/**
 * Decrements Salla stock for every approved item not yet synced. Each item is
 * claimed first (pending/failed → syncing) so a retry running alongside the
 * approval can't decrement the same piece twice. A failure does not undo the
 * approval; the manager retries from the history tab.
 */
export async function syncStaffOrderStock(orderId: string) {
  const order = await prisma.staffOrder.findUnique({ where: { id: orderId }, include: { items: true } });
  if (!order) throw new StaffOrderError('الطلب غير موجود', 404);
  if (order.status !== StaffOrderStatus.APPROVED) throw new StaffOrderError('الطلب غير معتمد', 409);

  const staleBefore = new Date(Date.now() - STOCK_CLAIM_STALE_MS);
  for (const item of order.items) {
    if (item.stockStatus === 'success') continue;

    const claim = await prisma.staffOrderItem.updateMany({
      where: {
        id: item.id,
        OR: [
          { stockStatus: { in: ['pending', 'failed'] } },
          { stockStatus: null },
          { stockStatus: 'syncing', stockSyncedAt: { lt: staleBefore } },
        ],
      },
      data: { stockStatus: 'syncing', stockSyncedAt: new Date() },
    });
    if (claim.count === 0) continue;

    let result: Awaited<ReturnType<typeof decrementSallaStock>>;
    try {
      result = item.variantId
        ? await decrementSallaStock('variant_id', item.variantId, item.quantity)
        : await decrementSallaStock('product_id', item.productId, item.quantity);
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : 'خطأ غير متوقع' };
    }

    if (!result.ok) {
      log.warn('staff-orders: Salla stock decrement failed', { orderId, itemId: item.id, error: result.error });
    }
    await prisma.staffOrderItem.update({
      where: { id: item.id },
      data: result.ok
        ? { stockStatus: 'success', stockError: null, stockSyncedAt: new Date() }
        : { stockStatus: 'failed', stockError: result.error, stockSyncedAt: new Date() },
    });
  }

  const items = await prisma.staffOrderItem.findMany({ where: { orderId }, select: { stockStatus: true } });
  const status = summarizeStockSync(items.map((item) => item.stockStatus));
  await prisma.staffOrder.update({
    where: { id: orderId },
    data: { stockSyncStatus: status, stockSyncedAt: new Date() },
  });
  return status;
}

export async function listStaffBalances() {
  const [users, sums] = await Promise.all([
    prisma.orderUser.findMany({
      where: { OR: [{ staffBalanceTransactions: { some: {} } }, { staffOrders: { some: {} } }] },
      select: { id: true, name: true, username: true, isActive: true, salaryAmount: true },
      orderBy: { name: 'asc' },
    }),
    prisma.staffBalanceTransaction.groupBy({ by: ['userId'], _sum: { amount: true } }),
  ]);
  const sumByUser = new Map(sums.map((row) => [row.userId, sumBalance([row._sum.amount ?? 0])]));
  return users.map((user) => ({
    user: { id: user.id, name: user.name, username: user.username, isActive: user.isActive },
    salaryAmount: user.salaryAmount ? Number(user.salaryAmount) : null,
    balance: sumByUser.get(user.id) ?? 0,
  }));
}

export async function addLedgerEntry(input: {
  userId: string;
  type: 'SALARY_DEDUCTION' | 'ADJUSTMENT';
  amount: number; // signed for ADJUSTMENT, positive for SALARY_DEDUCTION
  notes: string | null;
  actor: Actor;
}) {
  const user = await prisma.orderUser.findUnique({ where: { id: input.userId }, select: { id: true } });
  if (!user) throw new StaffOrderError('الموظف غير موجود', 404);
  return prisma.staffBalanceTransaction.create({
    data: {
      userId: input.userId,
      type: StaffBalanceTransactionType[input.type],
      amount: new Prisma.Decimal(input.amount),
      notes: input.notes?.trim() || null,
      createdById: input.actor.id,
      createdByName: input.actor.name,
    },
  });
}

export function serializeOrder(order: Prisma.StaffOrderGetPayload<{ include: typeof staffOrderInclude }>) {
  return {
    ...order,
    totalCost: order.totalCost === null ? null : Number(order.totalCost),
    items: order.items.map((item) => ({
      ...item,
      sallaPrice: item.sallaPrice === null ? null : Number(item.sallaPrice),
      cost: item.cost === null ? null : Number(item.cost),
    })),
  };
}

export function serializeTransaction(transaction: { amount: Prisma.Decimal } & Record<string, unknown>) {
  return { ...transaction, amount: Number(transaction.amount) };
}
