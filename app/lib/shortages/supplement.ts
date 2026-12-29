import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { isDifferentShipment } from './rules';

const text = (value: unknown): string | null => (value === null || value === undefined || String(value).trim() === '' ? null : String(value).trim());

export type IncomingShipment = {
  merchantId: string;
  orderId: string;
  shipmentId: unknown;
  tracking: unknown;
  labelUrl: unknown;
  courier: unknown;
};

/**
 * The app stores one shipment per order, so the waybill of a supplementary
 * shipment would replace the first tracking number. When the order has one,
 * a shipment that is not the first is kept on the shortage case instead.
 * Returns true when the caller must not store (or print) it.
 */
export async function captureSupplementShipment(incoming: IncomingShipment): Promise<boolean> {
  const { merchantId, orderId } = incoming;
  try {
    const row = await prisma.shortageCase.findFirst({
      where: { merchantId, orderId, OR: [{ state: 'supplement' }, { supplementState: 'shipped' }] },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (!row) return false;
    const first = await prisma.sallaShipment.findUnique({
      where: { merchantId_orderId: { merchantId, orderId } },
      select: { trackingNumber: true, shipmentData: true },
    });
    if (!first) return false;
    const data = (first.shipmentData ?? {}) as { shipment_id?: unknown; id?: unknown };
    const shipmentId = text(incoming.shipmentId);
    const tracking = text(incoming.tracking);
    if (!isDifferentShipment({ shipmentId: text(data.shipment_id ?? data.id), tracking: text(first.trackingNumber) }, { shipmentId, tracking })) {
      return false;
    }
    await prisma.shortageCase.update({
      where: { id: row.id },
      data: {
        supplementShipmentId: shipmentId,
        ...(tracking ? { supplementTracking: tracking } : {}),
        ...(text(incoming.courier) ? { supplementCourier: text(incoming.courier) } : {}),
        ...(text(incoming.labelUrl) ? { supplementLabelUrl: text(incoming.labelUrl) } : {}),
        version: { increment: 1 },
      },
    });
    log.info('Kept a supplementary shipment apart from the first one', { orderId, caseId: row.id });
    return true;
  } catch (error) {
    log.error('Could not check for a supplementary shipment', { orderId, error: error instanceof Error ? error.message : error });
    return false;
  }
}
