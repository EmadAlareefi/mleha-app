/**
 * When a refunded missing piece needs its own ERP credit note. The sale invoice
 * is built from what Salla shows when it is sent, so a piece removed before
 * that is never invoiced, and one removed after it must be credited.
 *
 * none | awaiting (a person still has to remove it in Salla) | not_needed |
 * needed | check (invoiced around the time of the removal) | posting | unknown
 * (sent, result unclear) | posted | dismissed (staff recorded it themselves)
 */
export type ErpCreditState = 'not_needed' | 'needed' | 'check';

/** Shown in the accountant's refund queue. */
export const OPEN_CREDIT_STATES = ['needed', 'check', 'posting', 'unknown'];

export function creditStateAfterRemoval(input: {
  /** When the sale went to ERP; null when it has not. */
  saleSentAt: Date | null;
  /** The piece was still in the order until at least this moment. */
  removalStartedAt: Date;
  unitPrice: number | null;
}): ErpCreditState {
  // A free piece is never on the ERP invoice.
  if (!input.saleSentAt || input.unitPrice === 0) return 'not_needed';
  return input.saleSentAt < input.removalStartedAt ? 'needed' : 'check';
}

export type CreditLine = {
  erpCredit: string;
  name: string;
  sku: string | null;
  quantity: number;
  unitPrice: number | null;
  error: string | null;
  updatedAt: Date;
};

const POSTING_GIVE_UP_MS = 5 * 60_000;
const round = (value: number) => Math.round(value * 100) / 100;

export type CreditPlan = {
  total: number | null;
  status: 'ready' | 'waiting' | 'error';
  label: string;
  message: string;
  canSend: boolean;
  /** The last attempt may have reached ERP: a person looks before it is sent again. */
  unclear: boolean;
};

/** One credit note covers every open line of a case. */
export function planCredit(
  lines: CreditLine[],
  refund: { amount: number | null; currency: string | null; orderCurrency: string | null; saleInvoiceId: string | null },
  now: Date,
): CreditPlan {
  const pieces = lines.map((line) => `${line.name} ×${line.quantity}`).join('، ');
  const priced = lines.every((line) => line.unitPrice !== null && line.unitPrice > 0);
  const total = priced ? round(lines.reduce((sum, line) => sum + line.unitPrice! * line.quantity, 0)) : null;
  const blocked = (label: string, message: string): CreditPlan => ({ total, status: 'error', label, message, canSend: false, unclear: false });

  const posting = lines.filter((line) => line.erpCredit === 'posting');
  if (posting.length > 0 && posting.every((line) => now.getTime() - line.updatedAt.getTime() < POSTING_GIVE_UP_MS)) {
    return { total, status: 'waiting', label: 'جاري الإرسال', message: pieces, canSend: false, unclear: false };
  }
  if (posting.length > 0 || lines.some((line) => line.erpCredit === 'unknown')) {
    const error = lines.find((line) => line.error)?.error;
    return {
      ...blocked('نتيجة الإرسال غير مؤكدة', `${pieces}. ابحث عن المرتجع في ERP قبل إعادة الإرسال.${error ? ` (${error})` : ''}`),
      unclear: true,
    };
  }
  if (total === null) return blocked('سجّله يدوياً في ERP', `${pieces}: سعر القطعة وقت الاسترجاع غير معروف.`);
  if (lines.some((line) => !line.sku?.trim())) return blocked('سجّله يدوياً في ERP', `${pieces}: رقم SKU مفقود.`);
  // What the customer got back is the truth; a different amount needs a person.
  const comparable = refund.amount !== null && refund.amount > 0 && (!refund.currency || !refund.orderCurrency || refund.currency === refund.orderCurrency);
  if (comparable && Math.abs(refund.amount! - total) > 0.05) {
    return blocked('سجّله يدوياً في ERP', `${pieces}: قيمة القطع ${total} لكن المسترجع للعميلة ${refund.amount}.`);
  }
  const error = lines.find((line) => line.error)?.error;
  if (error) return { total, status: 'error', label: 'فشل سابقاً وقابل لإعادة المحاولة', message: `${pieces}. ${error}`, canSend: true, unclear: false };
  if (lines.some((line) => line.erpCredit === 'check')) {
    return {
      total,
      status: 'waiting',
      label: 'راجع فاتورة البيع أولاً',
      message: `${pieces}. أُرسلت فاتورة البيع${refund.saleInvoiceId ? ` ${refund.saleInvoiceId}` : ''} قريباً من وقت حذف القطعة. إن كانت القطعة في الفاتورة فأرسل المرتجع، وإلا اختر «مسجل يدوياً / لا يلزم إرساله».`,
      canSend: true,
      unclear: false,
    };
  }
  return { total, status: 'ready', label: 'جاهز لإرسال مرتجع القطعة', message: `${pieces}. استُرجعت قيمتها بعد إرسال فاتورة البيع.`, canSend: true, unclear: false };
}

/** ERP answered and refused, so nothing was recorded. Anything else may have gone through. */
export function isDefiniteErpRefusal(error: string): boolean {
  // 530: Cloudflare could not reach the ERP machine at all.
  return /^ERP API returned (4\d\d|530)\b/.test(error) || error.includes('not configured');
}
