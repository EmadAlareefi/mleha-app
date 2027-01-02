import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { fetchSallaOrderShipments, type SallaOrderShipmentsResult } from '@/app/lib/salla-api';
import { orderDestination, shipmentsDestination, type OrderDestination } from '@/lib/returns/order-country';

export const INTERNATIONAL_ORDER_ERROR_CODE = 'INTERNATIONAL_ORDER_NOT_RETURNABLE';
export const INTERNATIONAL_ORDER_MESSAGE = 'الطلبات الدولية خارج السعودية غير قابلة للإرجاع أو الاستبدال.';

export interface ResolvedDestination {
  destination: OrderDestination;
  /** A source could not be read, so 'unknown' means "try again", not "no address". */
  lookupFailed: boolean;
}

export interface DestinationDeps {
  fetchShipments: (merchantId: string, orderId: string) => Promise<SallaOrderShipmentsResult>;
  loadStoredOrder: (merchantId: string, orderId: string) => Promise<unknown>;
}

const productionDeps: DestinationDeps = {
  fetchShipments: fetchSallaOrderShipments,
  loadStoredOrder: async (merchantId, orderId) =>
    (
      await prisma.sallaOrder.findUnique({
        where: { merchantId_orderId: { merchantId, orderId } },
        select: { rawOrder: true },
      })
    )?.rawOrder ?? null,
};

/**
 * Where an order fetched live from Salla was delivered. The live order has no
 * address, so ask the order's shipments, then the webhook copy we stored.
 */
export async function resolveOrderDestination(
  merchantId: string,
  order: { id: number | string },
  deps: DestinationDeps = productionDeps,
): Promise<ResolvedDestination> {
  const orderId = String(order.id);
  let lookupFailed = false;
  const [shipments, stored] = await Promise.all([
    deps.fetchShipments(merchantId, orderId),
    deps.loadStoredOrder(merchantId, orderId).catch((error) => {
      log.warn('Failed to read stored order for its destination', { merchantId, orderId, error });
      lookupFailed = true;
      return null;
    }),
  ]);
  if (!shipments.ok) lookupFailed = true;

  const destination =
    [shipments.ok ? shipmentsDestination(shipments.shipments) : 'unknown', orderDestination(order), orderDestination(stored)].find(
      (value): value is OrderDestination => value !== 'unknown',
    ) ?? 'unknown';
  if (destination === 'unknown') {
    log.warn('Order destination unknown', { merchantId, orderId, lookupFailed });
  }
  return { destination, lookupFailed };
}
