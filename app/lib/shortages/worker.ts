import { prisma } from '@/lib/prisma';
import { STATUS_IDS } from '@/SALLA_ORDER_STATUSES';
import { processSyncJobsNow } from '@/app/lib/order-prep/salla-sync';
import { MERCHANT_ID, closeCancelled, findCase, queueRequeue, saveCase, settleCase, type Actor } from './cases';
import { fixStock, runRefund } from './execute';
import { ALLOCATABLE_CASE_STATES, isLate } from './rules';
import { inLock } from './service';

/**
 * Cron, every 15 minutes. Runs even with the switch off, so open cases still
 * finish: late dates, orders cancelled or shipped directly in Salla, shelf
 * tasks a packer walked away from, and work a request left half done.
 */

const SYSTEM: Actor = { id: null, name: 'النظام' };
const SHELF_IDLE_MS = 30 * 60_000;
const STUCK_MS = 5 * 60_000;
const BATCH = 100;
const SHIPPED = [STATUS_IDS.COMPLETED, STATUS_IDS.SHIPPED, STATUS_IDS.DELIVERING, STATUS_IDS.DELIVERED].map(String);
const HOLD_STATUS = String(STATUS_IDS.UNDER_REVIEW_RESERVATION);

export async function runShortageWorker() {
  const now = new Date();
  const summary = { late: 0, cancelled: 0, shippedOutside: 0, shelfFreed: 0, stuck: 0, requeued: 0, refunds: 0, stockFixed: 0 };
  const jobIds: string[] = [];

  // 1. Promised dates that passed: back to Saleh, and R asks the customer again.
  const due = await prisma.shortageLine.findMany({
    where: { state: 'expected', expectedAt: { lt: now }, case: { merchantId: MERCHANT_ID, state: { in: ALLOCATABLE_CASE_STATES } } },
    select: { caseId: true },
    distinct: ['caseId'],
    take: BATCH,
  });
  for (const { caseId } of due) {
    jobIds.push(
      ...(await inLock(async (tx) => {
        const row = await findCase(tx, caseId);
        const late = row?.lines.filter((line) => line.state === 'expected' && isLate(line.expectedAt, now)) ?? [];
        if (!row || late.length === 0) return [];
        await tx.shortageLine.updateMany({ where: { id: { in: late.map((line) => line.id) } }, data: { state: 'late' } });
        await saveCase(tx, row, {}, { action: 'late', by: SYSTEM.name, note: late.map((line) => line.name).join('، ') });
        summary.late += late.length;
        return settleCase(tx, caseId, SYSTEM);
      })),
    );
  }

  // 2. Orders cancelled or shipped by hand in Salla while held here.
  const open = await prisma.$queryRaw<Array<{ id: string; statusCustomId: string | null; statusSlug: string | null }>>`
    SELECT c."id", s."statusCustomId", s."statusSlug"
    FROM "ShortageCase" c
    JOIN "SallaOrder" s ON s."merchantId" = c."merchantId" AND s."orderId" = c."orderId"
    WHERE c."merchantId" = ${MERCHANT_ID} AND c."state" NOT IN ('closed', 'processing', 'needs_staff')
      AND (s."statusSlug" IN ('canceled', 'cancelled', 'deleted') OR (c."holdActive" AND s."statusCustomId" = ANY(${SHIPPED}::text[])))
    LIMIT ${BATCH}`;
  for (const entry of open) {
    jobIds.push(
      ...(await inLock(async (tx) => {
        const row = await findCase(tx, entry.id);
        if (!row || ['closed', 'processing', 'needs_staff'].includes(row.state)) return [];
        if (SHIPPED.includes(entry.statusCustomId ?? '')) {
          await saveCase(
            tx,
            row,
            { state: 'closed', holdActive: false, closedAt: now, shelfState: 'none', shelfOwnerId: null },
            { action: 'shipped_in_salla', by: SYSTEM.name },
          );
          summary.shippedOutside += 1;
          return [];
        }
        summary.cancelled += 1;
        return closeCancelled(tx, row, SYSTEM, { restocked: false, note: 'أُلغي الطلب من سلة' });
      })),
    );
  }

  // 3. Shelf tasks nobody finished can be taken by another packer.
  const freed = await prisma.shortageCase.updateMany({
    where: {
      shelfState: { in: ['to_store', 'to_restock'] },
      shelfOwnerId: { not: null },
      shelfClaimedAt: { lt: new Date(now.getTime() - SHELF_IDLE_MS) },
    },
    data: { shelfOwnerId: null, shelfOwnerName: null, shelfClaimedAt: null, version: { increment: 1 } },
  });
  summary.shelfFreed = freed.count;

  // 4. A request that died while writing to Salla: the result is not known.
  const stuckBefore = new Date(now.getTime() - STUCK_MS);
  const stuck = await prisma.shortageCase.updateMany({
    where: { state: 'processing', updatedAt: { lt: stuckBefore } },
    data: { state: 'needs_staff', lastError: 'توقف التنفيذ قبل اكتماله. تحقق من الطلب في سلة.', version: { increment: 1 } },
  });
  await prisma.shortageCase.updateMany({
    where: { refundStatus: 'requested', updatedAt: { lt: stuckBefore } },
    data: { refundStatus: 'unknown', refundError: 'نتيجة الاسترجاع غير معروفة. تحقق من سلة.', version: { increment: 1 } },
  });
  await prisma.shortageLine.updateMany({
    where: { stockFix: 'requested', updatedAt: { lt: stuckBefore } },
    data: { stockFix: 'failed', stockFixError: 'نتيجة خصم المخزون غير معروفة. تحقق من سلة.' },
  });
  summary.stuck = stuck.count;

  // 5. Released orders whose hold status landed in Salla after the release.
  const waiting = await prisma.shortageCase.findMany({
    where: { merchantId: MERCHANT_ID, state: 'releasing', updatedAt: { lt: stuckBefore } },
    select: { id: true, orderId: true },
    take: BATCH,
  });
  for (const { id, orderId } of waiting) {
    const [order, pending] = await Promise.all([
      prisma.sallaOrder.findUnique({ where: { merchantId_orderId: { merchantId: MERCHANT_ID, orderId } }, select: { statusCustomId: true } }),
      prisma.orderPrepSallaSync.count({
        where: { merchantId: MERCHANT_ID, orderId, kind: 'requeue', state: { in: ['pending', 'failed', 'conflict'] } },
      }),
    ]);
    if (order?.statusCustomId !== HOLD_STATUS || pending > 0) continue;
    jobIds.push(
      ...(await inLock(async (tx) => {
        const row = await findCase(tx, id);
        return row?.state === 'releasing' ? [await queueRequeue(tx, row, 'إعادة الطلب للتجهيز.', SYSTEM)] : [];
      })),
    );
    summary.requeued += 1;
  }

  await processSyncJobsNow(jobIds);

  // 6. Refunds and stock corrections that could not be decided at the time.
  const refunds = await prisma.shortageCase.findMany({ where: { refundStatus: 'pending', state: { not: 'processing' } }, select: { id: true }, take: 10 });
  for (const { id } of refunds) {
    if ((await runRefund(id)) !== 'retry_later') summary.refunds += 1;
  }
  summary.stockFixed = await fixStock();
  return summary;
}
