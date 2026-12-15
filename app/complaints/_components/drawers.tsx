'use client';

import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import {
  ALERT_WINDOW_DAYS,
  LEVEL_TEXT,
  categoryOf,
  countText,
  inWindow,
  levelOf,
  type ComplaintRecord,
  type ProductStat,
} from '@/app/lib/complaints/rules';
import { displayPhone, fmtGregorian, type CustomerGroup } from '../shared';
import { Attachments, btnGhost, btnOk, card, Dot, inputCls, LevelTag, LevelTrack, muted, Num, SeverityBadge, StatusBadge, Thumb } from './ui';

function Shell({ open, onClose, title, description, children, footer }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="left" dir="rtl" className="w-full gap-0 bg-[#F4EDE3] p-0 sm:max-w-[480px]">
        <header className="flex items-center justify-between gap-2.5 border-b border-[#E7DCCB] bg-white px-5 py-[18px] pe-12">
          <div className="min-w-0">
            <SheetTitle className="text-[19px] font-bold">{title}</SheetTitle>
            {description && <SheetDescription className={cn('text-[13px]', muted)}>{description}</SheetDescription>}
          </div>
        </header>
        <div className="grid flex-1 auto-rows-max content-start gap-3.5 overflow-auto px-5 py-[18px]">{children}</div>
        <footer className="flex gap-2.5 border-t border-[#E7DCCB] bg-white px-5 py-3.5 [&>*]:flex-1 [&>*]:justify-center">{footer}</footer>
      </SheetContent>
    </Sheet>
  );
}

export const creatorLabel = (c: ComplaintRecord) => (c.createdBy === 'maleha' ? 'مليحة' : c.createdBy);

type IssueProps = {
  c: ComplaintRecord;
  open: boolean;
  onToggle: () => void;
  onReview: (ids: string[], note: string | null) => void;
  onOpenProduct?: (c: ComplaintRecord) => void;
  onDelete?: (c: ComplaintRecord) => void;
};

function Issue({ c, open, onToggle, onReview, onOpenProduct, onDelete }: IssueProps) {
  const [note, setNote] = useState('');
  const cat = categoryOf(c.category);
  return (
    <div className={cn(card, 'overflow-hidden')}>
      <button type="button" className="flex min-h-16 w-full flex-wrap items-center gap-2.5 px-3.5 py-[13px] text-start hover:bg-[#FDFAF5]" onClick={onToggle} aria-expanded={open}>
        <Dot color={cat.color} />
        <span className="min-w-[140px] flex-1">
          <b className="block font-bold">{cat.name}</b>
          <small className={cn('text-[12.5px]', muted)}>
            {c.sku && <><Num>{c.sku}</Num> · </>}
            {fmtGregorian(c.complaintDate)}
          </small>
        </span>
        <SeverityBadge severity={c.severity} />
        <StatusBadge isNew={c.status === 'new'} />
        <ChevronDown className={cn('ms-auto size-5 transition-transform', muted, open && 'rotate-180')} />
      </button>
      {open && (
        <div className="border-t border-[#E7DCCB] px-3.5 pb-3.5">
          <div className="my-3.5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <span className={muted}>المنتج</span>
            <b className="font-bold">
              {c.sku || c.productName ? (
                <>
                  {onOpenProduct ? (
                    <button type="button" className="text-start text-[#6F5636] underline underline-offset-[3px]" onClick={() => onOpenProduct(c)}>
                      {c.productName || c.sku}
                    </button>
                  ) : (
                    c.productName || c.sku
                  )}
                  {c.size && <> · مقاس <Num>{c.size}</Num></>}
                </>
              ) : (
                '— (غير مرتبطة بمنتج)'
              )}
            </b>
            {c.orderNumber && (
              <>
                <span className={muted}>رقم الطلب</span>
                <b className="font-bold"><Num>{c.orderNumber}</Num></b>
              </>
            )}
            {c.shipmentRef && (
              <>
                <span className={muted}>الشحنة</span>
                <b className="font-bold"><Num>{c.shipmentRef}</Num></b>
              </>
            )}
            {c.request && (
              <>
                <span className={muted}>طلب العميلة</span>
                <b className="font-bold">{c.request}</b>
              </>
            )}
            <span className={muted}>سجّلتها</span>
            <b className="font-bold">
              {creatorLabel(c)}
              {c.reportedBy && <> · بلاغ الموظفة {c.reportedBy}</>}
            </b>
          </div>
          <div className="whitespace-pre-wrap rounded-xl bg-[#F0E6D6] px-3.5 py-3 leading-[1.8]">{c.description}</div>
          <Attachments items={c.attachments} />
          {c.status === 'new' ? (
            <div className="mt-3 grid gap-2">
              <textarea className={cn(inputCls, 'min-h-[70px] resize-y')} placeholder="ملاحظة داخلية (اختياري)" value={note} onChange={(e) => setNote(e.target.value)} />
              <button type="button" className={cn(btnOk, 'justify-center')} onClick={() => onReview([c.id], note.trim() || null)}>
                <Check className="size-[18px]" />
                تمت المراجعة
              </button>
            </div>
          ) : (
            <p className={cn('mt-2.5 text-[13px]', muted)}>
              راجعها {c.reviewedBy || '—'}
              {c.reviewedAt && <> · {fmtGregorian(c.reviewedAt)}</>}
              {c.reviewNote && <> — «{c.reviewNote}»</>}
            </p>
          )}
          {onDelete && (
            <button type="button" className="mt-2 inline-flex min-h-8 items-center gap-1 text-[13px] font-bold text-[#B3261E]" onClick={() => onDelete(c)}>
              <Trash2 className="size-4" />
              حذف الشكوى
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function CustomerSheet({
  group,
  onClose,
  onReview,
  onOpenProduct,
  onDelete,
}: {
  group: CustomerGroup | null;
  onClose: () => void;
  onReview: (ids: string[], note: string | null) => void;
  onOpenProduct: (c: ComplaintRecord) => void;
  onDelete?: (c: ComplaintRecord) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [lastKey, setLastKey] = useState<string | null>(null);
  const items = group?.items ?? [];
  const newItems = items.filter((c) => c.status === 'new');
  // Open the first new complaint whenever another customer is shown.
  if (group && group.key !== lastKey) {
    setLastKey(group.key);
    setOpenId((newItems[0] ?? items[0])?.id ?? null);
  }

  return (
    <Shell
      open={!!group}
      onClose={onClose}
      title={group?.name ?? ''}
      description={
        group && (
          <>
            {group.phone && <Num>{displayPhone(group.phone)}</Num>}
            {group.phone && group.city && ' · '}
            {group.city}
          </>
        )
      }
      footer={
        <>
          {newItems.length > 0 && (
            <button type="button" className={btnOk} onClick={() => { onReview(newItems.map((c) => c.id), null); onClose(); }}>
              <Check className="size-[18px]" />
              تمت مراجعة الكل (<Num>{newItems.length}</Num>)
            </button>
          )}
          <button type="button" className={btnGhost} onClick={onClose}>إغلاق</button>
        </>
      }
    >
      <div className="grid grid-cols-3 gap-2.5">
        {[
          [items.length, 'مشاكل'],
          [newItems.length, 'بانتظار المراجعة'],
          [new Set(items.map((c) => c.orderNumber).filter(Boolean)).size, 'طلبات'],
        ].map(([n, label]) => (
          <div key={label as string} className={cn(card, 'rounded-xl p-2.5 text-center')}>
            <b className="block text-[22px] font-extrabold"><Num>{n}</Num></b>
            <small className={cn('text-xs', muted)}>{label}</small>
          </div>
        ))}
      </div>
      {items.length > 1 && <p className={cn('text-[13px]', muted)}>لدى العميلة {countText(items.length)} — اضغط على المشكلة لعرض تفاصيلها.</p>}
      {items.map((c) => (
        <Issue
          key={c.id}
          c={c}
          open={openId === c.id}
          onToggle={() => setOpenId(openId === c.id ? null : c.id)}
          onReview={onReview}
          onOpenProduct={c.sku || c.sallaProductId ? onOpenProduct : undefined}
          onDelete={onDelete}
        />
      ))}
    </Shell>
  );
}

function Bars({ rows, color }: { rows: { key: string; label: ReactNode; color?: string; v: number }[]; color?: string }) {
  const mx = Math.max(1, ...rows.map((r) => r.v));
  return (
    <div className={cn(card, 'grid gap-2.5 p-[18px]')}>
      {rows.map((r) => (
        <div key={r.key} className="grid grid-cols-[150px_1fr_30px] items-center gap-3 text-sm max-md:grid-cols-[110px_1fr_24px]">
          <span className="flex min-w-0 items-center gap-2 whitespace-nowrap font-semibold">
            {r.color && <Dot color={r.color} />}
            {r.label}
          </span>
          <span className="h-2 overflow-hidden rounded-lg bg-[#F3ECE0]">
            <i className="block h-full rounded-lg" style={{ width: `${(r.v / mx) * 100}%`, background: r.color ?? color }} />
          </span>
          <span className="text-end font-extrabold"><Num>{r.v}</Num></span>
        </div>
      ))}
      {!rows.length && <span className={cn('text-[13px]', muted)}>لا بيانات</span>}
    </div>
  );
}

export function ProductSheet({
  product,
  all,
  threshold,
  now,
  onClose,
  onOpenComplaint,
}: {
  product: ProductStat | null;
  /** Every loaded complaint for this product, not just the last 30 days. */
  all: ComplaintRecord[];
  threshold: number;
  now: Date;
  onClose: () => void;
  onOpenComplaint: (c: ComplaintRecord) => void;
}) {
  const win = all.filter((c) => inWindow(c, now, 0, ALERT_WINDOW_DAYS));
  const n = win.length;
  const l = levelOf(n, threshold);
  const count = (f: (c: ComplaintRecord) => string | null) => {
    const m = new Map<string, number>();
    for (const c of win) {
      const k = f(c);
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const cats = count((c) => c.category);
  const sizes = count((c) => c.size);

  return (
    <Shell
      open={!!product}
      onClose={onClose}
      title={
        <span className="flex items-center gap-3">
          <Thumb url={product?.imageUrl ?? null} />
          <span className="min-w-0">
            <span className="line-clamp-2">{product?.name}</span>
            {product?.sku && <small className={cn('block text-[13px] font-medium', muted)}><Num>{product.sku}</Num></small>}
          </span>
        </span>
      }
      footer={<button type="button" className={btnGhost} onClick={onClose}>إغلاق</button>}
    >
      <div className={cn(card, 'p-[18px]')}>
        <div className="mb-[9px] flex items-center justify-between gap-2">
          <span className="font-bold">{countText(n)} خلال 30 يومًا</span>
          <LevelTag level={l}>{LEVEL_TEXT[l]}</LevelTag>
        </div>
        <LevelTrack level={l} pct={(n / threshold) * 100} markAt={80} />
        <span className={cn('mt-[7px] block text-[12.5px]', muted)}>
          {n >= threshold ? 'وصل حد تنبيه واتساب للبارعي' : <><Num>{threshold - n}</Num> للوصول إلى حد التنبيه</>}
        </span>
      </div>
      <div className="-mb-1 mt-1 text-sm font-extrabold">حسب الفئة</div>
      <Bars rows={cats.map(([k, v]) => ({ key: k, label: categoryOf(k).name, color: categoryOf(k).color, v }))} />
      {sizes.length > 0 && (
        <>
          <div className="-mb-1 mt-1 text-sm font-extrabold">
            حسب المقاس <span className={cn('text-[13px] font-normal', muted)}>— يكشف إن كانت المشكلة في قياس مقاس بعينه</span>
          </div>
          <Bars rows={sizes.map(([k, v]) => ({ key: k, label: <Num>{k}</Num>, v }))} color="#8A6D47" />
        </>
      )}
      <div className="-mb-1 mt-1 text-sm font-extrabold">كل الشكاوى (<Num>{all.length}</Num>)</div>
      {[...all]
        .sort((a, b) => b.complaintDate.localeCompare(a.complaintDate))
        .map((c) => (
          <button
            key={c.id}
            type="button"
            className={cn(card, 'grid min-h-14 w-full grid-cols-[1fr_auto_auto] items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-start hover:bg-[#FDFAF5]')}
            onClick={() => onOpenComplaint(c)}
          >
            <span>
              <b className="block font-bold">{c.customerName || displayPhone(c.customerPhone) || `طلب ${c.orderNumber ?? ''}`}</b>
              <small className={cn('text-[12.5px]', muted)}>
                {categoryOf(c.category).name} · {fmtGregorian(c.complaintDate)}
              </small>
            </span>
            <SeverityBadge severity={c.severity} />
            <StatusBadge isNew={c.status === 'new'} short />
          </button>
        ))}
    </Shell>
  );
}
