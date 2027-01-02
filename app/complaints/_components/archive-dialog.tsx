'use client';

import { useEffect, useState } from 'react';
import { ArchiveRestore } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { categoryOf, type ComplaintRecord } from '@/app/lib/complaints/rules';
import { displayPhone, fmtGregorian } from '../shared';
import { btnGhost, card, muted } from './ui';

/** Mounted while open; loads the archive each time. */
export function ArchiveDialog({ onClose, onRestore }: { onClose: () => void; onRestore: (c: ComplaintRecord) => Promise<boolean> }) {
  const [items, setItems] = useState<ComplaintRecord[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    fetch('/api/complaints?archived=1', { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        if (alive) setItems(d.complaints);
      })
      .catch((e) => alive && setError(e instanceof Error && e.message ? e.message : 'تعذر تحميل الأرشيف'));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-h-[92vh] max-w-[520px] overflow-auto rounded-[20px] bg-[#F4EDE3] p-6">
        <DialogTitle className="text-xl font-bold">أرشيف الشكاوى</DialogTitle>
        <DialogDescription className={cn('text-[13px]', muted)}>الشكاوى المؤرشفة لا تظهر في القوائم ولا في العدّ.</DialogDescription>
        {error && <p role="alert" className="text-sm text-[#B3261E]">{error}</p>}
        {!error && !items && <p className={cn('text-sm', muted)}>جارٍ التحميل…</p>}
        {items && !items.length && <p className={cn('py-6 text-center text-sm', muted)}>الأرشيف فارغ.</p>}
        {items?.map((c) => (
          <div key={c.id} className={cn(card, 'flex items-center gap-3 p-3.5')}>
            <div className="min-w-0 flex-1 text-sm">
              <b className="block">{c.customerName || displayPhone(c.customerPhone) || `طلب ${c.orderNumber ?? ''}`} · {categoryOf(c.category).name}</b>
              <span className="line-clamp-2">{c.description}</span>
              <small className={muted}>أرشفها {c.archivedBy ?? '—'}{c.archivedAt && <> · {fmtGregorian(c.archivedAt)}</>}</small>
            </div>
            <button
              type="button"
              className={cn(btnGhost, 'px-3 text-sm')}
              onClick={async () => {
                if (await onRestore(c)) setItems((list) => list?.filter((x) => x.id !== c.id) ?? null);
              }}
            >
              <ArchiveRestore className="size-4" />
              استعادة
            </button>
          </div>
        ))}
      </DialogContent>
    </Dialog>
  );
}
