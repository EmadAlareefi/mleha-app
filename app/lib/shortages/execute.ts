import { Prisma, type ShortageLine } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { STATUS_IDS } from '@/SALLA_ORDER_STATUSES';
import { lockPrepQueue } from '@/app/lib/order-prep/claim-lock';
import { processSyncJobsNow } from '@/app/lib/order-prep/salla-sync';
import { productionEngineDeps } from '@/app/lib/order-manage/engine-deps';
import { balanceOf, decideItemsRefund, liveLines } from '@/app/lib/order-manage/items';
import { decideRefund } from '@/app/lib/order-manage/refund';
import { getOrderManageSettings, isWriteAllowedInThisEnvironment } from '@/app/lib/order-manage/settings';
import { normalizeProduct, type CatalogProduct } from '@/app/lib/returns/exchange-catalog';
import { lineOptions } from '@/app/lib/returns/order-line-removal';
import { sallaMakeRequest } from '@/app/lib/salla-oauth';
import { decrementSallaStock } from '@/app/lib/salla-stock';
import { SallaCallError, callSalla, roundMoney } from '@/app/lib/salla-transactions';
import { closeCancelled, findCase, releaseCase, saveCase, type Actor, type CaseWithLines } from './cases';
import { creditFields } from './erp-credit';
import { isComplete, unfilled } from './rules';

/**
 * The two decisions that change the order in Salla: refund the missing piece,
 * or cancel the order. The case is moved to `processing` (hold kept) before
 * this runs. A write is recorded before it is sent and never sent again once
 * its result is unclear: the case goes to `needs_staff` instead.
 */

const TX = { maxWait: 15_000, timeout: 30_000 } as const;

const REMOVABLE_FROM = new Set(
  [
    STATUS_IDS.NEW_ORDER,
    STATUS_IDS.UNDER_REVIEW,
    STATUS_IDS.UNDER_REVIEW_A,
    STATUS_IDS.UNDER_REVIEW_X4,
    STATUS_IDS.UNDER_REVIEW_RESERVATION,
  ].map(String),
);

/** Sold-out products too, unlike the storefront catalogue: missing pieces usually are. */
export async function loadProduct(merchantId: string, productId: string): Promise<CatalogProduct | null> {
  const id = productId.replace(/\D/g, '');
  if (!id) return null;
  const body = await sallaMakeRequest<any>(merchantId, `/products/${id}`, { throwOnError: true });
  return body?.data ? normalizeProduct(body.data) : null;
}

const locked = <T>(merchantId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await lockPrepQueue(tx, merchantId);
    return work(tx);
  }, TX);

const describe = (error: unknown) => ({
  message: (error instanceof Error ? error.message : String(error)).slice(0, 500),
  unknown: !(error instanceof SallaCallError) || error.outcomeUnknown,
});

/** Nothing was written: R can decide again. */
async function giveBack(row: CaseWithLines, message: string) {
  await prisma.shortageCase.updateMany({
    where: { id: row.id, state: 'processing' },
    data: { state: 'awaiting_decision', decision: null, lastError: message, version: { increment: 1 } },
  });
  return { ok: false as const, message };
}

async function toStaff(row: CaseWithLines, message: string) {
  await prisma.shortageCase.updateMany({
    where: { id: row.id, state: 'processing' },
    data: { state: 'needs_staff', lastError: message, version: { increment: 1 } },
  });
  log.warn('Shortage case needs staff', { caseId: row.id, orderId: row.orderId, message });
  return { ok: false as const, message };
}

export type ExecuteResult = { ok: true; message: string } | { ok: false; message: string };

export async function executeDecision(caseId: string, actor: Actor): Promise<ExecuteResult> {
  const row = await prisma.shortageCase.findUnique({ where: { id: caseId }, include: { lines: true } });
  if (!row || row.state !== 'processing') return { ok: false, message: 'لم يعد هذا الطلب قيد التنفيذ' };
  if (!isWriteAllowedInThisEnvironment(row.orderId)) return giveBack(row, 'الكتابة على سلة غير مسموحة في بيئة التطوير');
  try {
    return row.decision === 'cancel_order' ? await cancelOrder(row, actor) : await refundMissing(row, actor);
  } catch (error) {
    // Unexpected (database, network): what was written is not certain.
    return toStaff(row, describe(error).message);
  }
}

async function refundMissing(row: CaseWithLines, actor: Actor): Promise<ExecuteResult> {
  const deps = productionEngineDeps;
  const live = await deps.fetchLive(row.merchantId, row.orderId);
  if (live.kind !== 'ok') return giveBack(row, 'تعذر قراءة الطلب من سلة. حاول مرة أخرى بعد قليل');
  if (!live.statusCustomId || !REMOVABLE_FROM.has(live.statusCustomId)) {
    return giveBack(row, `حالة الطلب في سلة «${live.statusName ?? '—'}» لا تسمح بحذف القطعة`);
  }

  // Everything is worked out before the first write.
  const lines = liveLines(live.detail);
  const plan: Array<{ line: ShortageLine; missing: number; unitPrice: number; method: 'PUT' | 'DELETE'; body?: unknown }> = [];
  for (const line of row.lines) {
    const missing = unfilled(line);
    if (missing === 0) continue;
    const target = lines.find((entry) => entry.id === line.itemId);
    if (!target || target.quantity < missing) return giveBack(row, `القطعة «${line.name}» تغيّرت في سلة. راجع الطلب`);
    if (target.quantity === missing) {
      plan.push({ line, missing, unitPrice: target.unitPrice, method: 'DELETE' });
      continue;
    }
    const product = await loadProduct(row.merchantId, target.productId).catch(() => null);
    const options = product ? lineOptions(product.options, target.valueIds) : null;
    if (!options) return giveBack(row, `تعذر قراءة خيارات «${line.name}» من سلة`);
    plan.push({ line, missing, unitPrice: target.unitPrice, method: 'PUT', body: { quantity: target.quantity - missing, options } });
  }
  if (plan.length === 0) return giveBack(row, 'لا توجد قطع ناقصة لاسترجاعها');

  // Kept for the ERP credit note: Salla forgets the price once the piece is gone.
  for (const op of plan) {
    await prisma.shortageLine.update({ where: { id: op.line.id }, data: { refundUnitPrice: op.unitPrice } });
  }
  const startedAt = new Date();
  let written = 0;
  for (const op of plan) {
    await prisma.shortageLine.update({ where: { id: op.line.id }, data: { removal: 'requested' } });
    try {
      await callSalla(row.merchantId, op.method, `/orders/items/${op.line.itemId}`, op.body);
    } catch (error) {
      const { message, unknown } = describe(error);
      await prisma.shortageLine.update({ where: { id: op.line.id }, data: { removal: unknown ? 'unknown' : 'none' } });
      if (!unknown && written === 0) return giveBack(row, `سلة رفضت حذف القطعة: ${message}`);
      return toStaff(row, `حذف «${op.line.name}» من سلة: ${message}`);
    }
    written += 1;
    const credit = await creditFields(prisma, row, { ...op.line, refundUnitPrice: new Prisma.Decimal(op.unitPrice) }, op.missing, startedAt);
    // Salla put the piece back on sale, but it does not exist.
    await prisma.shortageLine.update({
      where: { id: op.line.id },
      data: { removal: 'done', state: 'refunded', stockFix: 'pending', stockFixQuantity: op.missing, stockFixError: null, ...credit },
    });
  }

  const after = await deps.fetchLive(row.merchantId, row.orderId);
  if (after.kind === 'ok') await deps.syncMirror(row.merchantId, after.detail).catch(() => false);
  // The amount Salla says it owes; unknown when it could not be read back.
  const owed = after.kind === 'ok' ? balanceOf(after.detail).owed : null;
  await deps
    .addHistoryNote(row.merchantId, row.orderId, `تم حذف القطعة غير المتوفرة من الطلب بموافقة العميلة (${actor.name}).`)
    .catch(() => undefined);

  const jobIds = await locked(row.merchantId, async (tx) => {
    const current = await findCase(tx, row.id);
    if (!current || current.state !== 'processing') return [] as string[];
    const saved = await saveCase(tx, current, {
      refundStatus: owed === 0 ? 'not_needed' : owed === null ? 'manual' : 'pending',
      refundAmount: owed,
      refundCurrency: after.kind === 'ok' ? String(after.detail?.currency ?? 'SAR') : null,
      refundError: owed === null ? 'تعذر قراءة المبلغ المستحق من سلة. راجعه يدوياً.' : null,
    });
    return isComplete(saved.lines) ? [await releaseCase(tx, saved, 'حُذفت القطعة غير المتوفرة وعاد باقي الطلب للتجهيز.', actor)] : [];
  });
  await processSyncJobsNow(jobIds);
  if (owed) await runRefund(row.id);
  await fixStock(row.id);
  return { ok: true, message: owed ? `حُذفت القطعة وعاد الطلب للتجهيز. المبلغ المستحق ${owed}` : 'حُذفت القطعة وعاد الطلب للتجهيز' };
}

async function cancelOrder(row: CaseWithLines, actor: Actor): Promise<ExecuteResult> {
  const deps = productionEngineDeps;
  const live = await deps.fetchLive(row.merchantId, row.orderId);
  if (live.kind !== 'ok') return giveBack(row, 'تعذر قراءة الطلب من سلة. حاول مرة أخرى بعد قليل');
  if (!live.statusCustomId || !REMOVABLE_FROM.has(live.statusCustomId)) {
    return giveBack(row, `حالة الطلب في سلة «${live.statusName ?? '—'}» لا تسمح بالإلغاء`);
  }
  const total = roundMoney(balanceOf(live.detail).total);
  try {
    await deps.cancelOrder(row.merchantId, row.orderId);
  } catch (error) {
    const { message, unknown } = describe(error);
    return unknown ? toStaff(row, `إلغاء الطلب في سلة: ${message}`) : giveBack(row, `سلة رفضت الإلغاء: ${message}`);
  }
  await deps.markMirrorCancelled(row.merchantId, row.orderId);
  const jobIds = await locked(row.merchantId, async (tx) => {
    const current = await findCase(tx, row.id);
    if (!current || current.state !== 'processing') return [] as string[];
    await saveCase(tx, current, { refundStatus: 'pending', refundAmount: total, refundCurrency: String(live.detail?.currency ?? 'SAR') });
    return closeCancelled(tx, current, actor, { restocked: true, note: 'أُلغي الطلب بقرار العميلة' });
  });
  await processSyncJobsNow(jobIds);
  await runRefund(row.id);
  await fixStock(row.id);
  return { ok: true, message: 'أُلغي الطلب في سلة' };
}

/**
 * Sends the refund when it is safe to do so automatically, else leaves it for
 * R with the reason. Claimed before Salla is called, so it is never sent twice.
 */
export async function runRefund(caseId: string): Promise<string> {
  const row = await prisma.shortageCase.findUnique({ where: { id: caseId } });
  if (!row || row.refundStatus !== 'pending') return 'skipped';
  const amount = Number(row.refundAmount ?? 0);
  const deps = productionEngineDeps;
  const update = async (from: string, data: Record<string, unknown>) =>
    (await prisma.shortageCase.updateMany({ where: { id: caseId, refundStatus: from }, data: { ...data, version: { increment: 1 } } })).count > 0;

  let transactions, history;
  try {
    [transactions, history] = await Promise.all([
      deps.listTransactions(row.merchantId, row.orderId),
      deps.findHistoryRefunds(row.merchantId, row.orderId),
    ]);
  } catch {
    return 'retry_later';
  }
  const settings = await getOrderManageSettings();
  const autoRefundedTodaySar = await deps.autoRefundedSince(new Date(Date.now() - 86_400_000));
  const plan =
    row.decision === 'cancel_order'
      ? decideRefund({ orderTotal: amount, transactions, historyRefunds: history, settings, autoRefundedTodaySar })
      : decideItemsRefund({ amount, transactions, priorRefunds: history.length, settings, autoRefundedTodaySar });

  if (plan.action === 'not_needed') {
    await update('pending', { refundStatus: 'not_needed' });
    return 'not_needed';
  }
  if (plan.action === 'already_refunded') {
    await update('pending', { refundStatus: 'refunded', refundTransactionId: plan.transactionId, refundedAt: new Date() });
    return 'refunded';
  }
  if (plan.action === 'manual') {
    await update('pending', { refundStatus: 'manual', refundError: plan.reason });
    return 'manual';
  }
  const claimed = await update('pending', {
    refundStatus: 'requested',
    refundTransactionId: String(plan.transactionId),
    refundCurrency: plan.currency,
    refundAmount: plan.amount,
  });
  if (!claimed) return 'skipped';
  try {
    await deps.refund(row.merchantId, plan.transactionId, plan.amount, plan.currency, plan.transactionTotal);
  } catch (error) {
    const { message, unknown } = describe(error);
    await update('requested', { refundStatus: unknown ? 'unknown' : 'failed', refundError: message });
    return unknown ? 'unknown' : 'failed';
  }
  await update('requested', { refundStatus: 'refunded', refundedAt: new Date(), refundError: null });
  return 'refunded';
}

const STOCK_FIX_GIVE_UP_MS = 60 * 60_000;

/**
 * Takes missing pieces back out of Salla stock after a removal or cancel put
 * them on sale. Waits until the stock really shows them (Salla restocks a
 * little later), and hands over to staff after an hour. Sent at most once.
 */
export async function fixStock(caseId?: string): Promise<number> {
  const lines = await prisma.shortageLine.findMany({
    where: { stockFix: 'pending', ...(caseId ? { caseId } : {}) },
    include: { case: { select: { merchantId: true, orderId: true } } },
    orderBy: { updatedAt: 'asc' },
    take: 20,
  });
  let fixed = 0;
  for (const line of lines) {
    if (!isWriteAllowedInThisEnvironment(line.case.orderId)) continue;
    const settle = (from: string, stockFix: string, stockFixError: string | null) =>
      prisma.shortageLine.updateMany({ where: { id: line.id, stockFix: from }, data: { stockFix, stockFixError } });
    const waited = Date.now() - line.updatedAt.getTime() > STOCK_FIX_GIVE_UP_MS;
    const product = line.productId ? await loadProduct(line.case.merchantId, line.productId).catch(() => null) : null;
    const sku = product?.skus.find(
      (entry) => entry.optionValueIds.length === line.valueIds.length && entry.optionValueIds.every((id) => line.valueIds.includes(id)),
    );
    if (!product || !sku) {
      if (waited || (product && !sku)) await settle('pending', 'failed', 'تعذر تحديد القطعة في سلة. اخصمها من المخزون يدوياً.');
      continue;
    }
    if (sku.stock === null) {
      await settle('pending', 'done', null);
      continue;
    }
    if (sku.stock < line.stockFixQuantity) {
      if (waited) await settle('pending', 'failed', `المخزون في سلة ${sku.stock} فقط. راجعه يدوياً.`);
      continue;
    }
    if ((await settle('pending', 'requested', null)).count === 0) continue;
    const isProduct = sku.id === product.id;
    const result = await decrementSallaStock(isProduct ? 'product_id' : 'variant_id', sku.id, line.stockFixQuantity, {
      merchantId: line.case.merchantId,
    }).catch((error) => ({ ok: false as const, error: describe(error).message }));
    // A failure may still have gone through, so it is never repeated.
    await settle('requested', result.ok ? 'done' : 'failed', result.ok ? null : `${result.error}. تحقق من المخزون قبل الخصم يدوياً.`);
    if (result.ok) fixed += 1;
  }
  return fixed;
}
