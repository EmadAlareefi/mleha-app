'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_REQUESTS,
  COMPLAINT_SEVERITIES,
  type ComplaintRecord,
} from '@/app/lib/complaints/rules';
import { displayPhone, uploadAttachments } from '../shared';
import { btnGhost, btnPrimary, FilePicker, inputCls, muted } from './ui';

type OrderInfo = {
  orderNumber: string;
  customerName: string | null;
  customerPhone: string | null;
  customerCity: string | null;
  items: { sku: string; name: string | null }[];
};

const EMPTY = {
  orderNumber: '',
  customerName: '',
  customerPhone: '',
  sku: '',
  size: '',
  category: '',
  severity: 'normal',
  request: '',
  description: '',
  reportedBy: '',
  attachments: '',
};

const label = 'grid gap-1 text-sm font-bold';

export function AddComplaint({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (c: ComplaintRecord, alert: string, uploadError: string | null) => void }) {
  const [form, setForm] = useState(EMPTY);
  const [order, setOrder] = useState<OrderInfo | null>(null);
  const [lookup, setLookup] = useState<'idle' | 'loading' | 'missing'>('idle');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const set = (k: keyof typeof EMPTY, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const reset = () => {
    setForm(EMPTY);
    setOrder(null);
    setLookup('idle');
    setError('');
    setFiles([]);
  };

  const findOrder = async () => {
    const ref = form.orderNumber.trim();
    if (!ref || ref === order?.orderNumber) return;
    setLookup('loading');
    setOrder(null);
    try {
      const res = await fetch(`/api/complaints/order-lookup?ref=${encodeURIComponent(ref)}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setLookup('missing');
        return;
      }
      setOrder(data.order);
      setLookup('idle');
      if (data.order.items.length === 1) set('sku', data.order.items[0].sku);
    } catch {
      setLookup('missing');
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const urls = form.attachments.split(/\s+/).map((u) => u.trim()).filter(Boolean);
      const body: Record<string, unknown> = {
        orderNumber: form.orderNumber || undefined,
        customerName: order ? undefined : form.customerName || undefined,
        customerPhone: order ? undefined : form.customerPhone || undefined,
        sku: form.sku || undefined,
        size: form.size || undefined,
        category: form.category,
        severity: form.severity,
        request: form.request || undefined,
        description: form.description,
        reportedBy: form.reportedBy || undefined,
        attachments: urls.length ? urls : undefined,
      };
      const res = await fetch('/api/complaints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ الشكوى');
      // The complaint is saved by now; a failed upload can be added later from «تعديل».
      const upload = files.length ? await uploadAttachments(data.complaint.id, files) : null;
      onCreated(upload?.complaint ?? data.complaint, data.alert?.status ?? 'none', upload?.error ?? null);
      reset();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ الشكوى');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-h-[92vh] max-w-[520px] overflow-auto rounded-[20px] p-6">
        <DialogTitle className="text-xl font-bold">إضافة شكوى</DialogTitle>
        <DialogDescription className={cn('text-[13px]', muted)}>تُجلب بيانات العميلة والمنتج من طلب سلة تلقائيًا.</DialogDescription>
        <form onSubmit={submit} className="grid gap-3">
          <label className={label}>
            رقم الطلب
            <input className={inputCls} inputMode="numeric" value={form.orderNumber} onChange={(e) => set('orderNumber', e.target.value)} onBlur={findOrder} placeholder="مثال: 2043381" />
          </label>
          {lookup === 'loading' && <p className={cn('flex items-center gap-2 text-[13px]', muted)}><Loader2 className="size-4 animate-spin" /> جارٍ البحث عن الطلب…</p>}
          {order && (
            <p className="rounded-xl bg-[#F0E6D6] px-3 py-2 text-[13px]">
              <b>{order.customerName || 'عميلة'}</b>
              {order.customerPhone && <> · {displayPhone(order.customerPhone)}</>}
              {order.customerCity && <> · {order.customerCity}</>}
            </p>
          )}
          {(lookup === 'missing' || !form.orderNumber.trim()) && (
            <>
              {lookup === 'missing' && <p className="text-[13px] text-[#9A5B00]">لم يُعثر على الطلب في سلة. أدخل بيانات العميلة.</p>}
              <div className="grid grid-cols-2 gap-3">
                <label className={label}>
                  اسم العميلة
                  <input className={inputCls} value={form.customerName} onChange={(e) => set('customerName', e.target.value)} />
                </label>
                <label className={label}>
                  الجوال
                  <input className={inputCls} inputMode="tel" dir="ltr" value={form.customerPhone} onChange={(e) => set('customerPhone', e.target.value)} />
                </label>
              </div>
            </>
          )}
          <div className="grid grid-cols-[1fr_110px] gap-3">
            <label className={label}>
              المنتج (رمز SKU)
              {order && order.items.length > 0 ? (
                <select className={inputCls} value={form.sku} onChange={(e) => set('sku', e.target.value)}>
                  <option value="">— غير مرتبطة بمنتج —</option>
                  {order.items.map((i) => (
                    <option key={i.sku} value={i.sku}>{i.name ? `${i.name} (${i.sku})` : i.sku}</option>
                  ))}
                </select>
              ) : (
                <input className={inputCls} dir="ltr" value={form.sku} onChange={(e) => set('sku', e.target.value)} placeholder="اختياري" />
              )}
            </label>
            <label className={label}>
              المقاس
              <input className={inputCls} dir="ltr" value={form.size} onChange={(e) => set('size', e.target.value)} />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className={label}>
              الفئة
              <select className={inputCls} required value={form.category} onChange={(e) => set('category', e.target.value)}>
                <option value="" disabled>اختر…</option>
                {COMPLAINT_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className={label}>
              الأولوية
              <select className={inputCls} value={form.severity} onChange={(e) => set('severity', e.target.value)}>
                {Object.entries(COMPLAINT_SEVERITIES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className={label}>
              طلب العميلة
              <select className={inputCls} value={form.request} onChange={(e) => set('request', e.target.value)}>
                <option value="">—</option>
                {COMPLAINT_REQUESTS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <label className={label}>
              بلاغ الموظفة
              <input className={inputCls} value={form.reportedBy} onChange={(e) => set('reportedBy', e.target.value)} placeholder="من استقبلت الشكوى" />
            </label>
          </div>
          <label className={label}>
            وصف الشكوى
            <textarea className={cn(inputCls, 'min-h-[90px] resize-y')} required value={form.description} onChange={(e) => set('description', e.target.value)} />
          </label>
          <div className={label}>
            الصور والملفات
            <FilePicker files={files} onChange={setFiles} />
          </div>
          <label className={label}>
            روابط المرفقات <span className={cn('text-xs font-normal', muted)}>(اختياري، رابط في كل سطر)</span>
            <textarea className={cn(inputCls, 'min-h-[50px] resize-y')} dir="ltr" value={form.attachments} onChange={(e) => set('attachments', e.target.value)} placeholder="https://…" />
          </label>
          {error && <p className="rounded-xl bg-[#FBE3E1] px-3 py-2 text-sm text-[#B3261E]">{error}</p>}
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" className={cn(btnGhost, 'justify-center')} onClick={onClose}>إلغاء</button>
            <button type="submit" className={cn(btnPrimary, 'justify-center')} disabled={saving || lookup === 'loading'}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              حفظ الشكوى
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
