/**
 * Shipping problems (/complaints → الشحن): pure rules shared by the detector,
 * the API, the page and the tests. No server imports.
 */
import { ComplaintError, parseAttachments, type ComplaintAttachment } from './rules';

export const SHIP_TYPES = [
  { id: 'delay', name: 'تأخر في التوصيل', color: '#C98A2B' },
  { id: 'lost', name: 'فقدان أو توقف الحركة', color: '#B5413A' },
  { id: 'damage', name: 'تلف الشحنة', color: '#8E5B3A' },
  { id: 'notrecv', name: '«تم التسليم» ولم تستلم', color: '#A0376B' },
  { id: 'wrong', name: 'تسليم لغير المستلمة', color: '#6B4FA0' },
  { id: 'failed', name: 'فشل محاولة التسليم', color: '#2B7A9E' },
  { id: 'rts', name: 'رجوع للمرسل', color: '#5C7A3A' },
  { id: 'refuse', name: 'رفض استلام', color: '#7A7A7A' },
  { id: 'rude', name: 'سوء تعامل المندوب', color: '#B8587A' },
  { id: 'cod', name: 'مشكلة في مبلغ COD', color: '#2F7D4F' },
] as const;
export type ShipType = (typeof SHIP_TYPES)[number]['id'];
export const shipTypeOf = (id: string) => SHIP_TYPES.find((t) => t.id === id) ?? SHIP_TYPES[0];

export const CLAIM_STATUSES = [
  { id: 'new', name: 'جديدة' },
  { id: 'filed', name: 'رُفعت للشركة' },
  { id: 'waiting', name: 'بانتظار الرد' },
  { id: 'replied', name: 'رُدّت' },
  { id: 'paid', name: 'تم التعويض' },
  { id: 'rejected', name: 'رُفضت' },
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number]['id'];
export const claimName = (id: string) => CLAIM_STATUSES.find((c) => c.id === id)?.name ?? id;
const REPLIED_STATES = new Set(['replied', 'paid', 'rejected']);
export const isClaimOpen = (s: { claimStatus: string; dismissed: boolean }) =>
  !s.dismissed && ['new', 'filed', 'waiting', 'replied'].includes(s.claimStatus);
export const claimGroup = (claimStatus: string): 'new' | 'open' | 'closed' =>
  claimStatus === 'new' ? 'new' : claimStatus === 'paid' || claimStatus === 'rejected' ? 'closed' : 'open';

export const CARRIERS = {
  smsa: { name: 'سمسا', color: '#1F6FB2' },
  ajex: { name: 'إيجكس', color: '#C2571A' },
  other: { name: 'أخرى', color: '#7A6B5C' },
} as const;
export type Carrier = keyof typeof CARRIERS;

/** Salla's courier name/code ("سمسا", "إيجكس", "SMSA Express") → carrier. */
export function carrierOf(courier: string | null | undefined): Carrier | null {
  const v = (courier ?? '').toLowerCase();
  if (v.includes('سمسا') || v.includes('smsa')) return 'smsa';
  if (v.includes('إيجكس') || v.includes('ايجكس') || v.includes('ajex')) return 'ajex';
  return null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------- expected days

export type ExpectedDays = { rows: { cities: string[]; days: number }[]; otherDays: number };

/** From Jeddah. Rough numbers the reviewer edits on the page. */
export const DEFAULT_EXPECTED_DAYS: ExpectedDays = {
  rows: [
    { cities: ['جدة', 'Jeddah'], days: 1 },
    { cities: ['مكة المكرمة', 'مكة', 'الطائف', 'Makkah', 'Mecca', 'Taif'], days: 2 },
    { cities: ['المدينة المنورة', 'الرياض', 'Madinah', 'Medina', 'Riyadh'], days: 3 },
    { cities: ['الدمام', 'الخبر', 'الظهران', 'القصيم', 'بريدة', 'عنيزة', 'Dammam', 'Khobar', 'Buraidah'], days: 4 },
    { cities: ['أبها', 'خميس مشيط', 'جازان', 'تبوك', 'Abha', 'Jazan', 'Tabuk'], days: 5 },
  ],
  otherDays: 5,
};

export function normalizeCity(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/^ال/, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function expectedDaysFor(city: string | null | undefined, cfg: ExpectedDays): number {
  const wanted = normalizeCity(city);
  if (wanted) {
    for (const row of cfg.rows) {
      if (row.cities.some((c) => {
        const n = normalizeCity(c);
        return n && (n === wanted || wanted.startsWith(`${n} `) || n.startsWith(`${wanted} `));
      })) return row.days;
    }
  }
  return cfg.otherDays;
}

export function parseExpectedDays(value: unknown): ExpectedDays {
  const raw = typeof value === 'string' ? (() => { try { return JSON.parse(value); } catch { return null; } })() : value;
  if (!raw || typeof raw !== 'object') throw new ComplaintError('إعداد المدد غير صالح');
  const data = raw as { rows?: unknown; otherDays?: unknown };
  const day = (v: unknown) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 30) throw new ComplaintError('عدد الأيام بين 1 و30');
    return n;
  };
  if (!Array.isArray(data.rows) || data.rows.length > 30) throw new ComplaintError('قائمة المدن غير صالحة');
  const rows = data.rows.map((r) => {
    const row = r as { cities?: unknown; days?: unknown };
    const cities = (Array.isArray(row.cities) ? row.cities : [])
      .map((c) => (typeof c === 'string' ? c.trim() : ''))
      .filter(Boolean)
      .slice(0, 40);
    if (!cities.length) throw new ComplaintError('كل صف يحتاج مدينة واحدة على الأقل');
    return { cities, days: day(row.days) };
  });
  return { rows, otherDays: day(data.otherDays) };
}

/** Stored setting, or the defaults when empty/invalid. */
export function readExpectedDays(stored: string | null | undefined): ExpectedDays {
  if (!stored) return DEFAULT_EXPECTED_DAYS;
  try {
    return parseExpectedDays(stored);
  } catch {
    return DEFAULT_EXPECTED_DAYS;
  }
}

// ---------------------------------------------------------------- detection

export type Movement = { code: string | null; label: string | null; description: string | null; at: string | null };

type Kind = 'pickup' | 'delivered' | 'returned' | 'returning' | 'cancelled' | 'failed' | 'notfound' | 'other';

/** SMSA scan codes and AJEX status codes as seen in the live feeds. */
export function movementKind(carrier: Carrier, code: string | null): Kind {
  const c = (code ?? '').trim().toUpperCase();
  if (carrier === 'smsa') {
    if (c === 'DL') return 'delivered';
    if (c === 'RTS') return 'returned';
    if (c === 'PU') return 'pickup';
    if (c === 'PUX43' || c === 'CX') return 'cancelled';
    if (c.startsWith('DEX03')) return 'failed';
    return 'other';
  }
  if (carrier === 'ajex') {
    const n = Number.parseInt(c, 10);
    if (n === 604) return 'delivered';
    if (n === 609) return 'returned';
    if (n === 608) return 'returning';
    if (n === 201 || n === 210) return 'pickup';
    if (n === 102) return 'cancelled';
    if (n === 606) return 'failed';
    if (n === 809) return 'notfound';
  }
  return 'other';
}

export type Detection = {
  type: ShipType;
  rule: string;
  sentAt: Date;
  lastEventAt: Date;
};

export const STALL_DAYS = 3;
export const LATE_GRACE_DAYS = 2;

const days = (ms: number) => Math.floor(ms / DAY_MS);

/**
 * The problem on one outgoing shipment, if any. Shipments without carrier
 * movements (not picked up yet) and cancelled ones are skipped.
 *
 * Order: returned to sender › not found › stalled ≥3 days › failed attempt ›
 * later than expected + 2 days (delivered late counts too).
 */
export function detectShipmentProblem(args: {
  carrier: Carrier;
  movements: Movement[];
  expectedDays: number;
  now: Date;
  /**
   * Salla says delivered/returned (ARRIVED_ORDER_STATUSES). Older SMSA shipments miss scans,
   * so without a carrier delivery scan such a shipment is not called stalled
   * or late.
   */
  orderDone?: boolean;
}): Detection | null {
  const events = args.movements
    .filter((m) => m.at)
    .map((m) => ({ ...m, time: new Date(m.at!), kind: movementKind(args.carrier, m.code) }))
    .sort((a, b) => a.time.getTime() - b.time.getTime());
  if (!events.length) return null;

  const pickup = events.find((e) => e.kind === 'pickup') ?? events[0];
  const sentAt = pickup.time;
  const last = events[events.length - 1];
  const base = { sentAt, lastEventAt: last.time };
  if (last.kind === 'cancelled') return null;

  const returned = events.find((e) => e.kind === 'returned' || e.kind === 'returning');
  if (returned) {
    return { ...base, type: 'rts', rule: returned.kind === 'returned' ? 'أعيدت إلى المرسل' : 'بدأت الشركة إرجاعها إلى المرسل' };
  }
  if (last.kind === 'notfound') return { ...base, type: 'lost', rule: 'الشركة لم تعثر على الشحنة (قيد التحقيق)' };

  const limit = args.expectedDays + LATE_GRACE_DAYS;
  const delivered = [...events].reverse().find((e) => e.kind === 'delivered');
  if (delivered) {
    const took = days(delivered.time.getTime() - sentAt.getTime());
    return took > limit
      ? { ...base, type: 'delay', rule: `وصلت بعد ${took} أيام والمتوقع ${args.expectedDays}` }
      : null;
  }

  if (args.orderDone) return null;

  const quiet = days(args.now.getTime() - last.time.getTime());
  if (quiet >= STALL_DAYS) return { ...base, type: 'lost', rule: `لا حركة جديدة منذ ${quiet} أيام` };

  const failed = events.filter((e) => e.kind === 'failed');
  if (failed.length) {
    const f = failed[failed.length - 1];
    const what = f.description || f.label || f.code || '';
    return { ...base, type: 'failed', rule: `${failed.length > 1 ? `${failed.length} محاولات تسليم فاشلة` : 'محاولة تسليم فاشلة'}${what ? `: ${what}` : ''}` };
  }

  const age = days(args.now.getTime() - sentAt.getTime());
  if (age > limit) return { ...base, type: 'delay', rule: `مضى ${age} أيام على الإرسال والمتوقع ${args.expectedDays}` };
  return null;
}

/**
 * Salla order statuses after which the carrier leg is over. «تم التنفيذ»
 * (`completed`) is not one: the order gets it when it is packed, before the
 * carrier picks it up.
 */
export const DONE_ORDER_STATUSES = new Set(['delivered', 'restored', 'restoring', 'canceled', 'cancelled']);
/** Statuses that explain missing scans, so the shipment is not called stalled or late. */
export const ARRIVED_ORDER_STATUSES = new Set(['delivered', 'restored', 'restoring']);
/** Raise when the rules for "finished" change: shipments judged by older rules are checked again. */
export const FINISH_RULE_VERSION = 2;

/** No more movements expected: delivered, returned or cancelled (or Salla says so). */
export function shipmentFinished(carrier: Carrier, movements: Movement[], orderStatus: string | null): boolean {
  if (orderStatus && DONE_ORDER_STATUSES.has(orderStatus)) return true;
  return movements.some((m) => {
    const k = movementKind(carrier, m.code);
    return k === 'delivered' || k === 'returned' || k === 'cancelled';
  });
}

/** Whether the movements include a delivery scan (evidence for «لم تستلم»). */
export function deliveredScan(carrier: Carrier, movements: Movement[]): Movement | null {
  return [...movements].reverse().find((m) => movementKind(carrier, m.code) === 'delivered') ?? null;
}

/** Human-readable rules shown on the carriers view. */
export const DETECTION_RULES: [string, string, string][] = [
  ['رجوع للمرسل', 'مسح RTS لدى سمسا أو الحالة 608/609 لدى إيجكس ← «رجوع للمرسل»', 'سمسا · إيجكس'],
  ['لم يُعثر عليها', 'الحالة 809 لدى إيجكس ← «فقدان أو توقف الحركة»', 'إيجكس'],
  ['توقف الحركة', `${STALL_DAYS} أيام بلا مسح جديد قبل التسليم ← «فقدان أو توقف الحركة»`, 'سمسا · إيجكس'],
  ['فشل المحاولة', 'مسح DEX03 لدى سمسا أو الحالة 606 لدى إيجكس ← «فشل محاولة التسليم»', 'سمسا · إيجكس'],
  ['التأخر', `مضى على الاستلام من المستودع أكثر من المدة المتوقعة بيومين (أو وصلت متأخرة) ← «تأخر»`, 'سمسا · إيجكس'],
  ['لم تستلم', 'بلاغ موظفة أو مليحة بعد مسح التسليم ← «تم التسليم ولم تستلم»', 'بلاغ'],
];

// ---------------------------------------------------------------- reports & claims

export type ShipmentReportInput = {
  trackingNumber: string | null;
  orderNumber: string | null;
  type: ShipType | null;
  description: string;
  reportedBy: string | null;
  attachments: ComplaintAttachment[];
  externalId: string | null;
};

const REPORT_FIELDS = new Set(['trackingNumber', 'orderNumber', 'type', 'description', 'reportedBy', 'attachments', 'externalId']);

const str = (v: unknown, key: string, max: number): string | null => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' && typeof v !== 'number') throw new ComplaintError(`الحقل ${key} يجب أن يكون نصًا`);
  const t = String(v).trim();
  if (t.length > max) throw new ComplaintError(`الحقل ${key} أطول من ${max} حرفًا`);
  return t || null;
};

function parseShipType(raw: string | null): ShipType | null {
  if (!raw) return null;
  const found = SHIP_TYPES.find((t) => t.id === raw.toLowerCase() || t.name === raw);
  if (!found) throw new ComplaintError(`نوع غير معروف: ${raw}. المسموح: ${SHIP_TYPES.map((t) => t.id).join(', ')}`);
  return found.id;
}

export function parseShipmentReport(body: unknown): ShipmentReportInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ComplaintError('جسم الطلب يجب أن يكون JSON');
  const data = body as Record<string, unknown>;
  const unknown = Object.keys(data).filter((k) => !REPORT_FIELDS.has(k));
  if (unknown.length) throw new ComplaintError(`حقول غير معروفة: ${unknown.join(', ')}`);
  const trackingNumber = str(data.trackingNumber, 'trackingNumber', 40)?.replace(/\s+/g, '') ?? null;
  const orderNumber = str(data.orderNumber, 'orderNumber', 40)?.replace(/[#\s]/g, '') ?? null;
  if (!trackingNumber && !orderNumber) throw new ComplaintError('أدخل رقم الشحنة أو رقم الطلب');
  const description = str(data.description, 'description', 5000);
  if (!description) throw new ComplaintError('وصف المشكلة مطلوب (description)');
  const type = parseShipType(str(data.type, 'type', 40));
  return {
    trackingNumber,
    orderNumber,
    type,
    description,
    reportedBy: str(data.reportedBy, 'reportedBy', 80),
    attachments: parseAttachments(data.attachments),
    externalId: str(data.externalId, 'externalId', 120),
  };
}

const SHIPMENT_PATCH_FIELDS = ['description', 'type', 'reportId'];

/** API-key edit of an employee's report: its text and the problem type, never the claim. */
export function parseShipmentPatch(data: Record<string, unknown>): { description?: string; type?: ShipType; reportId: string | null } {
  const unknown = Object.keys(data).find((k) => !SHIPMENT_PATCH_FIELDS.includes(k));
  if (unknown) throw new ComplaintError(`حقل غير مسموح: ${unknown}. المسموح: ${SHIPMENT_PATCH_FIELDS.join(', ')}`, 400, unknown);
  if (data.description === undefined && data.type === undefined) throw new ComplaintError('أرسل description أو type');
  const out: { description?: string; type?: ShipType; reportId: string | null } = { reportId: null };
  const read = <T>(field: string, parse: () => T): T => {
    try {
      return parse();
    } catch (error) {
      if (error instanceof ComplaintError) throw new ComplaintError(error.message, error.status, field);
      throw error;
    }
  };
  out.reportId = read('reportId', () => str(data.reportId, 'reportId', 40));
  if (data.description !== undefined) {
    out.description = read('description', () => {
      const value = str(data.description, 'description', 5000);
      if (!value) throw new ComplaintError('وصف المشكلة مطلوب (description)');
      return value;
    });
  }
  if (data.type !== undefined) {
    out.type = read('type', () => {
      const type = parseShipType(str(data.type, 'type', 40));
      if (!type) throw new ComplaintError('نوع المشكلة مطلوب (type)');
      return type;
    });
  }
  return out;
}

export type ClaimFields = {
  claimStatus: string;
  claimTicket: string | null;
  claimAmount: number | null;
  claimCompensation: number | null;
  claimReply: string | null;
  claimNote: string | null;
  claimFiledAt: Date | null;
  claimRepliedAt: Date | null;
};

/**
 * A claim update from the page. Filed/replied dates are set the first time
 * the status moves past them and cleared when it moves back.
 */
export function applyClaimUpdate(prev: ClaimFields, body: unknown, now: Date): ClaimFields {
  if (!body || typeof body !== 'object') throw new ComplaintError('جسم الطلب غير صالح');
  const d = body as Record<string, unknown>;
  const status = typeof d.claimStatus === 'string' ? d.claimStatus : prev.claimStatus;
  if (!CLAIM_STATUSES.some((c) => c.id === status)) throw new ComplaintError('حالة المطالبة غير صالحة');
  const money = (v: unknown, fallback: number | null) => {
    if (v === undefined) return fallback;
    if (v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw new ComplaintError('المبلغ غير صالح');
    return Math.round(n * 100) / 100;
  };
  const text = (v: unknown, fallback: string | null, max: number) => (v === undefined ? fallback : str(v, 'text', max));
  const next: ClaimFields = {
    claimStatus: status,
    claimTicket: text(d.claimTicket, prev.claimTicket, 80),
    claimAmount: money(d.claimAmount, prev.claimAmount),
    claimCompensation: status === 'paid' ? money(d.claimCompensation, prev.claimCompensation) : null,
    claimReply: text(d.claimReply, prev.claimReply, 3000),
    claimNote: text(d.claimNote, prev.claimNote, 3000),
    claimFiledAt: prev.claimFiledAt,
    claimRepliedAt: prev.claimRepliedAt,
  };
  if (status === 'new') {
    next.claimFiledAt = null;
    next.claimRepliedAt = null;
  } else {
    next.claimFiledAt ??= now;
    next.claimRepliedAt = REPLIED_STATES.has(status) ? (prev.claimRepliedAt ?? now) : null;
  }
  return next;
}

/** A claim waiting 7+ days for the carrier's reply. */
export function isLateReply(s: { claimStatus: string; claimFiledAt: string | null; claimRepliedAt: string | null }, now: Date): boolean {
  if (!['filed', 'waiting'].includes(s.claimStatus) || !s.claimFiledAt || s.claimRepliedAt) return false;
  return now.getTime() - new Date(s.claimFiledAt).getTime() >= 7 * DAY_MS;
}

/** The page's shape of a shipment issue. */
export type ShipmentIssueRecord = {
  id: string;
  trackingNumber: string;
  carrier: Carrier;
  orderNumber: string | null;
  customerName: string | null;
  customerPhone: string | null;
  destinationCity: string | null;
  sentAt: string | null;
  type: string;
  rule: string | null;
  autoDetected: boolean;
  sources: string[];
  detectedAt: string;
  lastEventAt: string | null;
  claimStatus: string;
  claimTicket: string | null;
  claimAmount: number | null;
  claimCompensation: number | null;
  claimReply: string | null;
  claimNote: string | null;
  claimFiledAt: string | null;
  claimRepliedAt: string | null;
  dismissed: boolean;
  reports: { id: string; reportedBy: string | null; text: string; attachments: ComplaintAttachment[]; createdBy: string; createdAt: string }[];
};
