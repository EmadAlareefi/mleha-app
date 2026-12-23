import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { Prisma } from '@prisma/client';
import { normalizeAffiliateName, sanitizeAffiliateName } from '@/lib/affiliate';
import {
  calculateAffiliateOrder,
  decimalToNumber,
} from '@/app/lib/affiliate-metrics';
import { getExcludedNationalDayAmounts } from '@/app/lib/affiliate-category-commission';
import { loadAffiliateOrderItems } from '@/app/lib/affiliate-order-items';
import { riyadhDayEnd, riyadhDayStart } from '@/app/lib/order-prep/riyadh-time';

export const runtime = 'nodejs';

/**
 * GET /api/affiliate-stats
 * Get statistics for the logged-in affiliate
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const affiliateNameRaw = (session.user as any)?.affiliateName;
    const affiliateName = normalizeAffiliateName(affiliateNameRaw);
    if (!affiliateName) {
      return NextResponse.json(
        { error: 'No affiliate linked to this account' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');

    const where: Prisma.SallaOrderWhereInput = {
      campaignName: {
        equals: affiliateName,
        mode: 'insensitive',
      },
    };

    if (startDate || endDate) {
      where.placedAt = {
        gte: riyadhDayStart(startDate),
        lte: riyadhDayEnd(endDate),
      };
    }

    const [ordersForStats, recentOrdersRaw] = await Promise.all([
      prisma.sallaOrder.findMany({
        where,
        select: {
          id: true,
          merchantId: true,
          orderId: true,
          totalAmount: true,
          shippingAmount: true,
          currency: true,
          exchangeRate: true,
          affiliateCommission: true,
          placedAt: true,
          statusSlug: true,
          statusName: true,
        },
      }),
      prisma.sallaOrder.findMany({
        where,
        orderBy: { placedAt: 'desc' },
        take: 10,
        select: {
          id: true,
          orderId: true,
          orderNumber: true,
          statusSlug: true,
          statusName: true,
          totalAmount: true,
          currency: true,
          exchangeRate: true,
          placedAt: true,
          campaignName: true,
          shippingAmount: true,
          affiliateCommission: true,
        }
      }),
    ]);

    const excludedNationalDayAmounts = await getExcludedNationalDayAmounts(
      await loadAffiliateOrderItems(ordersForStats)
    );

    const totalCount = ordersForStats.length;

    type StatusAccumulator = {
      slug: string | null;
      name: string | null;
      count: number;
      netAmount: number;
      commissionEarned: number;
    };

    const statusAccumulator = new Map<string, StatusAccumulator>();
    let totalSales = 0;
    let totalCommissionEarned = 0;
    let commissionEligibleCount = 0;
    let unconvertedOrders = 0;

    for (const order of ordersForStats) {
      // Report the commission base in SAR (amount × rate = commission), not raw net sales.
      const {
        delivered,
        netAmount,
        earnedCommission: commissionEarned,
        sarRate,
      } = calculateAffiliateOrder(order, excludedNationalDayAmounts.get(order.id));
      if (sarRate === null) unconvertedOrders += 1;

      if (delivered) {
        totalSales += netAmount;
        totalCommissionEarned += commissionEarned;
        commissionEligibleCount += 1;
      }

      const key = order.statusSlug ?? order.statusName ?? 'unknown';
      const current = statusAccumulator.get(key) ?? {
        slug: order.statusSlug,
        name: order.statusName || order.statusSlug || 'Unknown',
        count: 0,
        netAmount: 0,
        commissionEarned: 0,
      };

      current.count += 1;
      current.netAmount += netAmount;
      current.commissionEarned += commissionEarned;
      statusAccumulator.set(key, current);
    }

    const statusStats = Array.from(statusAccumulator.values())
      .map((stat) => ({
        ...stat,
        percentage: totalCount > 0 ? (stat.count / totalCount) * 100 : 0,
      }))
      .sort((a, b) => b.count - a.count);

    // Get recent orders (last 10)
    const recentOrders = recentOrdersRaw.map(({ exchangeRate, ...order }) => {
      const amounts = calculateAffiliateOrder(
        { ...order, exchangeRate },
        excludedNationalDayAmounts.get(order.id)
      );
      const toSar = (value: Prisma.Decimal | null) => decimalToNumber(value) * (amounts.sarRate ?? 0);
      return {
        ...order,
        placedAt: order.placedAt?.toISOString(),
        totalAmount: toSar(order.totalAmount),
        shippingAmount: toSar(order.shippingAmount),
        netAmount: amounts.netAmount,
        currency: 'SAR',
        originalCurrency: amounts.originalCurrency,
        originalNetAmount: amounts.originalNetAmount,
        isDelivered: amounts.delivered,
        commissionAmount: amounts.earnedCommission,
        affiliateCommission: amounts.commissionRate,
      };
    });

    return NextResponse.json({
      success: true,
      stats: {
        totalOrders: totalCount,
        totalSales: totalSales,
        averageOrderValue: commissionEligibleCount > 0 ? totalSales / commissionEligibleCount : 0,
        totalCommissionEarned: totalCommissionEarned,
        averageCommissionPerOrder: commissionEligibleCount > 0 ? totalCommissionEarned / commissionEligibleCount : 0,
      },
      statusStats,
      recentOrders,
      unconvertedOrders,
      affiliateName: sanitizeAffiliateName(affiliateNameRaw),
    });

  } catch (error) {
    log.error('Error fetching affiliate stats', { error });
    return NextResponse.json(
      { error: 'حدث خطأ أثناء جلب الإحصائيات' },
      { status: 500 }
    );
  }
}
