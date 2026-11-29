/**
 * One-off for a return fee change: reprices open requests that have a return
 * piece and still carry the previous fee (--from, in SAR) to the current fee.
 * Used 2026-11-29 for 60 → 80 and back (--from=80).
 *
 * A request is touched only when:
 * - its stored fee is the --from fee (default 60 SAR),
 * - it is not completed, cancelled or rejected,
 * - its refund has not been sent (refundSettled) and is not processing,
 * - no ERP fee invoice was posted for it yet, and
 * - recomputing it changes nothing except the fee shift.
 * Anything else that would change is listed, not written.
 *
 * Usage: node --import tsx scripts/reprice-open-return-fees.ts [--from=80] [--apply]
 * Local dev points at the production database: run --apply only with approval.
 */
import { loadEnvConfig } from '@next/env';
import process from 'process';

loadEnvConfig(process.cwd());

const APPLY = process.argv.includes('--apply');
const FROM_SAR = Number(process.argv.find((a) => a.startsWith('--from='))?.slice(7) ?? 60);
const CLOSED = ['completed', 'cancelled', 'rejected'];

async function main() {
  const { prisma } = await import('@/lib/prisma');
  const { repriceRequest, refundSettled } = await import('@/app/lib/returns/reprice');
  const { storedRequestAmounts } = await import('@/lib/returns/request-financials');
  const { getProcessingFee, convertSarFeeToCurrency } = await import('@/lib/returns/fees');

  const requests = await prisma.returnRequest.findMany({
    where: { status: { notIn: CLOSED }, type: { in: ['return', 'mixed'] } },
    include: { items: true },
    orderBy: { createdAt: 'asc' },
  });

  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const toApply: string[] = [];
  const skipped: string[] = [];

  for (const r of requests) {
    const rate = num(r.feeExchangeRate) || 1;
    const newFee = convertSarFeeToCurrency(getProcessingFee('return'), rate);
    const fee = num(r.returnFee);
    if (fee === newFee) continue;

    const label = `${r.orderNumber} (${r.id}) ${r.status} refund=${r.refundStatus}`;
    const reasons: string[] = [];
    if (refundSettled(r.refundStatus)) reasons.push('refund already sent');
    if (r.processingStatus === 'processing') reasons.push('processing now');
    if (r.erpFeeSyncedAt) reasons.push('ERP fee invoice posted');
    if (fee === null || Math.abs(fee * rate - FROM_SAR) > 0.5) reasons.push(`not the ${FROM_SAR} SAR fee`);

    const amounts = storedRequestAmounts({
      items: r.items,
      shippingAmount: r.shippingAmount,
      currency: r.currency,
      feeExchangeRate: r.feeExchangeRate,
      couponAmountOverride: r.couponAmountOverride,
    });
    const oldRefund = num(r.totalRefundAmount);
    if (amounts.type !== r.type) reasons.push(`type mismatch (pieces say ${amounts.type})`);
    if (fee !== null && oldRefund !== null) {
      const expected = Math.round((oldRefund - (newFee - fee)) * 100) / 100;
      if (Math.max(0, expected) !== amounts.totalRefundAmount) {
        reasons.push(`refund would also change for another reason: ${oldRefund} → ${amounts.totalRefundAmount}`);
      }
    }

    const line = `${label}: fee ${fee} → ${newFee}, refund ${oldRefund} → ${amounts.totalRefundAmount}`;
    if (reasons.length) skipped.push(`${line}  [skip: ${reasons.join('; ')}]`);
    else toApply.push(r.id), console.log(`${APPLY ? 'APPLY' : 'would apply'} ${line}`);
  }

  console.log(`\n${toApply.length} to update, ${skipped.length} skipped`);
  skipped.forEach((s) => console.log(`  ${s}`));

  if (APPLY) {
    for (const id of toApply) await repriceRequest(id);
    console.log(`updated ${toApply.length}`);
  }
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
