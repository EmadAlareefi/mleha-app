import { prisma } from '@/lib/prisma';

/**
 * True while the order waits for missing pieces or for R's decision. Nothing
 * may ship it until then (see app/lib/shortages/rules.ts).
 */
export async function isOrderHeldForShortage(merchantId: string, orderId: string): Promise<boolean> {
  const held = await prisma.shortageCase.findFirst({
    where: { merchantId, orderId, holdActive: true },
    select: { id: true },
  });
  return Boolean(held);
}

export const SHORTAGE_HOLD_MESSAGE = 'الطلب غير مكتمل ومحجوز بانتظار القطعة الناقصة أو قرار العميلة. لا يُشحن قبل القرار.';
