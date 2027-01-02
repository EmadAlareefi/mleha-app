/**
 * Complaints: pure rules shared by the API, the page and the tests.
 * No server imports here: the client page imports this module.
 */

export const COMPLAINT_CATEGORIES = [
  { id: 'defect', name: 'عيب في المنتج', color: '#C2553B' },
  { id: 'size', name: 'مقاس لا يناسب', color: '#3E7CB1' },
  { id: 'photo', name: 'اختلاف عن الصورة', color: '#7C6BAF' },
  { id: 'missing', name: 'طلب ناقص أو خاطئ', color: '#5B8C85' },
  { id: 'refund', name: 'استرجاع أو استرداد', color: '#A0527C' },
  { id: 'staff', name: 'تعامل الموظفين', color: '#D07B4F' },
  { id: 'other', name: 'أخرى', color: '#B7A58E' },
] as const;

/** No longer offered: delivery problems belong to the «الشحن» tab. Kept for old rows. */
const SHIP_CATEGORY = { id: 'ship', name: 'تأخر أو مشكلة في الشحن', color: '#D9A441' } as const;

export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number]['id'];

export const COMPLAINT_SEVERITIES = { urgent: 'عاجلة', normal: 'عادية', low: 'منخفضة' } as const;
export type ComplaintSeverity = keyof typeof COMPLAINT_SEVERITIES;

export const COMPLAINT_REQUESTS = ['استبدال', 'استرجاع', 'تعويض', 'استرداد', 'اعتذار فقط'] as const;

export const ATTACHMENT_TYPES = ['image', 'audio', 'video', 'file'] as const;
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];
export type ComplaintAttachment = { type: AttachmentType; url: string; name?: string };
/** Files uploaded to the app itself; everything else must be an https link. */
export const COMPLAINT_FILE_PATH = '/api/complaints/files/';

export const DEFAULT_ALERT_THRESHOLD = 5;
export const ALERT_WINDOW_DAYS = 30;

export function categoryOf(id: string | null | undefined): { id: string; name: string; color: string } {
  if (id === SHIP_CATEGORY.id) return SHIP_CATEGORY;
  return COMPLAINT_CATEGORIES.find((c) => c.id === id) ?? COMPLAINT_CATEGORIES[COMPLAINT_CATEGORIES.length - 1];
}

/** The shape the page works with (dates as ISO strings). */
export type ComplaintRecord = {
  id: string;
  externalId: string | null;
  orderNumber: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerCity: string | null;
  sku: string | null;
  sallaProductId: string | null;
  productName: string | null;
  productImageUrl: string | null;
  size: string | null;
  category: string;
  severity: string;
  request: string | null;
  description: string;
  shipmentRef: string | null;
  attachments: ComplaintAttachment[];
  reportedBy: string | null;
  createdBy: string;
  source: string;
  status: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  tags: string[];
  resolution: Resolution | null;
  resolutionGiven: string | null;
  archivedAt: string | null;
  archivedBy: string | null;
  complaintDate: string;
  createdAt: string;
};

export const RESOLUTIONS = { proc: 'قيد المعالجة', waiting: 'بانتظار العميلة', solved: 'تم الحل' } as const;
export type Resolution = keyof typeof RESOLUTIONS;
export const isResolution = (v: unknown): v is Resolution => typeof v === 'string' && v in RESOLUTIONS;

/** Display status: new until reviewed, then the resolution (default «قيد المعالجة»). */
export function statusText(c: { status: string; resolution: string | null }): string {
  if (c.status === 'new') return 'جديدة';
  return RESOLUTIONS[(isResolution(c.resolution) ? c.resolution : 'proc')];
}
/** Reviewed but not solved yet. */
export const isOpenAfterReview = (c: { status: string; resolution: string | null }) => c.status !== 'new' && c.resolution !== 'solved';
export const isSolved = (c: { status: string; resolution: string | null }) => c.status !== 'new' && c.resolution === 'solved';

export class ComplaintError extends Error {
  /** `field`: the request field at fault, returned to API callers. */
  constructor(message: string, public status = 400, public field?: string) {
    super(message);
  }
}

// ---------------------------------------------------------------- input

export type ComplaintInput = {
  externalId: string | null;
  orderNumber: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerCity: string | null;
  sku: string | null;
  size: string | null;
  category: ComplaintCategory;
  severity: ComplaintSeverity;
  request: string | null;
  description: string;
  shipmentRef: string | null;
  attachments: ComplaintAttachment[];
  reportedBy: string | null;
  tags: string[];
  complaintDate: Date | null;
};

const toLatinDigits = (value: string) =>
  value
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));

function text(body: Record<string, unknown>, key: string, max: number): string | null {
  const value = body[key];
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' && typeof value !== 'number') throw new ComplaintError(`الحقل ${key} يجب أن يكون نصًا`);
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (trimmed.length > max) throw new ComplaintError(`الحقل ${key} أطول من ${max} حرفًا`);
  return trimmed;
}

/** Order numbers arrive as "#2043381", "٢٠٤٣٣٨١" or with spaces. */
export function cleanOrderNumber(value: string | null): string | null {
  if (!value) return null;
  const cleaned = toLatinDigits(value).replace(/[#\s]/g, '');
  return cleaned || null;
}

function parseCategory(value: unknown): ComplaintCategory {
  if (typeof value !== 'string' || !value.trim()) throw new ComplaintError('الفئة مطلوبة (category)');
  const wanted = value.trim();
  if (wanted.toLowerCase() === SHIP_CATEGORY.id || wanted === SHIP_CATEGORY.name) {
    throw new ComplaintError('مشاكل الشحن تُسجَّل في تبويب الشحن (POST /api/complaints/shipments)');
  }
  const found = COMPLAINT_CATEGORIES.find((c) => c.id === wanted.toLowerCase() || c.name === wanted);
  if (!found) {
    throw new ComplaintError(`فئة غير معروفة: ${wanted}. المسموح: ${COMPLAINT_CATEGORIES.map((c) => c.id).join(', ')}`);
  }
  return found.id;
}

function parseSeverity(value: unknown): ComplaintSeverity {
  if (value === undefined || value === null || value === '') return 'normal';
  if (typeof value !== 'string') throw new ComplaintError('الأولوية غير صالحة (severity)');
  const wanted = value.trim();
  const entry = Object.entries(COMPLAINT_SEVERITIES).find(([id, label]) => id === wanted.toLowerCase() || label === wanted);
  if (!entry) throw new ComplaintError('الأولوية يجب أن تكون urgent أو normal أو low');
  return entry[0] as ComplaintSeverity;
}

export function guessAttachmentType(url: string): AttachmentType {
  const path = url.split(/[?#]/)[0].toLowerCase();
  if (/\.(jpe?g|png|gif|webp|heic|bmp)$/.test(path)) return 'image';
  if (/\.(mp3|ogg|oga|opus|m4a|aac|wav|amr)$/.test(path)) return 'audio';
  if (/\.(mp4|mov|webm|3gp|mkv)$/.test(path)) return 'video';
  return 'file';
}

export function parseAttachments(value: unknown): ComplaintAttachment[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ComplaintError('المرفقات يجب أن تكون قائمة (attachments)');
  if (value.length > 20) throw new ComplaintError('الحد الأقصى 20 مرفقًا');
  return value.map((item) => {
    const raw = typeof item === 'string' ? { url: item } : (item as Record<string, unknown>);
    const url = typeof raw?.url === 'string' ? raw.url.trim() : '';
    const uploaded = url.startsWith(COMPLAINT_FILE_PATH) && /^[a-z0-9]+$/i.test(url.slice(COMPLAINT_FILE_PATH.length));
    if ((!uploaded && !/^https:\/\/\S+$/i.test(url)) || url.length > 2000) throw new ComplaintError('رابط مرفق غير صالح (يجب أن يبدأ بـ https://)');
    const type = typeof raw.type === 'string' && (ATTACHMENT_TYPES as readonly string[]).includes(raw.type)
      ? (raw.type as AttachmentType)
      : guessAttachmentType(url);
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 200) : '';
    return name ? { type, url, name } : { type, url };
  });
}

/** Tags: up to 10, «#» and extra spaces removed, duplicates dropped. */
export function parseTags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ComplaintError('الوسوم يجب أن تكون قائمة نصوص (tags)');
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') throw new ComplaintError('الوسوم يجب أن تكون قائمة نصوص (tags)');
    const tag = item.replace(/^#+/, '').replace(/\s+/g, ' ').trim();
    if (!tag) continue;
    if (tag.length > 40) throw new ComplaintError('الوسم أطول من 40 حرفًا');
    if (!out.includes(tag)) out.push(tag);
  }
  if (out.length > 10) throw new ComplaintError('الحد الأقصى 10 وسوم');
  return out;
}

const KNOWN_FIELDS = new Set([
  'tags',
  'externalId', 'orderNumber', 'customerName', 'customerPhone', 'customerCity', 'sku', 'size', 'category',
  'severity', 'request', 'description', 'shipmentRef', 'attachments', 'reportedBy', 'complaintDate',
]);

export function parseComplaintInput(body: unknown): ComplaintInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ComplaintError('جسم الطلب يجب أن يكون JSON');
  const data = body as Record<string, unknown>;
  const unknown = Object.keys(data).filter((key) => !KNOWN_FIELDS.has(key));
  if (unknown.length) throw new ComplaintError(`حقول غير معروفة: ${unknown.join(', ')}`);

  const description = text(data, 'description', 5000);
  if (!description) throw new ComplaintError('وصف الشكوى مطلوب (description)');

  const orderNumber = cleanOrderNumber(text(data, 'orderNumber', 40));
  const customerPhone = text(data, 'customerPhone', 30);
  if (!orderNumber && !customerPhone) throw new ComplaintError('أدخل رقم الطلب أو جوال العميلة');

  let complaintDate: Date | null = null;
  const rawDate = text(data, 'complaintDate', 40);
  if (rawDate) {
    complaintDate = new Date(rawDate);
    if (Number.isNaN(complaintDate.getTime())) throw new ComplaintError('تاريخ الشكوى غير صالح (complaintDate)');
    if (complaintDate.getTime() > Date.now() + 5 * 60_000) throw new ComplaintError('تاريخ الشكوى في المستقبل');
  }

  const sku = text(data, 'sku', 80);
  return {
    externalId: text(data, 'externalId', 120),
    orderNumber,
    customerName: text(data, 'customerName', 120),
    customerPhone: customerPhone ? toLatinDigits(customerPhone) : null,
    customerCity: text(data, 'customerCity', 80),
    sku: sku ? sku.toUpperCase() : null,
    size: text(data, 'size', 30),
    category: parseCategory(data.category),
    severity: parseSeverity(data.severity),
    request: text(data, 'request', 60),
    description,
    shipmentRef: text(data, 'shipmentRef', 80),
    attachments: parseAttachments(data.attachments),
    reportedBy: text(data, 'reportedBy', 80),
    tags: parseTags(data.tags),
    complaintDate,
  };
}

// ---------------------------------------------------------------- edits

export const EDITABLE_FIELDS = ['description', 'category', 'severity', 'request', 'sku', 'size', 'orderNumber', 'tags', 'attachments'] as const;
export type ComplaintPatch = Partial<Pick<ComplaintInput, (typeof EDITABLE_FIELDS)[number]>>;

/** One changed value in the edit log. */
export type FieldChange = { field: string; old: unknown; new: unknown };
export type EditRecord = { id: string; changes: FieldChange[]; editedBy: string; viaApi: boolean; createdAt: string };

export const FIELD_LABELS: Record<string, string> = {
  description: 'الوصف',
  category: 'الفئة',
  severity: 'الأولوية',
  request: 'طلب العميلة',
  sku: 'رمز المنتج',
  size: 'المقاس',
  orderNumber: 'رقم الطلب',
  tags: 'الوسوم',
  attachments: 'المرفقات',
  customerName: 'العميلة',
  customerPhone: 'الجوال',
  customerCity: 'المدينة',
  productName: 'المنتج',
  archived: 'الأرشفة',
  type: 'نوع المشكلة',
};

function atField<T>(field: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof ComplaintError) throw new ComplaintError(error.message, error.status, field);
    throw error;
  }
}

/** The body of an edit as an object, with `editedBy` split off. Only the API key may send it. */
export function splitEditedBy(body: unknown, viaApiKey: boolean): { data: Record<string, unknown>; editedBy: string | null } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ComplaintError('جسم الطلب يجب أن يكون JSON');
  const { editedBy, ...data } = body as Record<string, unknown>;
  if (editedBy !== undefined && !viaApiKey) throw new ComplaintError('حقول غير معروفة: editedBy', 400, 'editedBy');
  return { data, editedBy: atField('editedBy', () => text({ editedBy }, 'editedBy', 80)) };
}

/** Only the fields sent are returned; null clears an optional one. */
export function parseComplaintPatch(data: Record<string, unknown>): ComplaintPatch {
  const unknown = Object.keys(data).find((key) => !(EDITABLE_FIELDS as readonly string[]).includes(key));
  if (unknown) throw new ComplaintError(`حقل غير مسموح: ${unknown}. المسموح: ${EDITABLE_FIELDS.join(', ')}`, 400, unknown);
  if (!Object.keys(data).length) throw new ComplaintError('لا يوجد حقل للتعديل');
  const patch: ComplaintPatch = {};
  const read = <K extends (typeof EDITABLE_FIELDS)[number]>(key: K, parse: () => NonNullable<ComplaintPatch[K]> | ComplaintPatch[K]) => {
    if (data[key] !== undefined) patch[key] = atField(key, parse) as ComplaintPatch[K];
  };
  read('description', () => {
    const value = text(data, 'description', 5000);
    if (!value) throw new ComplaintError('وصف الشكوى مطلوب (description)');
    return value;
  });
  read('category', () => parseCategory(data.category));
  read('severity', () => parseSeverity(data.severity));
  read('request', () => text(data, 'request', 60));
  read('sku', () => text(data, 'sku', 80)?.toUpperCase() ?? null);
  read('size', () => text(data, 'size', 30));
  read('orderNumber', () => cleanOrderNumber(text(data, 'orderNumber', 40)));
  read('tags', () => parseTags(data.tags));
  read('attachments', () => parseAttachments(data.attachments));
  return patch;
}

/** JSON with sorted keys: Postgres jsonb does not keep key order. */
const stable = (value: unknown): string =>
  JSON.stringify(value ?? null, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v
  );

/** Fields whose value really changes, for the edit log. */
export function diffFields(before: Record<string, unknown>, next: Record<string, unknown>): FieldChange[] {
  return Object.keys(next)
    .filter((field) => next[field] !== undefined && stable(before[field]) !== stable(next[field]))
    .map((field) => ({ field, old: before[field] ?? null, new: next[field] ?? null }));
}

// ---------------------------------------------------------------- dates

const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Calendar day in Riyadh (UTC+3, no DST) as YYYY-MM-DD. */
export function riyadhDay(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return new Date(date.getTime() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

/** Whole Riyadh days between the complaint and `now` (0 = today). */
export function ageInDays(value: Date | string, now: Date): number {
  const a = Date.parse(`${riyadhDay(value)}T00:00:00Z`);
  const b = Date.parse(`${riyadhDay(now)}T00:00:00Z`);
  return Math.round((b - a) / DAY_MS);
}

/** Complaints whose age is in [from, to) days. */
export function inWindow(c: { complaintDate: string }, now: Date, from: number, to: number) {
  const age = ageInDays(c.complaintDate, now);
  return age >= from && age < to;
}

/** The last `n` Riyadh days, oldest first, ending today. */
export function lastDays(n: number, now: Date): string[] {
  const today = Date.parse(`${riyadhDay(now)}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => new Date(today - (n - 1 - i) * DAY_MS).toISOString().slice(0, 10));
}

// ---------------------------------------------------------------- grouping

/** Product identity for counting: Salla product id when known, else the SKU. */
export function productKeyOf(c: { sallaProductId: string | null; sku: string | null }): string | null {
  if (c.sallaProductId) return `p:${c.sallaProductId}`;
  if (c.sku) return `s:${c.sku.toUpperCase()}`;
  return null;
}

/** Customer identity: phone digits, else the order number, else the complaint itself. */
export function customerKeyOf(c: { id: string; customerPhone: string | null; orderNumber: string | null }): string {
  const digits = (c.customerPhone ?? '').replace(/\D/g, '');
  if (digits.length >= 9) return `t:${digits.slice(-9)}`;
  if (c.orderNumber) return `o:${c.orderNumber}`;
  return `c:${c.id}`;
}

export function topOf(values: (string | null | undefined)[]): string | null {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: string | null = null;
  let bestN = 0;
  for (const [k, n] of counts) if (n > bestN) [best, bestN] = [k, n];
  return best;
}

export type ProductStat = {
  key: string;
  sku: string | null;
  name: string;
  imageUrl: string | null;
  items: ComplaintRecord[];
  n: number;
};

/** Products with complaints in the last 30 days, most first. */
export function productStats(list: ComplaintRecord[], now: Date): ProductStat[] {
  const by = new Map<string, ComplaintRecord[]>();
  for (const c of list) {
    if (!inWindow(c, now, 0, ALERT_WINDOW_DAYS)) continue;
    const key = productKeyOf(c);
    if (!key) continue;
    if (!by.has(key)) by.set(key, []);
    by.get(key)!.push(c);
  }
  return [...by.entries()]
    .map(([key, items]) => {
      const named = items.find((c) => c.productName) ?? items[0];
      return {
        key,
        sku: named.sku,
        name: named.productName || named.sku || 'منتج',
        imageUrl: items.find((c) => c.productImageUrl)?.productImageUrl ?? null,
        items,
        n: items.length,
      };
    })
    .sort((a, b) => b.n - a.n);
}

export type Level = 'ok' | 'near' | 'over';
export function levelOf(n: number, threshold: number): Level {
  if (n >= threshold) return 'over';
  if (n >= threshold - 2) return 'near';
  return 'ok';
}
export const LEVEL_TEXT: Record<Level, string> = { ok: 'ضمن الطبيعي', near: 'قارب الحد', over: 'تجاوز الحد' };

/** Arabic count phrase: لا شكاوى / شكوى واحدة / شكويان / 3 شكاوى / 11 شكوى. */
export function countText(n: number): string {
  if (n === 0) return 'لا شكاوى';
  if (n === 1) return 'شكوى واحدة';
  if (n === 2) return 'شكويان';
  if (n <= 10) return `${n} شكاوى`;
  return `${n} شكوى`;
}

/** Percent change vs the previous period; null when there is nothing to compare. */
export function percentChange(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / previous) * 100);
}

/**
 * Complaints concentrated in one size: 3 or more, and at least half of the
 * product's complaints (pass the last-30-days list).
 */
export function sizeHot(items: { size: string | null }[]): { size: string; n: number; total: number } | null {
  const counts = new Map<string, number>();
  for (const c of items) if (c.size) counts.set(c.size, (counts.get(c.size) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!top || top[1] < 3 || top[1] / items.length < 0.5) return null;
  return { size: top[0], n: top[1], total: items.length };
}

export type FixComparison = {
  daysSince: number;
  /** Complaints in the 30 days before the fix. */
  before: number;
  /** Complaints since the fix. */
  after: number;
  /** Weekly rates; null until 7 days have passed or with nothing before. */
  weeklyBefore: number | null;
  weeklyAfter: number | null;
  change: number | null;
};

/** Before/after a product fix, as weekly complaint rates. */
export function compareFix(items: { complaintDate: string }[], fixedAt: string, now: Date): FixComparison {
  const daysSince = Math.max(0, ageInDays(fixedAt, now));
  const ages = items.map((c) => ageInDays(c.complaintDate, now));
  const before = ages.filter((a) => a > daysSince && a <= daysSince + 30).length;
  const after = ages.filter((a) => a <= daysSince).length;
  if (daysSince < 7 || before === 0) return { daysSince, before, after, weeklyBefore: null, weeklyAfter: null, change: null };
  const weeklyBefore = (before / 30) * 7;
  const weeklyAfter = (after / daysSince) * 7;
  return { daysSince, before, after, weeklyBefore, weeklyAfter, change: Math.round(((weeklyAfter - weeklyBefore) / weeklyBefore) * 100) };
}

/** Tag counts, most used first. */
export function tagCounts(items: { tags: string[] }[]): [string, number][] {
  const m = new Map<string, number>();
  for (const c of items) for (const t of c.tags) m.set(t, (m.get(t) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

// ---------------------------------------------------------------- alerts

/**
 * Whether to send the WhatsApp alert after a new complaint: the product has
 * reached the limit within 30 days and no alert was sent in the last 30 days.
 */
export function shouldSendAlert(args: { count: number; threshold: number; lastSentAt: Date | null; now: Date }): boolean {
  if (args.threshold < 1 || args.count < args.threshold) return false;
  if (!args.lastSentAt) return true;
  return args.now.getTime() - args.lastSentAt.getTime() >= ALERT_WINDOW_DAYS * DAY_MS;
}
