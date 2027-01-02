'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Archive, Check, ChevronDown, Pencil, Ruler } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import {
  ALERT_WINDOW_DAYS,
  COMPLAINT_REQUESTS,
  LEVEL_TEXT,
  RESOLUTIONS,
  categoryOf,
  compareFix,
  countText,
  inWindow,
  levelOf,
  sizeHot,
  tagCounts,
  type ComplaintRecord,
  type Resolution,
  type ProductStat,
} from '@/app/lib/complaints/rules';
import { displayPhone, fmtGregorian, type CustomerGroup } from '../shared';
import { ComplaintHistory } from './edit-history';
import { Attachments, btnGhost, btnOk, card, Chip, Dot, inputCls, LevelTag, LevelTrack, muted, Num, SeverityBadge, StatusBadge, Tag, Tags, Thumb } from './ui';

export type ResolutionChange = { resolution: Resolution; given?: string | null };

export function Shell({ open, onClose, title, description, children, footer }: {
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
  onResolution: (c: ComplaintRecord, change: ResolutionChange) => void;
  onOpenProduct?: (c: ComplaintRecord) => void;
  /** Admins only. */
  onEdit?: (c: ComplaintRecord) => void;
  onArchive?: (c: ComplaintRecord) => void;
};

function Issue({ c, open, onToggle, onReview, onResolution, onOpenProduct, onEdit, onArchive }: IssueProps) {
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
        <StatusBadge c={c} />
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
          <Tags tags={c.tags} />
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
            <div className="mt-3.5 grid gap-2 border-t border-dashed border-[#E7DCCB] pt-3">
              <div className="text-[13px] font-extrabold">حالة الحل</div>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(RESOLUTIONS) as Resolution[]).map((r) => (
                  <Chip key={r} on={(c.resolution ?? 'proc') === r} onClick={() => onResolution(c, { resolution: r })}>
                    {RESOLUTIONS[r]}
                  </Chip>
                ))}
              </div>
              {c.resolution === 'solved' && (
                <>
                  <div className="text-[13px] font-extrabold">ما قُدِّم للعميلة</div>
                  <div className="flex flex-wrap gap-2">
                    {COMPLAINT_REQUESTS.map((g) => (
                      <Chip key={g} on={c.resolutionGiven === g} onClick={() => onResolution(c, { resolution: 'solved', given: g })}>
                        {g}
                      </Chip>
                    ))}
                  </div>
                </>
              )}
              <p className={cn('text-[13px]', muted)}>
                راجعها {c.reviewedBy || '—'}
                {c.reviewedAt && <> · {fmtGregorian(c.reviewedAt)}</>}
                {c.reviewNote && <> — «{c.reviewNote}»</>}
              </p>
            </div>
          )}
          <ComplaintHistory id={c.id} version={c} />
          {(onEdit || onArchive) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {onEdit && (
                <button type="button" className={cn(btnGhost, 'min-h-9 px-3 text-sm')} onClick={() => onEdit(c)}>
                  <Pencil className="size-4" />
                  تعديل
                </button>
              )}
              {onArchive && (
                <button type="button" className={cn(btnGhost, 'min-h-9 px-3 text-sm')} onClick={() => onArchive(c)}>
                  <Archive className="size-4" />
                  أرشفة
                </button>
              )}
            </div>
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
  onResolution,
  onOpenProduct,
  onEdit,
  onArchive,
}: {
  group: CustomerGroup | null;
  onClose: () => void;
  onReview: (ids: string[], note: string | null) => void;
  onResolution: (c: ComplaintRecord, change: ResolutionChange) => void;
  onOpenProduct: (c: ComplaintRecord) => void;
  onEdit?: (c: ComplaintRecord) => void;
  onArchive?: (c: ComplaintRecord) => void;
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
          onResolution={onResolution}
          onOpenProduct={c.sku || c.sallaProductId ? onOpenProduct : undefined}
          onEdit={onEdit}
          onArchive={onArchive}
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
  fixedAt,
  onFix,
  onClose,
  onOpenComplaint,
}: {
  product: ProductStat | null;
  /** ISO date the product was marked fixed, if any. */
  fixedAt: string | null;
  onFix: (fixed: boolean) => void;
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
  const hot = sizeHot(win);
  const tags = tagCounts(win);
  const fix = fixedAt ? compareFix(all, fixedAt, now) : null;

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
      {hot && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#F0D49A] bg-[#FCEBCB] px-3.5 py-2 text-sm">
          <span>
            <b className="me-1.5 text-[#9A5B00]">تركّز في مقاس واحد</b>
            <Num>{hot.n}</Num> من <Num>{hot.total}</Num> شكاوى في المقاس <Num>{hot.size}</Num> — راجع جدول المقاسات
          </span>
          <Link href="/salla/size-guides" className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-full bg-[#F0E6D6] px-3.5 text-[13.5px] font-bold text-[#6F5636] hover:bg-[#E8DAC2]">
            <Ruler className="size-4" />
            أدلة المقاسات
          </Link>
        </div>
      )}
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
      {tags.length > 0 && (
        <>
          <div className="-mb-1 mt-1 text-sm font-extrabold">الوسوم الأكثر</div>
          <div className="flex flex-wrap gap-2">
            {tags.map(([t, v]) => <Tag key={t} count={v}>{t}</Tag>)}
          </div>
        </>
      )}
      <div className={cn(card, 'p-[18px]')}>
        <div className="mb-[9px] flex items-center justify-between gap-2">
          <span className="font-bold">متابعة الإصلاح</span>
          {fix && <LevelTag level="ok">أُصلح منذ <Num>{fix.daysSince}</Num> يومًا</LevelTag>}
        </div>
        {!fix ? (
          <>
            <p className={cn('text-[13px]', muted)}>إن عُدِّل المنتج أو أُصلحت مشكلته، سجّل التاريخ لتقارن الشكاوى قبله وبعده.</p>
            <button type="button" className={cn(btnGhost, 'mt-2.5 min-h-9 px-3 text-sm')} onClick={() => onFix(true)}>سجّل أنه أُصلح اليوم</button>
          </>
        ) : (
          <>
            <div className="my-3 grid grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-[#F0E6D6] p-2.5 text-center">
                <b className="block text-[22px] font-extrabold"><Num>{fix.before}</Num></b>
                <small className={cn('text-xs', muted)}>قبل الإصلاح (30 يومًا)</small>
              </div>
              <div className="rounded-xl bg-[#F0E6D6] p-2.5 text-center">
                <b className="block text-[22px] font-extrabold"><Num>{fix.after}</Num></b>
                <small className={cn('text-xs', muted)}>بعد الإصلاح (<Num>{fix.daysSince}</Num> يومًا)</small>
              </div>
            </div>
            {fix.daysSince < 7 ? (
              <p className={cn('text-[13px]', muted)}>تلزم 7 أيام على الأقل بعد الإصلاح لمقارنة موثوقة (مضى <Num>{fix.daysSince}</Num>).</p>
            ) : fix.weeklyBefore === null ? (
              <p className={cn('text-[13px]', muted)}>لا شكاوى قبل الإصلاح للمقارنة.</p>
            ) : (
              <p className="text-sm">
                المعدل الأسبوعي: <b><Num>{fix.weeklyBefore.toFixed(1)}</Num></b> ← <b><Num>{fix.weeklyAfter!.toFixed(1)}</Num></b>{' '}
                <span className={cn('rounded-full px-2.5 py-[3px] text-[13px] font-extrabold', fix.change! > 0 ? 'bg-[#FBE3E1] text-[#B3261E]' : fix.change! < 0 ? 'bg-[#E3F3E9] text-[#2F7D4F]' : 'bg-[#F1EBE0]')}>
                  {fix.change! > 0 ? '↑' : fix.change! < 0 ? '↓' : '■'} <Num>{Math.abs(fix.change!)}%</Num>
                </span>
              </p>
            )}
            <button type="button" className={cn('mt-1 min-h-8 text-sm font-bold', muted)} onClick={() => onFix(false)}>إلغاء التسجيل</button>
          </>
        )}
      </div>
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
            <StatusBadge c={c} />
          </button>
        ))}
    </Shell>
  );
}
