'use client';

import type { ReactNode } from 'react';
import { FileText, Package, Paperclip, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { RESOLUTIONS, categoryOf, isResolution, type ComplaintAttachment, type Level } from '@/app/lib/complaints/rules';
import { severityLabel } from '../shared';

/** Numbers stay left-to-right inside Arabic text. */
export function Num({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('inline-block tabular-nums [direction:ltr] [unicode-bidi:isolate]', className)}>{children}</span>;
}

export const card = 'rounded-[14px] bg-white shadow-[0_1px_2px_rgba(60,40,10,.06),0_4px_14px_rgba(60,40,10,.05)]';
export const proCard = 'rounded-3xl border border-white/90 bg-white p-6 shadow-[0_1px_1px_rgba(80,55,20,.04),0_10px_34px_rgba(80,55,20,.08)] max-md:p-[18px]';
export const btn = 'inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-[10px] px-[18px] font-bold transition disabled:opacity-55';
export const btnPrimary = cn(btn, 'bg-[#8A6D47] text-white hover:bg-[#6F5636]');
export const btnOk = cn(btn, 'bg-[#2F7D4F] text-white hover:bg-[#276942]');
export const btnGhost = cn(btn, 'border border-[#E7DCCB] bg-white hover:border-[#8A6D47]');
export const inputCls = 'min-h-[46px] w-full rounded-[10px] border border-[#E7DCCB] bg-white px-3 py-2 focus:outline-2 focus:outline-offset-1 focus:outline-[#8A6D47]';
export const muted = 'text-[#7A6B5C]';

const badgeBase = 'inline-flex w-max items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-bold';

export function SeverityBadge({ severity }: { severity: string }) {
  const tone =
    severity === 'urgent' ? 'bg-[#FBE3E1] text-[#B3261E]' : severity === 'low' ? 'bg-[#EFE9DF] text-[#7A6B5C]' : 'bg-[#F0E6D6] text-[#6F5636]';
  return <span className={cn(badgeBase, tone)}>{severityLabel(severity)}</span>;
}

export const TONE = {
  new: 'bg-[#FCEBCB] text-[#9A5B00]',
  proc: 'bg-[#E4EDF8] text-[#2B5A8A]',
  waiting: 'bg-[#EDE8F8] text-[#5B4A8C]',
  solved: 'bg-[#E3F3E9] text-[#2F7D4F]',
  low: 'bg-[#EFE9DF] text-[#7A6B5C]',
  observed: 'bg-[#E3F0EF] text-[#256663]',
  confirmed: 'bg-[#F0E6D6] text-[#6F5636]',
} as const;

export function Badge({ tone, children }: { tone: keyof typeof TONE; children: ReactNode }) {
  return <span className={cn(badgeBase, TONE[tone])}>{children}</span>;
}

/** One complaint: جديدة, then قيد المعالجة / بانتظار العميلة / تم الحل. */
export function StatusBadge({ c }: { c: { status: string; resolution: string | null } }) {
  if (c.status === 'new') return <Badge tone="new">جديدة</Badge>;
  const r = isResolution(c.resolution) ? c.resolution : 'proc';
  return <Badge tone={r}>{RESOLUTIONS[r]}</Badge>;
}

/** A customer's complaints: new count, else open (reviewed, unsolved) count, else solved. */
export function GroupStatusBadge({ newCount, openCount }: { newCount: number; openCount: number }) {
  if (newCount) return <Badge tone="new">جديدة · <Num>{newCount}</Num></Badge>;
  if (openCount) return <Badge tone="proc">قيد المعالجة · <Num>{openCount}</Num></Badge>;
  return <Badge tone="solved">تم الحل</Badge>;
}

export function Tag({ children, count }: { children: ReactNode; count?: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F0E6D6] px-[11px] py-[3px] text-[12.5px] font-bold text-[#6F5636]">
      # {children}
      {count !== undefined && <b className="font-bold opacity-65"><Num>{count}</Num></b>}
    </span>
  );
}

export function Tags({ tags }: { tags: string[] }) {
  if (!tags.length) return null;
  return (
    <div className="mt-2.5 flex flex-wrap gap-1.5">
      {tags.map((t) => <Tag key={t}>{t}</Tag>)}
    </div>
  );
}

/** Selectable pill (filters, resolution pickers). */
export function Chip({ on, onClick, children, dark }: { on: boolean; onClick: () => void; children: ReactNode; dark?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        'inline-flex min-h-9 flex-none items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold',
        on ? (dark ? 'border-[#2B2118] bg-[#2B2118] text-white' : 'border-[#8A6D47] bg-[#8A6D47] text-white') : 'border-[#E7DCCB] bg-white'
      )}
    >
      {children}
    </button>
  );
}

export function Dot({ color, className }: { color: string; className?: string }) {
  return <i className={cn('inline-block size-2.5 flex-none rounded-full', className)} style={{ background: color }} />;
}

export function CategoryPill({ category }: { category: string }) {
  const c = categoryOf(category);
  return (
    <span className="inline-flex w-max max-w-full items-center gap-1.5 rounded-full bg-[#F0E6D6] px-2.5 py-1 text-[13.5px] font-semibold">
      <Dot color={c.color} />
      {c.name}
    </span>
  );
}

const LEVEL_TAG: Record<Level, string> = {
  ok: 'bg-[#EEF6F0] text-[#2F7D4F]',
  near: 'bg-[#FCEBCB] text-[#9A5B00]',
  over: 'bg-[#FBE3E1] text-[#B3261E]',
};
export function LevelTag({ level, children }: { level: Level; children: ReactNode }) {
  return <span className={cn('whitespace-nowrap rounded-full px-2.5 py-[3px] text-[12.5px] font-bold', LEVEL_TAG[level])}>{children}</span>;
}

const LEVEL_FILL: Record<Level, string> = {
  ok: 'bg-gradient-to-l from-[#2F7D4F] to-[#5DB07D]',
  near: 'bg-gradient-to-l from-[#D98A00] to-[#F2B544]',
  over: 'bg-gradient-to-l from-[#B3261E] to-[#EF7D72]',
};
/** Progress track toward the alert limit; `markAt` is the limit position in %. */
export function LevelTrack({ level, pct, markAt }: { level: Level; pct: number; markAt?: number }) {
  return (
    <div className="relative h-3 overflow-hidden rounded-full bg-[#F3ECE0] shadow-[inset_0_1px_2px_rgba(80,55,20,.08)]">
      <i
        className={cn('absolute inset-y-0 start-0 rounded-full transition-[width] duration-700', LEVEL_FILL[level])}
        style={{ width: `${Math.max(4, Math.min(100, pct))}%` }}
      />
      {markAt !== undefined && markAt < 100 && <u className="absolute inset-y-0 w-0.5 bg-white/85" style={{ insetInlineStart: `${markAt}%` }} />}
    </div>
  );
}

export function Thumb({ url, className }: { url: string | null; className?: string }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" loading="lazy" className={cn('h-[52px] w-10 flex-none rounded-lg object-cover ring-1 ring-black/5', className)} />
  ) : (
    <span className={cn('grid h-[52px] w-10 flex-none place-items-center rounded-lg bg-[#F0E6D6] text-[#B7A58E]', className)}>
      <Package className="size-4" />
    </span>
  );
}

export function Attachments({ items }: { items: ComplaintAttachment[] }) {
  if (!items.length) return null;
  return (
    <div className="my-2.5 flex flex-wrap gap-2">
      {items.map((a, i) => {
        if (a.type === 'image') {
          return (
            <a key={i} href={a.url} target="_blank" rel="noreferrer" className="block size-[72px] overflow-hidden rounded-xl bg-[#F0E6D6]" title={a.name ?? 'صورة'}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={a.url} alt="مرفق" loading="lazy" className="size-full object-cover" />
            </a>
          );
        }
        if (a.type === 'audio') return <audio key={i} controls preload="none" src={a.url} className="h-11 w-full max-w-[280px]" />;
        if (a.type === 'video') return <video key={i} controls preload="metadata" src={a.url} className="max-h-56 w-full rounded-xl bg-black" />;
        return (
          <a key={i} href={a.url} target="_blank" rel="noreferrer" className="flex min-h-11 items-center gap-2 rounded-xl bg-[#F0E6D6] px-3.5 text-[12.5px] font-bold text-[#6F5636]">
            <FileText className="size-4" />
            <span className="max-w-[200px] truncate">{a.name ?? 'ملف'}</span>
          </a>
        );
      })}
    </div>
  );
}

/** Chosen files, uploaded when the form is saved. */
export function FilePicker({ files, onChange }: { files: File[]; onChange: (files: File[]) => void }) {
  return (
    <div className="grid gap-2">
      <label className={cn(btnGhost, 'w-max cursor-pointer text-sm focus-within:outline-2 focus-within:outline-[#8A6D47]')}>
        <Paperclip className="size-4" />
        اختر صورًا أو ملفات
        <input
          type="file"
          multiple
          accept="image/*,audio/*,video/*,application/pdf"
          className="sr-only"
          onChange={(e) => {
            onChange([...files, ...Array.from(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
      </label>
      {files.map((f, i) => (
        <span key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-xl bg-[#F0E6D6] px-3 py-1.5 text-[13px] font-normal">
          <span className="min-w-0 flex-1 truncate">{f.name}</span>
          <button type="button" aria-label={`إزالة ${f.name}`} className="grid size-7 place-items-center" onClick={() => onChange(files.filter((_, n) => n !== i))}>
            <X className="size-4" />
          </button>
        </span>
      ))}
    </div>
  );
}

export function EmptyBox({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className={cn('px-4 py-12 text-center', muted)}>
      <b className="mb-1 block text-[17px] text-[#2B2118]">{title}</b>
      {hint}
    </div>
  );
}

