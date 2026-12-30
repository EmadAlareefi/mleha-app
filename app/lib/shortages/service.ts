import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { productionEngineDeps } from '@/app/lib/order-manage/engine-deps';
import { liveLines } from '@/app/lib/order-manage/items';
import type { PrepItem } from '@/app/lib/order-prep/types';
import {
  MERCHANT_ID,
  allocatePieces,
  closeCancelled,
  findCase,
  identityOf,
  releaseCase,
  saveCase,
  settleCase,
  type Actor,
  type CaseWithLines,
} from './cases';
import { creditFields } from './erp-credit';
import { inLock } from './lock';
import {
  ALLOCATABLE_CASE_STATES,
  DECISION_LABELS,
  OPEN_LINE_STATES,
  applyExpectedDate,
  checkDecision,
  isComplete,
  parseExpectedDate,
  unfilled,
  type Decision,
} from './rules';

/** Staff actions on shortage cases. Each one runs under the prep queue lock. */

type Tx = Prisma.TransactionClient;
export type ActionResult =
  | { ok: true; message?: string; jobIds: string[]; execute?: string }
  | { ok: false; message: string; stale?: boolean };

const STALE: ActionResult = { ok: false, stale: true, message: 'تغيّرت حالة الطلب. تم تحديث الصفحة' };
const fail = (message: string): ActionResult => ({ ok: false, message });

/** Runs `work` on the case only if it is still the version the page showed. */
const onCase = (caseId: string, version: number, work: (tx: Tx, row: CaseWithLines) => Promise<ActionResult>) =>
  inLock(async (tx) => {
    const row = await findCase(tx, caseId);
    if (!row || row.version !== version) return STALE;
    return work(tx, row);
  });

// ------------------------------------------------------------------ sourcing

export type SourcingResult = { lineId: string; result: 'expected' | 'unavailable'; date?: unknown; note?: string | null };

export function setSourcing(caseId: string, version: number, input: SourcingResult, actor: Actor): Promise<ActionResult> {
  return onCase(caseId, version, async (tx, row) => {
    const line = row.lines.find((entry) => entry.id === input.lineId);
    if (!line || unfilled(line) === 0 || !(ALLOCATABLE_CASE_STATES as string[]).includes(row.state)) return STALE;
    let label: string;
    if (input.result === 'expected') {
      const date = parseExpectedDate(input.date, new Date());
      if (!date.ok) return fail(date.message);
      const moved = line.expectedAt?.getTime() !== date.expectedAt.getTime();
      await tx.shortageLine.update({
        where: { id: line.id },
        data: { state: 'expected', note: input.note ?? line.note, ...applyExpectedDate(line, date.expectedAt) },
      });
      // The customer agreed to the old date, so R asks again.
      if (moved && row.decision === 'wait') await tx.shortageCase.update({ where: { id: row.id }, data: { decision: null } });
      label = `سيتوفر ${String(input.date)}`;
    } else {
      await tx.shortageLine.update({ where: { id: line.id }, data: { state: 'unavailable', note: input.note ?? line.note } });
      if (row.decision === 'wait') await tx.shortageCase.update({ where: { id: row.id }, data: { decision: null } });
      label = 'غير متوفر نهائياً';
    }
    await saveCase(tx, row, {}, { action: 'sourcing', by: actor.name, note: `${line.name}: ${label}${input.note ? ` — ${input.note}` : ''}` });
    return { ok: true, jobIds: await settleCase(tx, row.id, actor), message: 'تم الحفظ' };
  });
}

/** Pieces arrived: the oldest orders waiting for this exact variant get them. `requestId` stops a double tap counting twice. */
export function recordArrival(input: { requestId: string; variantKey: string; quantity: number }, actor: Actor): Promise<ActionResult> {
  return inLock(async (tx) => {
    if (await tx.stockArrival.findUnique({ where: { id: input.requestId }, select: { id: true } })) {
      return { ok: true, jobIds: [], message: 'سُجّل الوصول مسبقاً' };
    }
    const line = await tx.shortageLine.findFirst({
      where: {
        variantKey: input.variantKey,
        state: { in: OPEN_LINE_STATES },
        case: { merchantId: MERCHANT_ID, state: { in: ALLOCATABLE_CASE_STATES } },
      },
    });
    if (!line) return { ok: false, stale: true, message: 'لا توجد طلبات تنتظر هذه القطعة الآن' };
    const { given, remaining, jobIds } = await allocatePieces(
      tx,
      { ...identityOf(line), id: input.requestId, quantity: input.quantity, source: 'arrival' },
      actor,
    );
    const orders = given.map((entry) => `#${entry.orderNumber ?? entry.orderId}`).join('، ');
    return {
      ok: true,
      jobIds,
      message: `خُصصت للطلبات: ${orders}${remaining > 0 ? `. الباقي ${remaining}: أضفه إلى مخزون سلة من صفحة الجرد` : ''}`,
    };
  });
}

// ----------------------------------------------------------------- decisions

export function decide(caseId: string, version: number, decision: Decision, note: string | null, actor: Actor): Promise<ActionResult> {
  return onCase(caseId, version, async (tx, row) => {
    const shelfItems = Array.isArray(row.shelfItems) ? (row.shelfItems as unknown as PrepItem[]) : [];
    const check = checkDecision({
      decision,
      state: row.state,
      shelfState: row.shelfState,
      lines: row.lines,
      hasAvailable: shelfItems.length > 0 || row.lines.some((line) => line.quantityAllocated > 0),
    });
    if (!check.ok) return fail(check.message);
    const event = { action: 'decision', by: actor.name, note: `${DECISION_LABELS[decision]}${note ? ` — ${note}` : ''}` };
    const fields = { decision, decisionByName: actor.name, decisionAt: new Date(), decisionNote: note, lastError: null };
    if (decision === 'wait') {
      await saveCase(tx, row, { ...fields, state: 'waiting_stock' }, event);
      return { ok: true, jobIds: await settleCase(tx, row.id, actor), message: 'سُجّل القرار' };
    }
    if (decision === 'ship_available') {
      const saved = await saveCase(tx, row, fields, event);
      return { ok: true, jobIds: [await releaseCase(tx, saved, 'شحن القطع المتوفرة بموافقة العميلة.', actor)], message: 'عاد الطلب للتجهيز بالقطع المتوفرة' };
    }
    await saveCase(tx, row, { ...fields, state: 'processing' }, event);
    return { ok: true, jobIds: [], execute: row.id };
  });
}

/** A person checked Salla after an unclear write: it was done there, or it was not. */
export function resolveStaff(caseId: string, version: number, done: boolean, actor: Actor): Promise<ActionResult> {
  return onCase(caseId, version, async (tx, row) => {
    if (row.state !== 'needs_staff') return STALE;
    if (!done) {
      if (row.lines.some((line) => line.removal === 'done')) {
        return fail('حُذفت قطعة من الطلب في سلة فعلاً. أكمل حذف الباقي في سلة ثم اختر «تم في سلة»');
      }
      await tx.shortageLine.updateMany({ where: { caseId: row.id, removal: { in: ['requested', 'unknown'] } }, data: { removal: 'none' } });
      const saved = await saveCase(tx, row, { state: 'awaiting_decision', decision: null, lastError: null }, { action: 'staff_not_done', by: actor.name });
      return { ok: true, jobIds: await settleCase(tx, saved.id, actor), message: 'عاد الطلب لقرار جديد' };
    }
    const manualRefund = { refundStatus: 'manual', refundError: 'راجع المبلغ المستحق في سلة واسترجعه يدوياً.' };
    if (row.decision === 'cancel_order') {
      await saveCase(tx, row, manualRefund, { action: 'staff_done', by: actor.name });
      return { ok: true, jobIds: await closeCancelled(tx, row, actor, { restocked: true, note: 'أُكد الإلغاء في سلة' }), message: 'أُغلق الطلب' };
    }
    for (const line of row.lines) {
      const missing = unfilled(line);
      if (missing === 0) continue;
      await tx.shortageLine.update({
        where: { id: line.id },
        data: {
          state: 'refunded',
          removal: 'done',
          stockFix: 'pending',
          stockFixQuantity: missing,
          ...(await creditFields(tx, row, line, missing, row.decisionAt ?? row.createdAt)),
        },
      });
    }
    const saved = await saveCase(tx, row, manualRefund, { action: 'staff_done', by: actor.name });
    return { ok: true, jobIds: [await releaseCase(tx, saved, 'حُذفت القطعة غير المتوفرة وعاد باقي الطلب للتجهيز.', actor)], message: 'عاد باقي الطلب للتجهيز' };
  });
}

export function markRefunded(caseId: string, version: number, actor: Actor): Promise<ActionResult> {
  return onCase(caseId, version, async (tx, row) => {
    if (!['manual', 'failed', 'unknown'].includes(row.refundStatus)) return STALE;
    // Pieces a person removed in Salla: the sale may have been invoiced before or after that.
    for (const line of row.lines.filter((entry) => entry.erpCredit === 'awaiting')) {
      await tx.shortageLine.update({
        where: { id: line.id },
        data: await creditFields(tx, row, line, line.erpCreditQuantity, row.closedAt ?? row.createdAt),
      });
    }
    await saveCase(tx, row, { refundStatus: 'refunded', refundedAt: new Date(), refundError: null }, { action: 'refund_marked', by: actor.name });
    return { ok: true, jobIds: [], message: 'سُجّل الاسترجاع' };
  });
}

export function markStockFixed(caseId: string, version: number, lineId: string, actor: Actor): Promise<ActionResult> {
  return onCase(caseId, version, async (tx, row) => {
    const line = row.lines.find((entry) => entry.id === lineId);
    if (line?.stockFix !== 'failed') return STALE;
    await tx.shortageLine.update({ where: { id: line.id }, data: { stockFix: 'done', stockFixError: null } });
    await saveCase(tx, row, {}, { action: 'stock_marked', by: actor.name, note: line.name });
    return { ok: true, jobIds: [], message: 'تم' };
  });
}

// ------------------------------------------------------ supplementary shipment

export function shipSupplement(
  caseId: string,
  version: number,
  input: { courier: string; tracking: string },
  actor: Actor,
): Promise<ActionResult> {
  return onCase(caseId, version, async (tx, row) => {
    if (row.state !== 'supplement' || row.supplementState !== 'ready' || !isComplete(row.lines)) {
      return fail('القطعة الناقصة لم تصل بعد');
    }
    await tx.shortageLine.updateMany({ where: { caseId: row.id, state: 'allocated' }, data: { state: 'shipped' } });
    await tx.orderPrepUnavailableItem.updateMany({
      where: { merchantId: row.merchantId, orderId: row.orderId, resolvedAt: null },
      data: { resolvedAt: new Date(), resolvedById: actor.id, resolvedByName: actor.name, resolution: 'found' },
    });
    await saveCase(
      tx,
      row,
      {
        state: 'closed',
        closedAt: new Date(),
        supplementState: 'shipped',
        supplementCourier: input.courier,
        supplementTracking: input.tracking,
        supplementShippedAt: new Date(),
      },
      { action: 'supplement_shipped', by: actor.name, note: `${input.courier} ${input.tracking}` },
    );
    return { ok: true, jobIds: [], message: 'سُجّلت الشحنة التكميلية' };
  });
}

/**
 * The rest already shipped and the customer no longer waits. The order may be
 * invoiced by now, so the piece is removed and refunded in Salla by a person.
 */
export async function refundSupplement(caseId: string, version: number, actor: Actor): Promise<ActionResult> {
  // The price is read while the piece is still in the order; the ERP credit note needs it.
  const open = await prisma.shortageCase.findUnique({ where: { id: caseId }, select: { merchantId: true, orderId: true } });
  if (!open) return STALE;
  const live = await productionEngineDeps.fetchLive(open.merchantId, open.orderId);
  if (live.kind !== 'ok') return fail('تعذر قراءة الطلب من سلة. حاول مرة أخرى بعد قليل');
  const prices = new Map(liveLines(live.detail).map((line) => [line.id, line.unitPrice]));
  return onCase(caseId, version, async (tx, row) => {
    if (row.state !== 'supplement' || row.supplementState === 'shipped') return STALE;
    const jobIds: string[] = [];
    await saveCase(
      tx,
      row,
      {
        state: 'closed',
        closedAt: new Date(),
        supplementState: 'none',
        refundStatus: 'manual',
        refundAmount: null,
        refundError: 'شُحن باقي الطلب. احذف القطعة واسترجع قيمتها من سلة يدوياً، ثم اخصمها من المخزون إن أعادتها سلة.',
      },
      { action: 'supplement_refund', by: actor.name },
    );
    for (const line of row.lines) {
      if (['refunded', 'cancelled', 'shipped'].includes(line.state)) continue;
      await tx.shortageLine.update({
        where: { id: line.id },
        data: {
          state: 'refunded',
          refundUnitPrice: prices.get(line.itemId) ?? null,
          erpCredit: 'awaiting',
          erpCreditQuantity: line.quantityMissing,
        },
      });
      if (line.quantityAllocated > 0) {
        const freed = await allocatePieces(tx, { ...identityOf(line), quantity: line.quantityAllocated, source: 'freed' }, actor);
        jobIds.push(...freed.jobIds);
      }
    }
    await tx.orderPrepUnavailableItem.updateMany({
      where: { merchantId: row.merchantId, orderId: row.orderId, resolvedAt: null },
      data: { resolvedAt: new Date(), resolvedById: actor.id, resolvedByName: actor.name, resolution: 'refunded' },
    });
    return { ok: true, jobIds, message: 'نُقل إلى الاسترجاعات' };
  });
}

// --------------------------------------------------------- the packer's shelf

export type ShelfTask = {
  id: string;
  version: number;
  kind: 'store' | 'restock';
  orderId: string;
  orderNumber: string;
  items: PrepItem[];
};

const toTask = (row: CaseWithLines): ShelfTask => ({
  id: row.id,
  version: row.version,
  kind: row.shelfState === 'to_restock' ? 'restock' : 'store',
  orderId: row.orderId,
  orderNumber: row.orderNumber ?? row.orderId,
  items: (Array.isArray(row.shelfItems) ? row.shelfItems : []) as unknown as PrepItem[],
});

/** The packer's open shelf task; `claim` also hands out one that nobody holds. */
export async function nextShelfTask(user: { id: string; name: string }, claim: boolean): Promise<ShelfTask | null> {
  const open = { merchantId: MERCHANT_ID, shelfState: { in: ['to_store', 'to_restock'] } };
  const include = { lines: true } as const;
  // Every phone asks this every few seconds, so the queue lock is only taken to claim.
  const mine = await prisma.shortageCase.findFirst({ where: { ...open, shelfOwnerId: user.id }, orderBy: { shelfClaimedAt: 'asc' }, include });
  if (mine) return toTask(mine);
  if (!claim || (await prisma.shortageCase.count({ where: { ...open, shelfOwnerId: null } })) === 0) return null;
  return inLock(async (tx) => {
    const free = await tx.shortageCase.findFirst({ where: { ...open, shelfOwnerId: null }, orderBy: { updatedAt: 'asc' }, include });
    if (!free) return null;
    return toTask(await saveCase(tx, free, { shelfOwnerId: user.id, shelfOwnerName: user.name, shelfClaimedAt: new Date() }));
  });
}

export function finishShelfTask(caseId: string, user: { id: string; name: string }): Promise<ActionResult> {
  return inLock(async (tx) => {
    const row = await findCase(tx, caseId);
    if (!row || row.shelfOwnerId !== user.id) return STALE;
    const free = { shelfOwnerId: null, shelfOwnerName: null, shelfClaimedAt: null };
    if (row.shelfState === 'to_restock') {
      await saveCase(tx, row, { ...free, shelfState: 'restocked' }, { action: 'restocked', by: user.name });
      return { ok: true, jobIds: [] };
    }
    if (row.shelfState !== 'to_store') return STALE;
    await saveCase(tx, row, { ...free, shelfState: 'stored', storedAt: new Date() }, { action: 'stored', by: user.name });
    return { ok: true, jobIds: await settleCase(tx, row.id, user) };
  });
}
