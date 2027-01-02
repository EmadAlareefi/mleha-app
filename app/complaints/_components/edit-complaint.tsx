'use client';

import { useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_REQUESTS,
  COMPLAINT_SEVERITIES,
  categoryOf,
  type ComplaintRecord,
} from '@/app/lib/complaints/rules';
import { uploadAttachments } from '../shared';
import { btnGhost, btnPrimary, FilePicker, inputCls, muted } from './ui';

const label = 'grid gap-1 text-sm font-bold';

const formOf = (c: ComplaintRecord) => ({
  orderNumber: c.orderNumber ?? '',
  sku: c.sku ?? '',
  size: c.size ?? '',
  category: c.category,
  severity: c.severity,
  request: c.request ?? '',
  description: c.description,
  tags: c.tags.join('، '),
});
type Form = ReturnType<typeof formOf>;

const splitTags = (v: string) => v.split(/[,،\n]/).map((t) => t.trim()).filter(Boolean);

/** Mount with key={complaint.id}: the form starts from the complaint it is given. */
export function EditComplaint({ complaint, onClose, onSaved }: { complaint: ComplaintRecord; onClose: () => void; onSaved: (c: ComplaintRecord) => void }) {
  const [initial] = useState(() => formOf(complaint));
  const [form, setForm] = useState<Form>(initial);
  const [attachments, setAttachments] = useState(complaint.attachments);
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof Form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      // Only what changed is sent; an emptied field is sent as null.
      const body: Record<string, unknown> = {};
      for (const key of Object.keys(form) as (keyof Form)[]) {
        if (form[key] === initial[key]) continue;
        body[key] = key === 'tags' ? splitTags(form.tags) : form[key].trim() || null;
      }
      if (attachments.length !== complaint.attachments.length) body.attachments = attachments;
      let saved = complaint;
      if (Object.keys(body).length) {
        const res = await fetch(`/api/complaints/${complaint.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'تعذر حفظ التعديل');
        saved = data.complaint;
        onSaved(saved);
      }
      if (files.length) {
        const upload = await uploadAttachments(complaint.id, files);
        if (upload.complaint) onSaved(upload.complaint);
        if (upload.error) {
          setFiles([]);
          setAttachments((upload.complaint ?? saved).attachments);
          throw new Error(upload.error);
        }
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ التعديل');
    } finally {
      setSaving(false);
    }
  };

  const category = categoryOf(complaint.category);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-h-[92vh] max-w-[520px] overflow-auto rounded-[20px] p-6">
        <DialogTitle className="text-xl font-bold">تعديل الشكوى</DialogTitle>
        <DialogDescription className={cn('text-[13px]', muted)}>عند تغيير رقم الطلب أو رمز المنتج تُحدَّث بيانات العميلة والمنتج من سلة.</DialogDescription>
        <form onSubmit={submit} className="grid gap-3">
          <label className={label}>
            رقم الطلب
            <input className={inputCls} inputMode="numeric" value={form.orderNumber} onChange={(e) => set('orderNumber', e.target.value)} />
          </label>
          <div className="grid grid-cols-[1fr_110px] gap-3">
            <label className={label}>
              المنتج (رمز SKU)
              <input className={inputCls} dir="ltr" value={form.sku} onChange={(e) => set('sku', e.target.value)} />
            </label>
            <label className={label}>
              المقاس
              <input className={inputCls} dir="ltr" value={form.size} onChange={(e) => set('size', e.target.value)} />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className={label}>
              الفئة
              <select className={inputCls} value={form.category} onChange={(e) => set('category', e.target.value)}>
                {!COMPLAINT_CATEGORIES.some((c) => c.id === complaint.category) && <option value={complaint.category}>{category.name}</option>}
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
          <label className={label}>
            طلب العميلة
            <select className={inputCls} value={form.request} onChange={(e) => set('request', e.target.value)}>
              <option value="">—</option>
              {complaint.request && !(COMPLAINT_REQUESTS as readonly string[]).includes(complaint.request) && <option value={complaint.request}>{complaint.request}</option>}
              {COMPLAINT_REQUESTS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label className={label}>
            وصف الشكوى
            <textarea className={cn(inputCls, 'min-h-[110px] resize-y')} required value={form.description} onChange={(e) => set('description', e.target.value)} />
          </label>
          <label className={label}>
            الوسوم <span className={cn('text-xs font-normal', muted)}>(افصل بينها بفاصلة)</span>
            <input className={inputCls} value={form.tags} onChange={(e) => set('tags', e.target.value)} />
          </label>
          <div className={label}>
            المرفقات
            {attachments.map((a, i) => (
              <span key={a.url} className="flex items-center gap-2 rounded-xl bg-[#F0E6D6] px-3 py-1.5 text-[13px] font-normal">
                <a href={a.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate underline" dir="auto">{a.name ?? a.url}</a>
                <button type="button" aria-label={`إزالة المرفق ${i + 1}`} className="grid size-7 place-items-center" onClick={() => setAttachments(attachments.filter((_, n) => n !== i))}>
                  <X className="size-4" />
                </button>
              </span>
            ))}
            <FilePicker files={files} onChange={setFiles} />
          </div>
          {error && <p role="alert" className="rounded-xl bg-[#FBE3E1] px-3 py-2 text-sm text-[#B3261E]">{error}</p>}
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" className={cn(btnGhost, 'justify-center')} onClick={onClose}>إلغاء</button>
            <button type="submit" className={cn(btnPrimary, 'justify-center')} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              حفظ التعديل
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
