import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { lockPrepQueue } from './claim-lock';

export const merchant = process.env.NEXT_PUBLIC_MERCHANT_ID || '1696031053';
const hold = process.env.SALLA_UNDER_REVIEW_RESERVATION_ID || '1576217163';

export async function syncShelf(tx: Prisma.TransactionClient) {
  await lockPrepQueue(tx, merchant);
  await tx.$executeRaw`
 INSERT INTO "ExchangeReservation" ("merchantId","orderId","requestId","number","updatedAt")
 SELECT s."merchantId",s."orderId",r.id,coalesce(nullif(r."exchangeOrderNumber",''),s."referenceId",s."orderNumber",s."orderId"),now()
 FROM "ReturnRequest" r JOIN "SallaOrder" s ON s."merchantId"=r."merchantId" AND s."orderId"=r."exchangeOrderId"
 WHERE r."merchantId"=${merchant} AND r."exchangeMode"='order' AND r."exchangeOrderHoldActive"
 AND r."exchangePaymentStatus" IN ('paid','not_required') AND s."statusCustomId"=${hold}
 AND r.status NOT IN ('cancelled','rejected')
 ON CONFLICT DO NOTHING`;
  await tx.$executeRaw`
 WITH changes AS (
 SELECT e."orderId", CASE
 WHEN r.id IS NULL OR r.status IN ('cancelled','rejected') OR r."exchangePaymentStatus" IN ('cancelled','expired') OR s."statusSlug" IN ('canceled','cancelled','deleted')
 THEN CASE WHEN e.state='pending' THEN 'closed' ELSE 'restock' END
 WHEN NOT r."exchangeOrderHoldActive" AND e.state='pending' THEN 'closed'
 WHEN NOT r."exchangeOrderHoldActive" AND e.state='stored' THEN 'ready'
 WHEN e.state='pending' AND s."statusCustomId" IS DISTINCT FROM ${hold} THEN 'issue'
 END AS target
 FROM "ExchangeReservation" e LEFT JOIN "ReturnRequest" r ON r.id=e."requestId" AND r."exchangeOrderId"=e."orderId"
 LEFT JOIN "SallaOrder" s ON s."merchantId"=e."merchantId" AND s."orderId"=e."orderId"
 WHERE e."merchantId"=${merchant} AND e.state IN ('pending','picking','printed','issue','stored','ready'))
 UPDATE "ExchangeReservation" e SET state=c.target,"updatedAt"=now(),history=e.history || jsonb_build_object('at',now(),'action',c.target)
 FROM changes c WHERE c.target IS NOT NULL AND e."merchantId"=${merchant} AND e."orderId"=c."orderId"`;
}
export const reconcileShelf = () => prisma.$transaction(syncShelf);
