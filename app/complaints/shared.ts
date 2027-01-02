/**
 * Complaints page helpers. Kept out of the 'use client' modules so any file
 * (server or client) can import them.
 */
import {
  COMPLAINT_SEVERITIES,
  categoryOf,
  customerKeyOf,
  inWindow,
  isOpenAfterReview,
  statusText,
  type ComplaintRecord,
} from '@/app/lib/complaints/rules';

const TZ = 'Asia/Riyadh';

export const fmtGregorian = (iso: string) =>
  new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ }).format(new Date(iso));
export const fmtHijri = (iso: string) =>
  new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ }).format(new Date(iso));
export const fmtDayLabel = (day: string) =>
  new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
export const fmtMonth = (date: Date) =>
  new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { month: 'long', year: 'numeric', timeZone: TZ }).format(date);
export const fmtHijriMonth = (date: Date) =>
  new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', { month: 'long', year: 'numeric', timeZone: TZ }).format(date);

/** Local display of +9665XXXXXXXX as 05XXXXXXXX; other numbers as stored. */
export function displayPhone(phone: string | null): string {
  if (!phone) return '';
  const m = /^\+966(5\d{8})$/.exec(phone);
  return m ? `0${m[1]}` : phone;
}

export const severityLabel = (s: string) => COMPLAINT_SEVERITIES[s as keyof typeof COMPLAINT_SEVERITIES] ?? s;
export const SEVERITY_WEIGHT: Record<string, number> = { urgent: 0, normal: 1, low: 2 };

export type CustomerGroup = {
  key: string;
  name: string;
  phone: string | null;
  city: string | null;
  items: ComplaintRecord[];
  newCount: number;
  /** Reviewed but not solved yet. */
  openCount: number;
  /** ISO date of the latest complaint. */
  last: string;
  /** Has an unreviewed urgent complaint. */
  hot: boolean;
  /** More than one complaint in the last 30 days. */
  repeat: boolean;
};

export function groupByCustomer(list: ComplaintRecord[], now: Date): CustomerGroup[] {
  const by = new Map<string, ComplaintRecord[]>();
  for (const c of list) {
    const key = customerKeyOf(c);
    if (!by.has(key)) by.set(key, []);
    by.get(key)!.push(c);
  }
  return [...by.entries()].map(([key, raw]) => {
    const items = [...raw].sort((a, b) => b.complaintDate.localeCompare(a.complaintDate));
    const pick = <K extends keyof ComplaintRecord>(k: K) => items.find((c) => c[k])?.[k] ?? null;
    return {
      key,
      name: (pick('customerName') as string | null) || displayPhone(pick('customerPhone') as string | null) || `طلب ${items[0].orderNumber ?? ''}`.trim(),
      phone: pick('customerPhone') as string | null,
      city: pick('customerCity') as string | null,
      items,
      newCount: items.filter((c) => c.status === 'new').length,
      openCount: items.filter(isOpenAfterReview).length,
      last: items[0].complaintDate,
      hot: items.some((c) => c.severity === 'urgent' && c.status === 'new'),
      repeat: items.filter((c) => inWindow(c, now, 0, 30)).length > 1,
    };
  });
}

export function complaintsCsv(list: ComplaintRecord[]): string {
  const header = ['العميلة', 'الجوال', 'المدينة', 'رقم الطلب', 'الفئة', 'الأولوية', 'رمز المنتج', 'المنتج', 'المقاس', 'التاريخ', 'الحالة', 'ما قُدِّم', 'الوسوم', 'طلب العميلة', 'الوصف', 'سجّلها', 'بلاغ الموظفة', 'ملاحظة المراجعة'];
  const rows = list.map((c) => [
    c.customerName, displayPhone(c.customerPhone), c.customerCity, c.orderNumber, categoryOf(c.category).name,
    severityLabel(c.severity), c.sku, c.productName, c.size, c.complaintDate.slice(0, 10),
    statusText(c), c.resolution === 'solved' ? c.resolutionGiven : '', c.tags.join(' | '), c.request, c.description, c.createdBy, c.reportedBy, c.reviewNote,
  ]);
  return toCsv([header, ...rows]);
}

/** Excel-friendly CSV: BOM so Arabic opens correctly, every cell quoted. */
export function toCsv(rows: unknown[][]): string {
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\n');
}

export function downloadCsv(text: string, name: string) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(a.href);
}

// ---------------------------------------------------------------- uploads

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Phone photos are often over the 4 MB limit: shrink those before sending. */
async function shrinkImage(file: File): Promise<File> {
  if (file.size <= MAX_UPLOAD_BYTES || !file.type.startsWith('image/')) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  return blob ? new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
}

/** Uploads files to a complaint one by one; returns the complaint after the last one that was saved. */
export async function uploadAttachments(id: string, files: File[]): Promise<{ complaint: ComplaintRecord | null; error: string | null }> {
  let complaint: ComplaintRecord | null = null;
  const failed: string[] = [];
  for (const original of files) {
    try {
      const file = await shrinkImage(original);
      if (file.size > MAX_UPLOAD_BYTES) throw new Error('أكبر من 4 ميجابايت');
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`/api/complaints/${id}/attachments`, { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر الرفع');
      complaint = data.complaint;
    } catch (err) {
      failed.push(`${original.name}: ${err instanceof Error ? err.message : 'تعذر الرفع'}`);
    }
  }
  return { complaint, error: failed.length ? `لم تُرفع بعض الملفات — ${failed.join('، ')}` : null };
}
