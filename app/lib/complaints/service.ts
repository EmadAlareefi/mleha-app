import type { Complaint, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { getSetting, type SettingKey } from '@/app/lib/settings';
import { getSallaProductBySku } from '@/app/lib/salla-api';
import { resolveSallaMerchantId } from '@/app/api/salla/products/merchant';
import { getZokoTemplates, sendWhatsAppTemplateByType } from '@/app/lib/zoko';
import { normalizeE164Phone } from '@/app/lib/phone';
import { storeUploads, type Upload } from '@/app/lib/uploaded-files';
import {
  ALERT_WINDOW_DAYS,
  COMPLAINT_FILE_PATH,
  ComplaintError,
  DEFAULT_ALERT_THRESHOLD,
  diffFields,
  isResolution,
  productKeyOf,
  shouldSendAlert,
  type ComplaintAttachment,
  type ComplaintInput,
  type ComplaintPatch,
  type ComplaintRecord,
  type EditRecord,
  type FieldChange,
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
    archivedAt: c.archivedAt?.toISOString() ?? null,
    archivedBy: c.archivedBy,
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
    ? { sallaProductId: c.sallaProductId, archivedAt: null, complaintDate: { gte: since } }
    : { sku: c.sku, sallaProductId: null, archivedAt: null, complaintDate: { gte: since } };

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
      archivedAt: null,
      ...(opts.status ? { status: opts.status } : {}),
      // Every unreviewed complaint, plus everything recent.
      OR: [{ complaintDate: { gte: since } }, ...(opts.status === 'reviewed' ? [] : [{ status: 'new' }])],
    },
    orderBy: { complaintDate: 'desc' },
    take: 5000,
  });
  return rows.map(toRecord);
}

/** Every complaint on one order, whatever its date. */
export async function listOrderComplaints(ref: string) {
  const order = await lookupOrder(ref);
  const rows = await prisma.complaint.findMany({
    where: { archivedAt: null, OR: [{ orderNumber: ref }, ...(order ? [{ sallaOrderId: order.orderId }] : [])] },
    orderBy: { complaintDate: 'desc' },
  });
  return rows.map(toRecord);
}

export async function listArchivedComplaints() {
  const rows = await prisma.complaint.findMany({ where: { archivedAt: { not: null } }, orderBy: { archivedAt: 'desc' }, take: 500 });
  return rows.map(toRecord);
}

export async function reviewComplaints(args: { ids: string[]; note: string | null; reviewer: string; undo: boolean }) {
  const ids = [...new Set(args.ids)].slice(0, 500);
  if (!ids.length) throw new ComplaintError('لم تُحدد أي شكوى');
  const result = args.undo
    ? await prisma.complaint.updateMany({
        where: { id: { in: ids }, status: 'reviewed', archivedAt: null },
        data: { status: 'new', reviewedBy: null, reviewedAt: null, reviewNote: null, resolution: null, resolutionGiven: null },
      })
    : await prisma.complaint.updateMany({
        where: { id: { in: ids }, status: 'new', archivedAt: null },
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
  if (current.archivedAt) throw new ComplaintError('الشكوى مؤرشفة', 409);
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

// ---------------------------------------------------------------- edits

export type Editor = { name: string; viaApi: boolean };

export async function logEdit(tx: Prisma.TransactionClient, entityType: 'complaint' | 'shipment', entityId: string, editor: Editor, changes: FieldChange[]) {
  await tx.complaintEdit.create({
    data: { entityType, entityId, changes: changes as unknown as Prisma.InputJsonValue, editedBy: editor.name, viaApi: editor.viaApi },
  });
}

export async function listEdits(entityType: 'complaint' | 'shipment', entityId: string): Promise<EditRecord[]> {
  const rows = await prisma.complaintEdit.findMany({ where: { entityType, entityId }, orderBy: { createdAt: 'desc' }, take: 200 });
  return rows.map((r) => ({
    id: r.id,
    changes: r.changes as unknown as FieldChange[],
    editedBy: r.editedBy,
    viaApi: r.viaApi,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Reads and locks the row, so two edits at once cannot overwrite each other or log a stale old value. */
async function lockComplaint(tx: Prisma.TransactionClient, id: string): Promise<Complaint> {
  await tx.$queryRaw`SELECT id FROM "Complaint" WHERE id = ${id} FOR UPDATE`;
  const row = await tx.complaint.findUnique({ where: { id } });
  if (!row) throw new ComplaintError('الشكوى غير موجودة', 404);
  return row;
}

function assertEditable(c: Complaint) {
  if (c.archivedAt) throw new ComplaintError('الشكوى مؤرشفة', 409);
}

export async function getComplaint(id: string) {
  const [row, edits] = await Promise.all([prisma.complaint.findUnique({ where: { id } }), listEdits('complaint', id)]);
  if (!row) throw new ComplaintError('الشكوى غير موجودة', 404);
  return { complaint: toRecord(row), edits };
}

/** Changes the sent fields; a new order or SKU also refreshes the customer or product from Salla. */
export async function editComplaint(id: string, patch: ComplaintPatch, editor: Editor): Promise<ComplaintRecord> {
  const current = await prisma.complaint.findUnique({ where: { id } });
  if (!current) throw new ComplaintError('الشكوى غير موجودة', 404);
  assertEditable(current);

  // Salla lookups stay outside the transaction: they can take seconds.
  const data: Prisma.ComplaintUpdateInput = { ...patch, attachments: patch.attachments as unknown as Prisma.InputJsonValue | undefined };
  const orderChanged = patch.orderNumber !== undefined && patch.orderNumber !== current.orderNumber;
  const skuChanged = patch.sku !== undefined && patch.sku !== current.sku;
  const orderRef = patch.orderNumber !== undefined ? patch.orderNumber : current.orderNumber;
  const [order, product] = await Promise.all([
    (orderChanged || skuChanged) && orderRef ? lookupOrder(orderRef) : Promise.resolve(null),
    skuChanged && patch.sku ? lookupProduct(patch.sku) : Promise.resolve(null),
  ]);
  if (orderChanged) {
    if (!patch.orderNumber) {
      if (!current.customerPhone) throw new ComplaintError('لا يمكن إزالة رقم الطلب: لا يوجد جوال للعميلة', 400, 'orderNumber');
      data.sallaOrderId = null;
    } else {
      // Saving an unknown number would leave the previous order's customer on the complaint.
      if (!order) throw new ComplaintError('لم يُعثر على الطلب في سلة', 400, 'orderNumber');
      Object.assign(data, {
        orderNumber: order.orderNumber,
        sallaOrderId: order.orderId,
        customerName: order.customerName,
        customerPhone: order.customerPhone ? normalizeE164Phone(order.customerPhone) || order.customerPhone : null,
        customerCity: order.customerCity,
      });
    }
  }
  if (skuChanged) {
    Object.assign(data, {
      sallaProductId: product?.id ?? null,
      productName: product?.name ?? order?.items.find((i) => i.sku === patch.sku)?.name ?? null,
      productImageUrl: product?.imageUrl ?? null,
    });
  }

  return prisma.$transaction(async (tx) => {
    const before = await lockComplaint(tx, id);
    assertEditable(before);
    const changes = diffFields(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
    if (!changes.length) return toRecord(before);
    const updated = await tx.complaint.update({ where: { id }, data });
    // The Salla ids and photo follow the order number and SKU; the log shows the readable values.
    const shown = changes.filter((c) => !['sallaOrderId', 'sallaProductId', 'productImageUrl'].includes(c.field));
    if (shown.length) await logEdit(tx, 'complaint', id, editor, shown);
    return toRecord(updated);
  });
}

export async function attachToComplaint(id: string, uploads: Upload[], editor: Editor): Promise<ComplaintRecord> {
  return prisma.$transaction(
    async (tx) => {
      const before = await lockComplaint(tx, id);
      assertEditable(before);
      const files = await storeUploads(tx, { type: 'complaint', id, createdBy: editor.name }, uploads);
      const old = toRecord(before).attachments;
      const added = files
        .map((f): ComplaintAttachment => {
          const kind = f.contentType.split('/')[0];
          return { type: kind === 'image' || kind === 'audio' || kind === 'video' ? kind : 'file', url: `${COMPLAINT_FILE_PATH}${f.id}`, name: f.name };
        })
        .filter((a) => !old.some((o) => o.url === a.url));
      if (!added.length) return toRecord(before);
      const next = [...old, ...added];
      if (next.length > 20) throw new ComplaintError('الحد الأقصى 20 مرفقًا', 400, 'file');
      const updated = await tx.complaint.update({ where: { id }, data: { attachments: next as unknown as Prisma.InputJsonValue } });
      await logEdit(tx, 'complaint', id, editor, [{ field: 'attachments', old, new: next }]);
      return toRecord(updated);
    },
    { timeout: 20_000 }
  );
}

export async function setArchived(id: string, archived: boolean, editor: Editor): Promise<ComplaintRecord> {
  return prisma.$transaction(async (tx) => {
    const before = await lockComplaint(tx, id);
    if (!!before.archivedAt === archived) return toRecord(before);
    const updated = await tx.complaint.update({
      where: { id },
      data: { archivedAt: archived ? new Date() : null, archivedBy: archived ? editor.name : null },
    });
    await logEdit(tx, 'complaint', id, editor, [{ field: 'archived', old: !archived, new: archived }]);
    return toRecord(updated);
  });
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
