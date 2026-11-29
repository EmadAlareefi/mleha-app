import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { isAjexReturnRequest } from '@/lib/returns/return-provider';

/**
 * Voids the SMSA return waybill of a cancelled return request.
 *
 * Salla issues these waybills (`create_return_policy`) on the store's own SMSA
 * account, so our SMSA key can cancel them through the C2B API. They are always
 * real shipments, so this talks to SMSA production directly with
 * SMSA_PRODUCTION_API_KEY, whatever environment the shared SMSA client in
 * app/lib/smsa-api.ts is set to (it defaults to sandbox).
 */

const SMSA_PRODUCTION_BASE = 'https://ecomapis.smsaexpress.com';

export type VoidLabelResult = { ok: true; message: string } | { ok: false; error: string; notFound?: boolean };

export async function voidSmsaReturnWaybill(awb: string): Promise<VoidLabelResult> {
  const apiKey = process.env.SMSA_PRODUCTION_API_KEY?.trim();
  if (!apiKey) return { ok: false, error: 'SMSA_PRODUCTION_API_KEY is not configured' };
  try {
    const response = await fetch(`${SMSA_PRODUCTION_BASE}/api/c2b/cancel/${encodeURIComponent(awb)}`, {
      method: 'POST',
      headers: { Accept: 'application/json', ApiKey: apiKey },
      signal: AbortSignal.timeout(15000),
    });
    const text = await response.text().catch(() => '');
    if (!response.ok) {
      return { ok: false, notFound: response.status === 404, error: `SMSA ${response.status}: ${text.slice(0, 300)}` };
    }
    return { ok: true, message: text.slice(0, 300) || 'cancelled' };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'SMSA request failed' };
  }
}

async function appendAudit(id: string, entry: Record<string, unknown>) {
  await prisma.$transaction(async (tx) => {
    const current = await tx.returnRequest.findUnique({ where: { id }, select: { processingAudit: true } });
    const audit = Array.isArray(current?.processingAudit) ? (current!.processingAudit as unknown[]) : [];
    await tx.returnRequest.update({ where: { id }, data: { processingAudit: [...audit, entry] as any } });
  });
}

/** Voids the waybill and records the outcome on the request's timeline. Never throws. */
export async function voidReturnLabelForRequest(id: string, awb: string, source: string): Promise<VoidLabelResult> {
  const result = await voidSmsaReturnWaybill(awb);
  if (result.ok) {
    log.info('Voided SMSA return waybill of cancelled request', { returnRequestId: id, awb, source });
  } else {
    log.warn('Failed to void SMSA return waybill of cancelled request', { returnRequestId: id, awb, source, error: result.error });
  }
  await appendAudit(id, {
    at: new Date().toISOString(),
    step: 'return_label',
    result: result.ok ? 'ok' : 'failed',
    by: 'system',
    details: result.ok
      ? { note: `أُلغيت بوليصة الإرجاع ${awb} لدى سمسا`, trackingNumber: awb }
      : { error: `تعذر إلغاء بوليصة الإرجاع ${awb} لدى سمسا: ${result.error}`, trackingNumber: awb },
  }).catch((error) => log.error('Failed to record return label void', { returnRequestId: id, error }));
  return result;
}

const LATE_LABEL_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Salla issues the waybill asynchronously, so it can arrive after the customer
 * already cancelled. Called for every return shipment Salla reports: when the
 * tracking number belongs to no request and the order has a request cancelled
 * before its waybill existed, void it — but only when that match is
 * unambiguous (no open request on the order is still waiting for a waybill).
 */
export async function voidLateLabelOfCancelledRequest(input: {
  merchantId: string;
  orderIds: Array<string | null | undefined>;
  trackingNumber: string | null | undefined;
}): Promise<void> {
  try {
    const awb = input.trackingNumber?.trim();
    const orderIds = Array.from(new Set(input.orderIds.map((value) => (value == null ? '' : String(value).trim())).filter(Boolean)));
    if (!awb || orderIds.length === 0) return;

    const owner = await prisma.returnRequest.findFirst({ where: { smsaTrackingNumber: awb }, select: { id: true } });
    if (owner) return;

    const requests = await prisma.returnRequest.findMany({
      where: {
        merchantId: input.merchantId,
        OR: orderIds.flatMap((value) => [{ orderId: value }, { orderNumber: value }]),
        createdAt: { gte: new Date(Date.now() - LATE_LABEL_WINDOW_MS) },
      },
      select: { id: true, status: true, smsaTrackingNumber: true, smsaResponse: true },
    });
    const waiting = requests.filter((request) => !request.smsaTrackingNumber);
    const cancelled = waiting.filter((request) => request.status === 'cancelled');
    const openWaiting = waiting.filter((request) => !['cancelled', 'rejected'].includes(request.status));
    if (cancelled.length !== 1 || openWaiting.length > 0) return;
    const target = cancelled[0];
    if (isAjexReturnRequest(target.smsaResponse)) return;

    // Keep the number on the cancelled row so staff can see which waybill it was
    // and a re-delivered webhook does not void it twice.
    await prisma.returnRequest
      .update({ where: { id: target.id }, data: { smsaTrackingNumber: awb, smsaAwbNumber: awb } })
      .catch((error) => log.warn('Could not store late waybill on cancelled request', { returnRequestId: target.id, error }));
    await voidReturnLabelForRequest(target.id, awb, 'late-label');
  } catch (error) {
    log.error('Late return label void failed', { merchantId: input.merchantId, error });
  }
}
