import type { Prisma, ShipmentIssue, ShipmentIssueReport } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { getSetting, setSetting } from '@/app/lib/settings';
import { loadCarrierMovements, type CarrierMovement } from '@/app/lib/carrier-movements';
import { MERCHANT_ID } from '@/app/lib/order-prep/queue';
import { normalizeE164Phone } from '@/app/lib/phone';
import { ComplaintError, type ComplaintAttachment, type FieldChange } from './rules';
import { listEdits, logEdit, type Editor } from './service';
import {
  ARRIVED_ORDER_STATUSES,
  CARRIERS,
  FINISH_RULE_VERSION,
  applyClaimUpdate,
  carrierOf,
  detectShipmentProblem,
  expectedDaysFor,
  shipmentFinished,
  parseExpectedDays,
  parseShipmentPatch,
  readExpectedDays,
  type Carrier,
  type ExpectedDays,
  type ShipmentIssueRecord,
  type ShipmentReportInput,
} from './shipping-rules';

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPECTED_DAYS_KEY = 'complaints_ship_expected_days' as const;
/** Outgoing shipments created in this window are checked by the detector. */
const WATCH_DAYS = 30;
/** AJEX history comes from WebhookLog with a 1000-row cap per query. */
const MOVEMENT_CHUNK = 25;

export async function getExpectedDays(): Promise<ExpectedDays> {
  return readExpectedDays(await getSetting(EXPECTED_DAYS_KEY));
}

export async function saveExpectedDays(body: unknown): Promise<ExpectedDays> {
  const cfg = parseExpectedDays(body);
  await setSetting(EXPECTED_DAYS_KEY, JSON.stringify(cfg));
  return cfg;
}

const decimal = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));

export function toShipmentRecord(issue: ShipmentIssue & { reports: ShipmentIssueReport[] }): ShipmentIssueRecord {
  return {
    id: issue.id,
    trackingNumber: issue.trackingNumber,
    carrier: (issue.carrier in CARRIERS ? issue.carrier : 'other') as Carrier,
    orderNumber: issue.orderNumber,
    customerName: issue.customerName,
    customerPhone: issue.customerPhone,
    destinationCity: issue.destinationCity,
    sentAt: issue.sentAt?.toISOString() ?? null,
    type: issue.type,
    rule: issue.rule,
    autoDetected: issue.autoDetected,
    sources: issue.sources,
    detectedAt: issue.detectedAt.toISOString(),
    lastEventAt: issue.lastEventAt?.toISOString() ?? null,
    claimStatus: issue.claimStatus,
    claimTicket: issue.claimTicket,
    claimAmount: decimal(issue.claimAmount),
    claimCompensation: decimal(issue.claimCompensation),
    claimReply: issue.claimReply,
    claimNote: issue.claimNote,
    claimFiledAt: issue.claimFiledAt?.toISOString() ?? null,
    claimRepliedAt: issue.claimRepliedAt?.toISOString() ?? null,
    dismissed: issue.dismissed,
    reports: issue.reports
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((r) => ({
        id: r.id,
        reportedBy: r.reportedBy,
        text: r.text,
        attachments: Array.isArray(r.attachments) ? (r.attachments as unknown as ComplaintAttachment[]) : [],
        createdBy: r.createdBy,
        createdAt: r.createdAt.toISOString(),
      })),
  };
}

// ---------------------------------------------------------------- shipments

type Candidate = {
  trackingNumber: string;
  carrier: Carrier;
  orderId: string;
  orderNumber: string | null;
  customerName: string | null;
  customerPhone: string | null;
  city: string | null;
  orderStatus: string | null;
};

const AWB = /^[A-Za-z0-9-]{6,40}$/;
const trackingOf = (s: { awbNumber: string | null; trackingNumber: string }) =>
  [s.awbNumber, s.trackingNumber].map((v) => v?.trim() ?? '').find((v) => AWB.test(v)) || null;

async function attachOrders(shipments: ShipmentRow[]): Promise<Candidate[]> {
  const orders = await prisma.sallaOrder.findMany({
    where: { merchantId: MERCHANT_ID, orderId: { in: [...new Set(shipments.map((s) => s.orderId))] } },
    select: { orderId: true, referenceId: true, orderNumber: true, customerName: true, customerMobile: true, customerCity: true, statusSlug: true },
  });
  const byId = new Map(orders.map((o) => [o.orderId, o]));
  const out: Candidate[] = [];
  for (const s of shipments) {
    const carrier = carrierOf(s.courierName) ?? carrierOf(s.courierCode);
    const trackingNumber = trackingOf(s);
    if (!carrier || !trackingNumber) continue;
    const order = byId.get(s.orderId);
    out.push({
      trackingNumber,
      carrier,
      orderId: s.orderId,
      orderNumber: order?.referenceId || order?.orderNumber || s.orderNumber || null,
      customerName: order?.customerName ?? null,
      customerPhone: order?.customerMobile ? normalizeE164Phone(order.customerMobile) || order.customerMobile : null,
      city: order?.customerCity ?? null,
      orderStatus: order?.statusSlug ?? null,
    });
  }
  return out;
}

const SHIPMENT_SELECT = { orderId: true, orderNumber: true, trackingNumber: true, awbNumber: true, courierName: true, courierCode: true } as const;
type ShipmentRow = { orderId: string; orderNumber: string; trackingNumber: string; awbNumber: string | null; courierName: string; courierCode: string };

async function movementsFor(trackingNumbers: string[]): Promise<Map<string, CarrierMovement[]>> {
  const out = new Map<string, CarrierMovement[]>();
  for (let i = 0; i < trackingNumbers.length; i += MOVEMENT_CHUNK) {
    const chunk = trackingNumbers.slice(i, i + MOVEMENT_CHUNK);
    const rows = await loadCarrierMovements(chunk);
    for (const m of rows) {
      if (!out.has(m.trackingNumber)) out.set(m.trackingNumber, []);
      out.get(m.trackingNumber)!.push(m);
    }
  }
  return out;
}

/**
 * Cron: checks every SMSA/AJEX shipment from the last 30 days against the
 * rules. New problems become issues; an auto-found issue nobody touched yet is
 * updated (or removed when the shipment recovered, e.g. delivered on time).
 * Issues with a claim, a report or a dismissal are never removed.
 */
export async function runShipmentDetection(now = new Date(), opts: { dryRun?: boolean } = {}) {
  const shipments = await prisma.sallaShipment.findMany({
    where: { merchantId: MERCHANT_ID, createdAt: { gte: new Date(now.getTime() - WATCH_DAYS * DAY_MS) } },
    select: SHIPMENT_SELECT,
  });
  const all = await attachOrders(shipments);
  // Finished shipments were judged on an earlier run, by the current rules.
  const done = opts.dryRun
    ? new Set<string>()
    : new Set(
        (await prisma.shipmentWatchDone.findMany({
          where: { trackingNumber: { in: all.map((c) => c.trackingNumber) }, ruleVersion: FINISH_RULE_VERSION },
          select: { trackingNumber: true },
        })).map((r) => r.trackingNumber)
      );
  const candidates = all.filter((c) => !done.has(c.trackingNumber));
  const [cfg, existing, moves] = await Promise.all([
    getExpectedDays(),
    opts.dryRun
      ? Promise.resolve([])
      : prisma.shipmentIssue.findMany({
          where: { trackingNumber: { in: candidates.map((c) => c.trackingNumber) } },
          include: { _count: { select: { reports: true } } },
        }),
    movementsFor(candidates.map((c) => c.trackingNumber)),
  ]);
  const byTracking = new Map(existing.map((e) => [e.trackingNumber, e]));
  const summary = { checked: candidates.length, skippedDone: done.size, created: 0, updated: 0, removed: 0, finished: 0 };
  const finished: string[] = [];
  const dry: { trackingNumber: string; carrier: Carrier; city: string | null; type: string; rule: string }[] = [];

  for (const c of candidates) {
    const movements = moves.get(c.trackingNumber) ?? [];
    const found = detectShipmentProblem({
      carrier: c.carrier,
      movements,
      expectedDays: expectedDaysFor(c.city, cfg),
      now,
      orderDone: !!c.orderStatus && ARRIVED_ORDER_STATUSES.has(c.orderStatus),
    });
    if (shipmentFinished(c.carrier, movements, c.orderStatus)) finished.push(c.trackingNumber);
    if (opts.dryRun) {
      if (found) dry.push({ trackingNumber: c.trackingNumber, carrier: c.carrier, city: c.city, type: found.type, rule: found.rule });
      continue;
    }
    const prev = byTracking.get(c.trackingNumber);
    const untouched = prev && prev.autoDetected && prev.claimStatus === 'new' && !prev.dismissed && prev._count.reports === 0;
    try {
      if (!found) {
        if (untouched) {
          await prisma.shipmentIssue.delete({ where: { id: prev.id } });
          summary.removed++;
        }
        continue;
      }
      const source = CARRIERS[c.carrier].name;
      if (!prev) {
        await prisma.shipmentIssue.create({
          data: {
            trackingNumber: c.trackingNumber,
            carrier: c.carrier,
            orderId: c.orderId,
            orderNumber: c.orderNumber,
            customerName: c.customerName,
            customerPhone: c.customerPhone,
            destinationCity: c.city,
            sentAt: found.sentAt,
            type: found.type,
            rule: found.rule,
            autoDetected: true,
            sources: [source],
            detectedAt: now,
            lastEventAt: found.lastEventAt,
          },
        });
        summary.created++;
        continue;
      }
      if (prev.dismissed) continue;
      const data: Prisma.ShipmentIssueUpdateInput = { lastEventAt: found.lastEventAt, sentAt: found.sentAt };
      // Staff-reported type and claims in progress keep their type.
      if (untouched && (prev.type !== found.type || prev.rule !== found.rule)) {
        Object.assign(data, { type: found.type, rule: found.rule });
      }
      if (!prev.autoDetected) Object.assign(data, { autoDetected: true, rule: prev.rule ?? found.rule });
      if (!prev.sources.includes(source)) data.sources = { push: source };
      await prisma.shipmentIssue.update({ where: { id: prev.id }, data });
      summary.updated++;
    } catch (error) {
      log.warn('complaints: shipment detection failed for one shipment', {
        trackingNumber: c.trackingNumber,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (!opts.dryRun && finished.length) {
    await prisma.shipmentWatchDone.updateMany({
      where: { trackingNumber: { in: finished } },
      data: { ruleVersion: FINISH_RULE_VERSION, doneAt: now },
    });
    await prisma.shipmentWatchDone.createMany({
      data: finished.map((trackingNumber) => ({ trackingNumber, ruleVersion: FINISH_RULE_VERSION })),
      skipDuplicates: true,
    });
  }
  summary.finished = finished.length;
  return { ...summary, ...(opts.dryRun ? { dryRun: dry } : {}) };
}

// ---------------------------------------------------------------- list / detail

export async function listShipmentIssues(days: number) {
  const since = new Date(Date.now() - days * DAY_MS);
  const rows = await prisma.shipmentIssue.findMany({
    where: { OR: [{ detectedAt: { gte: since } }, { claimStatus: { in: ['new', 'filed', 'waiting', 'replied'] }, dismissed: false }] },
    include: { reports: true },
    orderBy: { detectedAt: 'desc' },
    take: 3000,
  });
  return rows.map(toShipmentRecord);
}

/** Outgoing shipments per carrier in the last 30 days (for the problem rate). */
export async function carrierTotals(now = new Date()): Promise<Record<Carrier, number>> {
  const rows = await prisma.sallaShipment.groupBy({
    by: ['courierName'],
    where: { merchantId: MERCHANT_ID, createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } },
    _count: { _all: true },
  });
  const totals: Record<Carrier, number> = { smsa: 0, ajex: 0, other: 0 };
  for (const r of rows) totals[carrierOf(r.courierName) ?? 'other'] += r._count._all;
  return totals;
}

export async function getShipmentIssue(id: string) {
  const issue = await prisma.shipmentIssue.findUnique({ where: { id }, include: { reports: true } });
  if (!issue) throw new ComplaintError('المشكلة غير موجودة', 404);
  const [movements, edits] = await Promise.all([
    loadCarrierMovements([issue.trackingNumber]).catch(() => [] as CarrierMovement[]),
    listEdits('shipment', id),
  ]);
  return {
    issue: toShipmentRecord(issue),
    edits,
    // Newest first, like a timeline.
    movements: movements
      .filter((m) => m.trackingNumber === issue.trackingNumber)
      .reverse()
      .map((m) => ({ code: m.code, label: m.label, description: m.description, city: m.city, at: m.at })),
  };
}

// ---------------------------------------------------------------- reports

/** Staff or Maleha report a problem on a shipment (by waybill or order number). */
export async function reportShipmentProblem(input: ShipmentReportInput, createdBy: string) {
  if (input.externalId) {
    const dup = await prisma.shipmentIssueReport.findUnique({ where: { externalId: input.externalId }, select: { id: true } });
    if (dup) throw new ComplaintError('هذا البلاغ مسجل مسبقًا (externalId مكرر)', 409);
  }

  let shipment: ShipmentRow | null = null;
  if (input.trackingNumber) {
    shipment = await prisma.sallaShipment.findFirst({
      where: { merchantId: MERCHANT_ID, OR: [{ trackingNumber: input.trackingNumber }, { awbNumber: input.trackingNumber }] },
      select: SHIPMENT_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }
  if (!shipment && input.orderNumber) {
    const order = await prisma.sallaOrder.findFirst({
      where: { merchantId: MERCHANT_ID, OR: [{ referenceId: input.orderNumber }, { orderNumber: input.orderNumber }, { orderId: input.orderNumber }] },
      select: { orderId: true },
    });
    if (order) {
      shipment = await prisma.sallaShipment.findFirst({
        where: { merchantId: MERCHANT_ID, orderId: order.orderId },
        select: SHIPMENT_SELECT,
        orderBy: { createdAt: 'desc' },
      });
    }
  }
  if (!shipment) throw new ComplaintError('لم يُعثر على شحنة لهذا الرقم', 404);
  const [candidate] = await attachOrders([shipment]);
  const trackingNumber = candidate?.trackingNumber ?? trackingOf(shipment);
  if (!trackingNumber) throw new ComplaintError('لا رقم شحنة لهذا الطلب', 404);

  const source = createdBy === 'maleha' ? 'مليحة' : 'موظفة';
  const report = {
    externalId: input.externalId,
    reportedBy: input.reportedBy,
    text: input.description,
    attachments: input.attachments as unknown as Prisma.InputJsonValue,
    createdBy,
  };
  const existing = await prisma.shipmentIssue.findUnique({ where: { trackingNumber } });
  let issueId: string;
  if (existing) {
    const data: Prisma.ShipmentIssueUpdateInput = { reports: { create: report }, dismissed: false };
    if (input.type && existing.claimStatus === 'new') data.type = input.type;
    if (!existing.sources.includes(source)) data.sources = { push: source };
    await prisma.shipmentIssue.update({ where: { id: existing.id }, data });
    issueId = existing.id;
  } else {
    const created = await prisma.shipmentIssue.create({
      data: {
        trackingNumber,
        carrier: candidate?.carrier ?? carrierOf(shipment.courierName) ?? 'other',
        orderId: shipment.orderId,
        orderNumber: candidate?.orderNumber ?? shipment.orderNumber,
        customerName: candidate?.customerName ?? null,
        customerPhone: candidate?.customerPhone ?? null,
        destinationCity: candidate?.city ?? null,
        type: input.type ?? 'delay',
        autoDetected: false,
        sources: [source],
        reports: { create: report },
      },
    });
    issueId = created.id;
  }
  const issue = await prisma.shipmentIssue.findUniqueOrThrow({ where: { id: issueId }, include: { reports: true } });
  return toShipmentRecord(issue);
}

// ---------------------------------------------------------------- claim

export async function updateShipmentIssue(id: string, body: unknown, actor: string) {
  const issue = await prisma.shipmentIssue.findUnique({ where: { id }, include: { _count: { select: { reports: true } } } });
  if (!issue) throw new ComplaintError('المشكلة غير موجودة', 404);
  const d = (body ?? {}) as Record<string, unknown>;

  if (typeof d.dismissed === 'boolean') {
    if (d.dismissed && issue._count.reports > 0) throw new ComplaintError('لا يمكن استبعاد مشكلة عليها بلاغ موظفة');
    await prisma.shipmentIssue.update({ where: { id }, data: { dismissed: d.dismissed, updatedBy: actor } });
  } else {
    const next = applyClaimUpdate(
      {
        claimStatus: issue.claimStatus,
        claimTicket: issue.claimTicket,
        claimAmount: decimal(issue.claimAmount),
        claimCompensation: decimal(issue.claimCompensation),
        claimReply: issue.claimReply,
        claimNote: issue.claimNote,
        claimFiledAt: issue.claimFiledAt,
        claimRepliedAt: issue.claimRepliedAt,
      },
      d,
      new Date()
    );
    await prisma.shipmentIssue.update({ where: { id }, data: { ...next, updatedBy: actor } });
  }
  const updated = await prisma.shipmentIssue.findUniqueOrThrow({ where: { id }, include: { reports: true } });
  return toShipmentRecord(updated);
}

/** API key: correct an employee's report. The claim stays with the staff. */
export async function editShipmentReport(id: string, data: Record<string, unknown>, editor: Editor) {
  const patch = parseShipmentPatch(data);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ShipmentIssue" WHERE id = ${id} FOR UPDATE`;
    const issue = await tx.shipmentIssue.findUnique({ where: { id }, include: { reports: true } });
    if (!issue) throw new ComplaintError('المشكلة غير موجودة', 404);
    if (!issue.reports.length) throw new ComplaintError('لا بلاغ على هذه الشحنة؛ رُصدت آليًا', 409);
    const report = patch.reportId ? issue.reports.find((r) => r.id === patch.reportId) : issue.reports.length === 1 ? issue.reports[0] : null;
    if (!report) {
      throw new ComplaintError(patch.reportId ? 'البلاغ غير موجود على هذه الشحنة' : 'على الشحنة أكثر من بلاغ؛ أرسل reportId', 400, 'reportId');
    }
    const changes: FieldChange[] = [];
    if (patch.description !== undefined && patch.description !== report.text) {
      changes.push({ field: 'description', old: report.text, new: patch.description });
      await tx.shipmentIssueReport.update({ where: { id: report.id }, data: { text: patch.description } });
    }
    if (patch.type && patch.type !== issue.type) {
      changes.push({ field: 'type', old: issue.type, new: patch.type });
      await tx.shipmentIssue.update({ where: { id }, data: { type: patch.type, updatedBy: editor.name } });
    }
    if (changes.length) await logEdit(tx, 'shipment', id, editor, changes);
    return toShipmentRecord(await tx.shipmentIssue.findUniqueOrThrow({ where: { id }, include: { reports: true } }));
  });
}
