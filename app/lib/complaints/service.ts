import type { Complaint, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { getSetting, type SettingKey } from '@/app/lib/settings';
import { getSallaProductBySku } from '@/app/lib/salla-api';
import { resolveSallaMerchantId } from '@/app/api/salla/products/merchant';
import { getZokoTemplates, sendWhatsAppTemplateByType } from '@/app/lib/zoko';
import { normalizeE164Phone } from '@/app/lib/phone';
import {
  ALERT_WINDOW_DAYS,
  ComplaintError,
  DEFAULT_ALERT_THRESHOLD,
  isResolution,
  productKeyOf,
  shouldSendAlert,
  type ComplaintAttachment,
  type ComplaintInput,
  type ComplaintRecord,
} from './rules';

export const COMPLAINTS_ALERT_SETTINGS = {
  threshold: 'complaints_alert_threshold',
  phone: 'complaints_alert_phone',
  template: 'complaints_alert_template',
} as const satisfies Record<string, SettingKey>;

const DAY_MS = 24 * 60 * 60 * 1000;

export async function getAlertThreshold(): Promise<number> {
  const value = parseInt(await getSetting(COMPLAINTS_ALERT_SETTINGS.threshold), 10);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_ALERT_THRESHOLD;
}

export function toRecord(c: Complaint): ComplaintRecord {
  return {
    id: c.id,
    externalId: c.externalId,
    orderNumber: c.orderNumber,
    customerName: c.customerName,
    customerPhone: c.customerPhone,
    customerCity: c.customerCity,
    sku: c.sku,
    sallaProductId: c.sallaProductId,
    productName: c.productName,
    productImageUrl: c.productImageUrl,
    size: c.size,
    category: c.category,
    severity: c.severity,
    request: c.request,
    description: c.description,
    shipmentRef: c.shipmentRef,
    attachments: Array.isArray(c.attachments) ? (c.attachments as unknown as ComplaintAttachment[]) : [],
    reportedBy: c.reportedBy,
    createdBy: c.createdBy,
    source: c.source,
    status: c.status,
    reviewedBy: c.reviewedBy,
    reviewedAt: c.reviewedAt?.toISOString() ?? null,
    reviewNote: c.reviewNote,
    tags: c.tags ?? [],
    resolution: isResolution(c.resolution) ? c.resolution : null,
    resolutionGiven: c.resolutionGiven,
    complaintDate: c.complaintDate.toISOString(),
    createdAt: c.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------- Salla lookups

export type OrderLookup = {
  orderId: string;
  orderNumber: string;
  customerName: string | null;
  customerPhone: string | null;
  customerCity: string | null;
  items: { sku: string; name: string | null }[];
};

/** The synced Salla order for a number the customer gives (reference id or order number). */
export async function lookupOrder(ref: string): Promise<OrderLookup | null> {
  const order = await prisma.sallaOrder.findFirst({
    where: { OR: [{ referenceId: ref }, { orderNumber: ref }, { orderId: ref }] },
    orderBy: { placedAt: 'desc' },
    select: {
      orderId: true,
      referenceId: true,
      orderNumber: true,
      customerName: true,
      customerMobile: true,
      customerCity: true,
      items: { select: { sku: true, name: true } },
    },
  });
  if (!order) return null;
  const seen = new Set<string>();
  const items: OrderLookup['items'] = [];
  for (const item of order.items) {
    const sku = item.sku?.trim().toUpperCase();
    if (!sku || seen.has(sku)) continue;
    seen.add(sku);
    items.push({ sku, name: item.name });
  }
  return {
    orderId: order.orderId,
    orderNumber: order.referenceId || order.orderNumber || ref,
    customerName: order.customerName,
    customerPhone: order.customerMobile,
    customerCity: order.customerCity,
    items,
  };
}

async function lookupProduct(sku: string) {
  try {
    const resolved = await resolveSallaMerchantId();
    if (!resolved.merchantId) return null;
    const product = await getSallaProductBySku(resolved.merchantId, sku);
    if (!product) return null;
    return { id: String(product.id), name: product.name ?? null, imageUrl: product.imageUrl ?? null };
  } catch (error) {
    log.warn('complaints: Salla product lookup failed', { sku, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

// ---------------------------------------------------------------- create

export async function createComplaint(
  input: ComplaintInput,
  meta: { createdBy: string; source: 'api' | 'manual'; merchantId: string }
): Promise<{ complaint: ComplaintRecord; alert: AlertOutcome }> {
  if (input.externalId) {
    const existing = await prisma.complaint.findUnique({ where: { externalId: input.externalId }, select: { id: true } });
    if (existing) throw new ComplaintError('هذه الشكوى مسجلة مسبقًا (externalId مكرر)', 409);
  }

  const [order, product] = await Promise.all([
    input.orderNumber ? lookupOrder(input.orderNumber) : Promise.resolve(null),
    input.sku ? lookupProduct(input.sku) : Promise.resolve(null),
  ]);
  const orderItemName = input.sku ? order?.items.find((i) => i.sku === input.sku)?.name ?? null : null;
  const phone = input.customerPhone || order?.customerPhone || null;

  let created: Complaint;
  try {
    created = await prisma.complaint.create({
      data: {
        externalId: input.externalId,
        merchantId: meta.merchantId,
        orderNumber: order?.orderNumber ?? input.orderNumber,
        sallaOrderId: order?.orderId ?? null,
        customerName: input.customerName || order?.customerName || null,
        customerPhone: phone ? normalizeE164Phone(phone) || phone : null,
        customerCity: input.customerCity || order?.customerCity || null,
        sku: input.sku,
        sallaProductId: product?.id ?? null,
        productName: product?.name || orderItemName,
        productImageUrl: product?.imageUrl ?? null,
        size: input.size,
        category: input.category,
        severity: input.severity,
        request: input.request,
        description: input.description,
        shipmentRef: input.shipmentRef,
        attachments: input.attachments as unknown as Prisma.InputJsonValue,
        reportedBy: input.reportedBy,
        tags: input.tags,
        createdBy: meta.createdBy,
        source: meta.source,
        complaintDate: input.complaintDate ?? new Date(),
      },
    });
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2002') throw new ComplaintError('هذه الشكوى مسجلة مسبقًا (externalId مكرر)', 409);
    throw error;
  }

  const alert = await checkProductAlert(created).catch((error) => {
    log.error('complaints: alert check failed', { error: error instanceof Error ? error.message : String(error) });
    return { status: 'error' } as AlertOutcome;
  });
  return { complaint: toRecord(created), alert };
}

// ---------------------------------------------------------------- alert

export type AlertOutcome =
  | { status: 'none' }
  | { status: 'already_sent'; count: number }
  | { status: 'not_configured'; count: number }
  | { status: 'sent'; count: number }
  | { status: 'failed'; count: number }
  | { status: 'error' };

async function checkProductAlert(c: Complaint): Promise<AlertOutcome> {
  const key = productKeyOf(c);
  if (!key) return { status: 'none' };
  const now = new Date();
  const since = new Date(now.getTime() - ALERT_WINDOW_DAYS * DAY_MS);
  const where: Prisma.ComplaintWhereInput = c.sallaProductId
    ? { sallaProductId: c.sallaProductId, complaintDate: { gte: since } }
    : { sku: c.sku, sallaProductId: null, complaintDate: { gte: since } };

  const [count, threshold, lastSent] = await Promise.all([
    prisma.complaint.count({ where }),
    getAlertThreshold(),
    prisma.complaintProductAlert.findFirst({
      where: { productKey: key, status: 'sent' },
      orderBy: { sentAt: 'desc' },
      select: { sentAt: true },
    }),
  ]);
  if (count < threshold) return { status: 'none' };
  if (!shouldSendAlert({ count, threshold, lastSentAt: lastSent?.sentAt ?? null, now })) return { status: 'already_sent', count };

  const [phoneSetting, templateId] = await Promise.all([
    getSetting(COMPLAINTS_ALERT_SETTINGS.phone),
    getSetting(COMPLAINTS_ALERT_SETTINGS.template),
  ]);
  const phone = normalizeE164Phone(phoneSetting);
  if (!phone || !templateId.trim()) return { status: 'not_configured', count };

  try {
    const templates = await getZokoTemplates();
    const template = templates.find((t) => t.templateId === templateId.trim());
    if (!template) throw new Error(`Zoko template ${templateId} not found`);
    const args = [c.productName || c.sku || 'منتج', c.sku || '-', String(count), String(ALERT_WINDOW_DAYS)];
    await sendWhatsAppTemplateByType({
      to: phone,
      templateId: template.templateId,
      templateLanguage: template.templateLanguage,
      templateType: template.templateType,
      templateArgs: args.slice(0, template.templateVariableCount),
    });
    await prisma.complaintProductAlert.create({ data: { productKey: key, sku: c.sku, count, status: 'sent' } });
    return { status: 'sent', count };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error('complaints: WhatsApp alert failed', { productKey: key, error: message });
    await prisma.complaintProductAlert.create({
      data: { productKey: key, sku: c.sku, count, status: 'failed', error: message.slice(0, 500) },
    });
    return { status: 'failed', count };
  }
}

// ---------------------------------------------------------------- list / review

export async function listComplaints(opts: { days: number; status?: 'new' | 'reviewed' | null }) {
  const since = new Date(Date.now() - opts.days * DAY_MS);
  const rows = await prisma.complaint.findMany({
    where: {
      ...(opts.status ? { status: opts.status } : {}),
      // Every unreviewed complaint, plus everything recent.
      OR: [{ complaintDate: { gte: since } }, ...(opts.status === 'reviewed' ? [] : [{ status: 'new' }])],
    },
    orderBy: { complaintDate: 'desc' },
    take: 5000,
  });
  return rows.map(toRecord);
}

export async function reviewComplaints(args: { ids: string[]; note: string | null; reviewer: string; undo: boolean }) {
  const ids = [...new Set(args.ids)].slice(0, 500);
  if (!ids.length) throw new ComplaintError('لم تُحدد أي شكوى');
  const result = args.undo
    ? await prisma.complaint.updateMany({
        where: { id: { in: ids }, status: 'reviewed' },
        data: { status: 'new', reviewedBy: null, reviewedAt: null, reviewNote: null, resolution: null, resolutionGiven: null },
      })
    : await prisma.complaint.updateMany({
        where: { id: { in: ids }, status: 'new' },
        data: { status: 'reviewed', reviewedBy: args.reviewer, reviewedAt: new Date(), reviewNote: args.note, resolution: 'proc', resolutionGiven: null },
      });
  return result.count;
}

/**
 * After review: قيد المعالجة / بانتظار العميلة / تم الحل, and what the customer
 * was given once solved (defaults to what she asked for).
 */
export async function setResolution(id: string, body: unknown): Promise<ComplaintRecord> {
  const data = (body ?? {}) as { resolution?: unknown; given?: unknown };
  if (!isResolution(data.resolution)) throw new ComplaintError('حالة الحل غير صالحة');
  const current = await prisma.complaint.findUnique({ where: { id } });
  if (!current) throw new ComplaintError('الشكوى غير موجودة', 404);
  if (current.status === 'new') throw new ComplaintError('راجع الشكوى أولًا');
  let given: string | null = null;
  if (data.resolution === 'solved') {
    if (data.given === undefined) given = current.resolutionGiven || current.request;
    else if (data.given === null || data.given === '') given = null;
    else if (typeof data.given === 'string' && data.given.trim().length <= 60) given = data.given.trim();
    else throw new ComplaintError('ما قُدِّم للعميلة غير صالح');
  }
  const updated = await prisma.complaint.update({ where: { id }, data: { resolution: data.resolution, resolutionGiven: given } });
  return toRecord(updated);
}

// ---------------------------------------------------------------- product fixes

export async function listProductFixes(): Promise<Record<string, string>> {
  const rows = await prisma.complaintProductFix.findMany({ select: { productKey: true, fixedAt: true } });
  return Object.fromEntries(rows.map((r) => [r.productKey, r.fixedAt.toISOString()]));
}

const PRODUCT_KEY = /^[ps]:[\w.\-\u0600-\u06FF]{1,80}$/i;

export async function setProductFix(productKey: unknown, fixedBy: string, fixed: boolean) {
  if (typeof productKey !== 'string' || !PRODUCT_KEY.test(productKey)) throw new ComplaintError('المنتج غير صالح');
  if (!fixed) {
    await prisma.complaintProductFix.deleteMany({ where: { productKey } });
    return null;
  }
  const row = await prisma.complaintProductFix.upsert({
    where: { productKey },
    create: { productKey, fixedAt: new Date(), fixedBy },
    update: { fixedAt: new Date(), fixedBy },
  });
  return row.fixedAt.toISOString();
}
