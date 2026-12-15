/**
 * Complaints page helpers. Kept out of the 'use client' modules so any file
 * (server or client) can import them.
 */
import {
  COMPLAINT_SEVERITIES,
  categoryOf,
  customerKeyOf,
  inWindow,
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
      last: items[0].complaintDate,
      hot: items.some((c) => c.severity === 'urgent' && c.status === 'new'),
      repeat: items.filter((c) => inWindow(c, now, 0, 30)).length > 1,
    };
  });
}

export function complaintsCsv(list: ComplaintRecord[]): string {
  const header = ['العميلة', 'الجوال', 'المدينة', 'رقم الطلب', 'الفئة', 'الأولوية', 'رمز المنتج', 'المنتج', 'المقاس', 'التاريخ', 'المراجعة', 'طلب العميلة', 'الوصف', 'سجّلها', 'بلاغ الموظفة', 'ملاحظة المراجعة'];
  const rows = list.map((c) => [
    c.customerName, displayPhone(c.customerPhone), c.customerCity, c.orderNumber, categoryOf(c.category).name,
    severityLabel(c.severity), c.sku, c.productName, c.size, c.complaintDate.slice(0, 10),
    c.status === 'new' ? 'جديدة' : 'تمت المراجعة', c.request, c.description, c.createdBy, c.reportedBy, c.reviewNote,
  ]);
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\n');
}
