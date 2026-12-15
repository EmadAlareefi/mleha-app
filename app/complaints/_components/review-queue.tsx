'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import type { ComplaintRecord } from '@/app/lib/complaints/rules';
import { displayPhone } from '../shared';
import { creatorLabel } from './drawers';
import { Attachments, btnGhost, btnOk, btnPrimary, CategoryPill, inputCls, muted, Num, SeverityBadge, Tags, Thumb } from './ui';

/**
 * One-at-a-time review of the new complaints (urgent first). The queue is
 * fixed when it opens, so reviewing does not reshuffle it.
 */
export function ReviewQueue({
  queue,
  onClose,
  onReview,
}: {
  queue: ComplaintRecord[] | null;
  onClose: () => void;
  onReview: (id: string, note: string | null) => Promise<boolean>;
}) {
  const [index, setIndex] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastQueue, setLastQueue] = useState<ComplaintRecord[] | null>(null);
  if (queue !== lastQueue) {
    setLastQueue(queue);
    setIndex(0);
    setNote('');
  }
  const total = queue?.length ?? 0;
  const c = queue && index < total ? queue[index] : null;
  const next = () => {
    setIndex((i) => i + 1);
    setNote('');
  };

  return (
    <Dialog open={!!queue} onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" showCloseButton={false} className="grid max-h-[92vh] max-w-[480px] gap-3.5 overflow-auto rounded-[20px] p-6">
        {!c ? (
          <div className="p-2.5 text-center">
            <div className="text-[34px]">🎉</div>
            <DialogTitle className="text-xl font-bold">انتهت المراجعة</DialogTitle>
            <p className={cn('mb-4 mt-1.5 text-[13px]', muted)}>لا شكاوى أخرى بانتظارك.</p>
            <button type="button" className={cn(btnPrimary, 'w-full justify-center')} onClick={onClose}>تم</button>
          </div>
        ) : (
          <>
            <div className={cn('text-[13px]', muted)}>
              <Num>{index + 1}</Num> من <Num>{total}</Num> (العاجلة أولًا)
            </div>
            <div className="h-1.5 overflow-hidden rounded-md bg-[#F0E6D6]">
              <i className="block h-full bg-[#8A6D47] transition-[width]" style={{ width: `${(index / total) * 100}%` }} />
            </div>
            <div className="flex flex-wrap gap-2">
              <CategoryPill category={c.category} />
              <SeverityBadge severity={c.severity} />
            </div>
            <div>
              <DialogTitle className="text-xl font-bold">{c.customerName || displayPhone(c.customerPhone) || 'عميلة'}</DialogTitle>
              <p className={cn('text-[13px]', muted)}>
                {c.customerPhone && <Num>{displayPhone(c.customerPhone)}</Num>}
                {c.customerCity && <> · {c.customerCity}</>}
                {c.orderNumber && <> · طلب <Num>{c.orderNumber}</Num></>}
              </p>
            </div>
            {(c.productName || c.sku) && (
              <div className="flex items-center gap-2.5">
                <Thumb url={c.productImageUrl} />
                <div>
                  <b>{c.productName || c.sku}</b>
                  <div className={cn('text-[13px]', muted)}>
                    {c.sku && <Num>{c.sku}</Num>}
                    {c.size && <> · مقاس <Num>{c.size}</Num></>}
                  </div>
                </div>
              </div>
            )}
            <div className="whitespace-pre-wrap rounded-xl bg-[#F0E6D6] px-3.5 py-3 leading-[1.8]">{c.description}</div>
            <Tags tags={c.tags} />
            <Attachments items={c.attachments} />
            <div className={cn('text-[13px]', muted)}>
              {c.request && <>طلب العميلة: <b className="text-[#2B2118]">{c.request}</b> · </>}
              سجّلتها {creatorLabel(c)}
              {c.reportedBy && <> عن {c.reportedBy}</>}
            </div>
            <textarea className={cn(inputCls, 'min-h-[70px] resize-y')} placeholder="ملاحظة داخلية (اختياري)" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" className={cn(btnGhost, 'min-h-[50px] justify-center')} onClick={next} disabled={busy}>تخطي</button>
              <button
                type="button"
                className={cn(btnOk, 'min-h-[50px] justify-center')}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const ok = await onReview(c.id, note.trim() || null);
                  setBusy(false);
                  if (ok) next();
                }}
              >
                <Check className="size-[18px]" />
                تمت المراجعة
              </button>
            </div>
            <div className="text-center">
              <button type="button" className={cn('min-h-8 text-sm font-bold', muted)} onClick={onClose}>إنهاء</button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
