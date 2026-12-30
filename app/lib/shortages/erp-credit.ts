import type { Prisma, SallaOrder, ShortageLine } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getERPAccessToken } from '@/app/lib/erp-auth';
import { postInvoiceToERP, transformOrderToERPInvoice } from '@/app/lib/erp-invoice';
import { getERPCurrencySyncBlockReason } from '@/lib/erp-currency';
import { hasSuccessfulERPSync } from '@/lib/erp-order-sync';
import { log } from '@/app/lib/logger';
import { saveCase, type Actor } from './cases';
import { inLock } from './lock';
import { OPEN_CREDIT_STATES, creditStateAfterRemoval, isDefiniteErpRefusal, planCredit, type CreditPlan } from './erp-credit-rules';

/** The ERP side of a shortage refund: which refunds need a credit note, and sending it. */

type Db = Prisma.TransactionClient;

/** Line fields to save once `quantity` pieces are out of the Salla order. */
export async function creditFields(
  db: Db,
  row: { merchantId: string; orderId: string },
  line: Pick<ShortageLine, 'refundUnitPrice' | 'erpCredit' | 'erpCreditQuantity'>,
  quantity: number,
  removalStartedAt: Date,
) {
  const order = await db.sallaOrder.findFirst({
    where: { merchantId: row.merchantId, orderId: row.orderId },
    select: { erpSyncedAt: true, erpInvoiceId: true },
  });
  const erpCredit = creditStateAfterRemoval({
    saleSentAt: order && hasSuccessfulERPSync(order) ? order.erpSyncedAt : null,
    removalStartedAt,
    unitPrice: line.refundUnitPrice === null ? null : Number(line.refundUnitPrice),
  });
  // A line can be short twice; pieces not credited yet stay in the next credit note.
  const open = OPEN_CREDIT_STATES.includes(line.erpCredit);
  if (erpCredit === 'not_needed') {
    return ['none', 'awaiting'].includes(line.erpCredit) ? { erpCredit, erpCreditQuantity: 0 } : {};
  }
  return { erpCredit, erpCreditQuantity: quantity + (open ? line.erpCreditQuantity : 0), erpCreditError: null };
}

const openCases = {
  include: { lines: { where: { erpCredit: { in: OPEN_CREDIT_STATES } }, orderBy: { createdAt: 'asc' } } },
} satisfies Prisma.ShortageCaseDefaultArgs;
type CreditCase = Prisma.ShortageCaseGetPayload<typeof openCases>;

const planFor = (row: CreditCase, order: Pick<SallaOrder, 'currency' | 'erpInvoiceId'> | null): CreditPlan =>
  planCredit(
    row.lines.map((line) => ({
      erpCredit: line.erpCredit,
      name: line.size ? `${line.name} (${line.size})` : line.name,
      sku: line.sku,
      quantity: line.erpCreditQuantity,
      unitPrice: line.refundUnitPrice === null ? null : Number(line.refundUnitPrice),
      error: line.erpCreditError,
      updatedAt: line.updatedAt,
    })),
    {
      amount: row.refundAmount === null ? null : Number(row.refundAmount),
      currency: row.refundCurrency,
      orderCurrency: order?.currency ?? null,
      saleInvoiceId: order?.erpInvoiceId ?? null,
    },
    new Date(),
  );

export type ShortageCredit = { row: CreditCase; order: SallaOrder | null; plan: CreditPlan };

export async function listShortageCredits(): Promise<ShortageCredit[]> {
  const rows = await prisma.shortageCase.findMany({
    where: { lines: { some: { erpCredit: { in: OPEN_CREDIT_STATES } } } },
    ...openCases,
    orderBy: { createdAt: 'asc' },
  });
  if (rows.length === 0) return [];
  const orders = await prisma.sallaOrder.findMany({ where: { orderId: { in: rows.map((row) => row.orderId) } } });
  const byKey = new Map(orders.map((order) => [`${order.merchantId}:${order.orderId}`, order]));
  return rows.map((row) => {
    const order = byKey.get(`${row.merchantId}:${row.orderId}`) ?? null;
    return { row, order, plan: planFor(row, order) };
  });
}

/** Whether the shortage cycle took refunded pieces out of this order. */
export async function hasShortageCredit(merchantId: string, orderId: string): Promise<boolean> {
  return (await prisma.shortageLine.count({ where: { erpCredit: { not: 'none' }, case: { merchantId, orderId } } })) > 0;
}

export type CreditResult =
  | { ok: true; order: SallaOrder; erpInvoiceId: string; message: string }
  | { ok: false; status: 404 | 409 | 502; message: string };

/**
 * Sends the credit note. The lines are claimed before ERP is called, so two
 * clicks never credit twice, and an unclear answer is left for a person.
 */
export async function sendShortageCredit(caseId: string, actor: Actor): Promise<CreditResult> {
  const row = await prisma.shortageCase.findUnique({ where: { id: caseId }, ...openCases });
  if (!row || row.lines.length === 0) return { ok: false, status: 409, message: 'لا يوجد مرتجع معلّق لهذا الطلب. حدّث الصفحة' };
  const order = await prisma.sallaOrder.findFirst({ where: { merchantId: row.merchantId, orderId: row.orderId } });
  if (!order) return { ok: false, status: 404, message: 'لم يتم العثور على الطلب داخل قاعدة البيانات.' };
  const plan = planFor(row, order);
  if (!plan.canSend) return { ok: false, status: 409, message: `${plan.label}: ${plan.message}` };
  if (!hasSuccessfulERPSync(order)) return { ok: false, status: 409, message: 'فاتورة البيع الأصلية غير مسجلة في ERP.' };
  const currencyBlock = getERPCurrencySyncBlockReason(order.currency, order.rawOrder);
  if (currencyBlock) return { ok: false, status: 409, message: currencyBlock };

  // Everything that can fail safely happens before the claim.
  let payload;
  try {
    payload = await transformOrderToERPInvoice(
      { ...order, statusSlug: 'refund', statusName: 'refund' },
      {
        returnedItems: row.lines.map((line) => ({
          sku: line.sku!.trim(),
          quantity: line.erpCreditQuantity,
          price: Number(line.refundUnitPrice),
        })),
        invoiceDate: new Date(),
        returnReference: order.erpInvoiceId,
      },
    );
    await getERPAccessToken();
  } catch (error) {
    return { ok: false, status: 502, message: `لم يُرسل المرتجع: ${error instanceof Error ? error.message : String(error)}` };
  }

  const claimed = await inLock(async (tx) => {
    let count = 0;
    for (const line of row.lines) {
      const { count: one } = await tx.shortageLine.updateMany({
        where: { id: line.id, erpCredit: line.erpCredit, erpCreditQuantity: line.erpCreditQuantity, updatedAt: line.updatedAt },
        data: { erpCredit: 'posting', erpCreditError: null },
      });
      count += one;
    }
    if (count !== row.lines.length) throw new ChangedError();
    return true;
  }).catch((error) => {
    if (error instanceof ChangedError) return false;
    throw error;
  });
  if (!claimed) return { ok: false, status: 409, message: 'تغيّر هذا المرتجع أو يجري إرساله الآن. حدّث الصفحة' };

  const result = await postInvoiceToERP(payload);
  const erpInvoiceId = String(result.erpInvoiceId ?? '').trim();
  const posted = result.success && erpInvoiceId !== '';
  const error = posted ? null : result.success ? 'لم يُرجع ERP رقم فاتورة المرتجع' : result.error || result.message || 'خطأ غير معروف';
  // A negative invoice number is ERP's own refusal and comes back as both fields.
  const refused = !posted && !result.success && (isDefiniteErpRefusal(error!) || result.message === result.error);

  await inLock(async (tx) => {
    for (const line of row.lines) {
      await tx.shortageLine.update({
        where: { id: line.id },
        data: posted
          ? {
              erpCredit: 'posted',
              erpCreditQuantity: 0,
              erpCreditAt: new Date(),
              erpCreditInvoiceId: [line.erpCreditInvoiceId, erpInvoiceId].filter(Boolean).join(','),
            }
          : { erpCredit: refused ? line.erpCredit : 'unknown', erpCreditError: error!.slice(0, 500) },
      });
    }
    if (posted) await saveCase(tx, row, {}, { action: 'erp_credit', by: actor.name, note: `مرتجع ERP ${erpInvoiceId}` });
  });
  if (posted) return { ok: true, order, erpInvoiceId, message: `أُرسل مرتجع القطعة إلى ERP (رقم ${erpInvoiceId}).` };
  log.warn('Shortage credit note failed', { caseId, orderId: row.orderId, refused, error });
  return {
    ok: false,
    status: 502,
    message: refused ? `رفض ERP المرتجع: ${error}` : `نتيجة الإرسال غير مؤكدة (${error}). ابحث عن المرتجع في ERP قبل إعادة الإرسال.`,
  };
}

class ChangedError extends Error {}

/**
 * The accountant's answer without sending: the credit note is already in ERP or
 * not needed (`recorded`), or an unclear attempt never arrived (`retry`).
 */
export async function settleShortageCredit(caseId: string, outcome: 'recorded' | 'retry', actor: Actor): Promise<{ ok: boolean; message: string }> {
  return inLock(async (tx) => {
    const row = await tx.shortageCase.findUnique({ where: { id: caseId }, ...openCases });
    const plan = row && row.lines.length > 0 ? planFor(row, null) : null;
    const sending = plan && !plan.unclear && row!.lines.some((line) => line.erpCredit === 'posting');
    if (!row || !plan || sending || (outcome === 'retry' && !plan.unclear)) {
      return { ok: false, message: 'تغيّرت حالة هذا المرتجع. حدّث الصفحة' };
    }
    await tx.shortageLine.updateMany({
      where: { id: { in: row.lines.map((line) => line.id) } },
      data:
        outcome === 'recorded'
          ? { erpCredit: 'dismissed', erpCreditQuantity: 0, erpCreditError: null, erpCreditAt: new Date() }
          : { erpCredit: 'needed', erpCreditError: null },
    });
    await saveCase(tx, row, {}, { action: outcome === 'recorded' ? 'erp_credit_dismissed' : 'erp_credit_retry', by: actor.name });
    return { ok: true, message: outcome === 'recorded' ? 'أُزيل من القائمة دون إرسال.' : 'أصبح جاهزاً لإعادة الإرسال.' };
  });
}
