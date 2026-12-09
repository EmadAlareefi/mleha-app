import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { resolveAjexStatusLabel } from '@/lib/ajex-status';
import { normalizeAjexTrackingEvent } from '@/app/lib/ajex-tracking';
import { applyAjexTrackingToShipments } from '@/app/lib/ajex-shipment-tracking';
import { applyAjexEventToReturns } from '@/app/lib/returns/auto-progress';
import { ingestSmsaPayload } from '@/app/lib/smsa-webhook-ingest';
import { releaseExchangeOrderHold, type ReleaseResult } from '@/app/lib/returns/exchange-order-flow';

/**
 * Test tool: plays a carrier tracking event for a return shipment through the
 * same code the SMSA and AJEX webhooks run, then checks the replacement-order
 * hold right away instead of waiting for the 15-minute cron.
 *
 * It writes real data (live status, received, Salla release), so it is off in
 * Production unless CARRIER_SIMULATOR=1.
 */

export type SimulatorCarrier = 'smsa' | 'ajex';

export interface SimulatorEvent {
  code: string;
  label: string;
}

export const SIMULATOR_EVENTS: Record<SimulatorCarrier, SimulatorEvent[]> = {
  smsa: [
    { code: 'PU', label: 'تم استلام الشحنة' },
    { code: 'PUX', label: 'تعذر الاستلام' },
    { code: 'IT', label: 'قيد النقل' },
    { code: 'OD', label: 'خارج للتسليم' },
    { code: 'DL', label: 'تم التسليم' },
  ],
  ajex: [200, 201, 204, 300, 302, 602, 604, 606, 609].map((code) => ({
    code: String(code),
    label: resolveAjexStatusLabel(code) || String(code),
  })),
};

const SMSA_DESCRIPTIONS: Record<string, string> = {
  PU: 'Picked Up',
  PUX: 'Pickup Attempted',
  IT: 'In Transit',
  OD: 'Out for Delivery',
  DL: 'Delivered',
};

export function carrierSimulatorEnabled(): boolean {
  return process.env.VERCEL_ENV !== 'production' || process.env.CARRIER_SIMULATOR === '1';
}

export type SimulateResult =
  | { ok: false; error: string }
  | { ok: true; trackingNumber: string; status: string | null; received: boolean; release: ReleaseResult | null };

export async function simulateCarrierEvent(input: {
  returnRequestId: string;
  carrier: SimulatorCarrier;
  code: string;
  actor: string;
}): Promise<SimulateResult> {
  const event = SIMULATOR_EVENTS[input.carrier]?.find((e) => e.code === input.code);
  if (!event) return { ok: false, error: 'حالة شحن غير معروفة' };

  const request = await prisma.returnRequest.findUnique({
    where: { id: input.returnRequestId },
    select: { id: true, orderNumber: true, smsaTrackingNumber: true, smsaAwbNumber: true },
  });
  if (!request) return { ok: false, error: 'طلب الإرجاع غير موجود' };
  const trackingNumber = request.smsaTrackingNumber?.trim() || request.smsaAwbNumber?.trim() || '';
  if (!trackingNumber) return { ok: false, error: 'لا يوجد رقم تتبع لهذا المرتجع' };

  const now = new Date();
  if (input.carrier === 'smsa') {
    const description = SMSA_DESCRIPTIONS[event.code] || event.label;
    await ingestSmsaPayload([
      {
        AWB: trackingNumber,
        Reference: request.orderNumber,
        isDelivered: event.code === 'DL',
        Scans: [
          {
            ScanType: event.code,
            ScanDescription: `${description} (محاكاة)`,
            ScanDateTime: now.toISOString(),
            ScanTimeZone: 'Asia/Riyadh',
            City: 'Riyadh',
          },
        ],
      },
    ]);
  } else {
    const payload = {
      trackingId: trackingNumber,
      referenceId: request.orderNumber || trackingNumber,
      statusCode: Number(event.code),
      status: `${event.label} (محاكاة)`,
      eventTime: now.getTime(),
      timezone: 'Asia/Riyadh',
      simulated: true,
    };
    // Stored like a real callback so the movement log shows it.
    await prisma.webhookLog.create({
      data: {
        method: 'POST',
        url: 'simulator://returns/carrier',
        headers: { 'x-simulated-by': input.actor },
        verified: false,
        event: 'ajex.tracking',
        status: event.code,
        rawText: JSON.stringify(payload),
        json: payload as Prisma.InputJsonValue,
      },
    });
    const normalized = normalizeAjexTrackingEvent(payload);
    if (normalized) {
      await applyAjexTrackingToShipments(prisma, normalized);
      await applyAjexEventToReturns(normalized.trackingId, normalized.status as any);
    }
  }

  const after = await prisma.returnRequest.findUnique({
    where: { id: request.id },
    select: { status: true, receivedAt: true, exchangeOrderHoldActive: true },
  });

  let release: ReleaseResult | null = null;
  if (after?.exchangeOrderHoldActive) {
    release = await releaseExchangeOrderHold(request.id, { source: 'simulator', actor: input.actor }).catch(
      (error): ReleaseResult => {
        log.error('Simulator release check failed', { returnRequestId: request.id, error });
        return { released: false, reason: 'error', message: error instanceof Error ? error.message : String(error) };
      },
    );
  }

  // Re-read: a release appends its own audit entry.
  const latest = await prisma.returnRequest.findUnique({ where: { id: request.id }, select: { processingAudit: true } });
  const entries = Array.isArray(latest?.processingAudit) ? (latest!.processingAudit as unknown[]) : [];
  await prisma.returnRequest.update({
    where: { id: request.id },
    data: {
      processingAudit: [
        ...entries,
        {
          at: now.toISOString(),
          step: 'carrier_simulation',
          result: 'ok',
          by: input.actor,
          details: {
            carrier: input.carrier,
            code: event.code,
            label: event.label,
            trackingNumber,
            released: release?.released ?? null,
          },
        },
      ] as Prisma.InputJsonValue,
    },
  });

  return { ok: true, trackingNumber, status: after?.status ?? null, received: Boolean(after?.receivedAt), release };
}
