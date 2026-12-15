'use client';

import { Check, ChevronLeft, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { COMPLAINT_CATEGORIES, categoryOf, topOf } from '@/app/lib/complaints/rules';
import { displayPhone, fmtGregorian, fmtHijri, type CustomerGroup } from '../shared';
import { CategoryPill, Chip, EmptyBox, GroupStatusBadge, inputCls, muted, Num, card } from './ui';

const chipsRow = '-mx-3 mb-3 flex gap-2 overflow-x-auto px-3 pb-1.5 pt-0.5 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:p-0';

export type StatusFilter = 'all' | 'new' | 'urgent' | 'proc' | 'solved';

const STATUS_CHIPS: [StatusFilter, string][] = [
  ['all', 'الكل'],
  ['new', 'جديدة'],
  ['urgent', 'عاجلة'],
  ['proc', 'قيد المعالجة'],
  ['solved', 'تم حلها'],
];

export const statusMatch = (g: CustomerGroup, s: StatusFilter) =>
  s === 'all' ||
  (s === 'new' && g.newCount > 0) ||
  (s === 'urgent' && g.hot) ||
  (s === 'proc' && g.openCount > 0) ||
  (s === 'solved' && g.newCount === 0 && g.openCount === 0);

const iconBtn = 'grid size-10 place-items-center rounded-[10px] border border-[#E7DCCB] bg-white text-[#7A6B5C] hover:border-[#8A6D47] hover:text-[#2B2118]';

type Props = {
  allGroups: CustomerGroup[];
  rows: CustomerGroup[];
  query: string;
  onQuery: (q: string) => void;
  category: string;
  onCategory: (c: string) => void;
  status: StatusFilter;
  onStatus: (s: StatusFilter) => void;
  /** Most used tags across all complaints. */
  tags: [string, number][];
  tag: string;
  onTag: (t: string) => void;
  selected: Set<string>;
  onSelect: (keys: string[], on: boolean) => void;
  onOpen: (key: string) => void;
  onReviewGroup: (g: CustomerGroup) => void;
};

export function CustomerList(props: Props) {
  const { allGroups, rows, selected } = props;
  const counts: Record<StatusFilter, number> = {
    all: allGroups.length,
    new: allGroups.filter((g) => g.newCount > 0).length,
    urgent: allGroups.filter((g) => g.hot).length,
    proc: allGroups.filter((g) => g.openCount > 0).length,
    solved: allGroups.filter((g) => g.newCount === 0 && g.openCount === 0).length,
  };
  const allOn = rows.length > 0 && rows.every((r) => selected.has(r.key));
  const grid = 'grid grid-cols-[34px_128px_minmax(170px,1fr)_84px_170px_128px_112px] items-center gap-2.5 px-4 py-3';

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[200px] flex-1 max-md:basis-full">
          <Search className={cn('absolute end-auto start-3 top-[13px] size-[18px]', muted)} />
          <input
            className={cn(inputCls, 'min-h-11 ps-10')}
            placeholder="ابحث بالاسم أو الجوال أو رقم الطلب أو رمز المنتج…"
            value={props.query}
            onChange={(e) => props.onQuery(e.target.value)}
            aria-label="بحث"
          />
        </div>
        <select
          className={cn(inputCls, 'w-auto min-w-[190px] max-md:flex-1')}
          value={props.category}
          onChange={(e) => props.onCategory(e.target.value)}
          aria-label="الفئة"
        >
          <option value="all">كل الفئات</option>
          {COMPLAINT_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>

      <div className={chipsRow}>
        {STATUS_CHIPS.map(([k, label]) => (
          <Chip key={k} dark on={props.status === k} onClick={() => props.onStatus(k)}>
            {label} <b className="text-xs font-bold opacity-70"><Num>{counts[k]}</Num></b>
          </Chip>
        ))}
      </div>
      {props.tags.length > 0 && (
        <div className={chipsRow}>
          <span className={cn('flex-none self-center text-[13px]', muted)}>وسوم مليحة:</span>
          {props.tags.slice(0, 8).map(([t, n]) => (
            <Chip key={t} dark on={props.tag === t} onClick={() => props.onTag(props.tag === t ? '' : t)}>
              # {t} <b className="text-xs font-bold opacity-70"><Num>{n}</Num></b>
            </Chip>
          ))}
        </div>
      )}

      <div className={cn(card, 'overflow-hidden p-0')}>
        <div className={cn(grid, 'border-b border-[#E7DCCB] bg-[#FBF7F0] text-[13px] font-bold max-[1080px]:hidden', muted)}>
          <input
            type="checkbox"
            className="size-5 accent-[#8A6D47]"
            aria-label="تحديد الكل"
            checked={allOn}
            onChange={(e) => props.onSelect(rows.map((r) => r.key), e.target.checked)}
          />
          <span>آخر مشكلة</span>
          <span>العميلة</span>
          <span>المشاكل</span>
          <span>الأكثر تكرارًا</span>
          <span>المراجعة</span>
          <span />
        </div>
        {rows.map((g) => {
          const top = topOf(g.items.map((c) => c.category)) ?? 'other';
          const sel = selected.has(g.key);
          return (
            <div
              key={g.key}
              role="button"
              tabIndex={0}
              onClick={() => props.onOpen(g.key)}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  props.onOpen(g.key);
                }
              }}
              className={cn(
                grid,
                'cursor-pointer border-b border-[#E7DCCB] last:border-0 hover:bg-[#FDFAF5]',
                sel && 'bg-[#FBF3E4] hover:bg-[#FBF3E4]',
                'max-[1080px]:grid-cols-[32px_1fr_auto] max-[1080px]:gap-x-2.5 max-[1080px]:gap-y-2 max-[1080px]:p-3.5',
                'max-[1080px]:[grid-template-areas:"ck_ttl_amt""ck_cx_stt""ck_act_act"]'
              )}
            >
              <div className="max-[1080px]:[grid-area:ck] max-[1080px]:self-start" onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  className="size-5 accent-[#8A6D47]"
                  checked={sel}
                  onChange={(e) => props.onSelect([g.key], e.target.checked)}
                  aria-label={`تحديد ${g.name}`}
                />
              </div>
              <div className="max-[1080px]:hidden">
                <span>{fmtGregorian(g.last)}</span>
                <small className={cn('block whitespace-nowrap text-xs', muted)}>{fmtHijri(g.last)}</small>
              </div>
              <div className="min-w-0 max-[1080px]:[grid-area:ttl]">
                <b className="flex flex-wrap items-center gap-2 font-bold">
                  {g.name}
                  {g.repeat && <span className="inline-block rounded-full bg-[#F0E6D6] px-[9px] py-px text-[11.5px] font-bold text-[#6F5636]">متكررة</span>}
                </b>
                <small className={cn('block text-[12.5px]', muted)}>
                  {g.phone && <Num>{displayPhone(g.phone)}</Num>}
                  {g.phone && g.city && ' · '}
                  {g.city}
                </small>
                <span className={cn('hidden text-[12.5px] max-[1080px]:block', muted)}>
                  {fmtGregorian(g.last)} · {fmtHijri(g.last)}
                </span>
              </div>
              <div className="max-[1080px]:[grid-area:amt]">
                <span className={cn('inline-grid h-[30px] min-w-[30px] place-items-center rounded-full px-[9px] text-sm font-extrabold text-white', g.hot ? 'bg-[#B3261E]' : 'bg-[#8A6D47]')}>
                  <Num>{g.items.length}</Num>
                </span>
              </div>
              <div className="max-[1080px]:[grid-area:cx]" title={categoryOf(top).name}>
                <CategoryPill category={top} />
              </div>
              <div className="max-[1080px]:justify-self-end max-[1080px]:[grid-area:stt]">
                <GroupStatusBadge newCount={g.newCount} openCount={g.openCount} />
              </div>
              <div className="flex justify-end gap-1.5 max-[1080px]:justify-start max-[1080px]:border-t max-[1080px]:border-[#5A411E]/10 max-[1080px]:pt-2.5 max-[1080px]:[grid-area:act]">
                {g.newCount > 0 && (
                  <button
                    type="button"
                    className={cn(iconBtn, 'border-transparent bg-[#E3F3E9] text-[#2F7D4F]')}
                    title="تمت مراجعة الكل"
                    aria-label="تمت مراجعة الكل"
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onReviewGroup(g);
                    }}
                  >
                    <Check className="size-[18px]" />
                  </button>
                )}
                <button type="button" className={iconBtn} title="فتح" aria-label="فتح">
                  <ChevronLeft className="size-[18px]" />
                </button>
              </div>
            </div>
          );
        })}
        {!rows.length && <EmptyBox title="لا نتائج مطابقة" hint="جرّب تغيير البحث أو التصفية" />}
      </div>
    </>
  );
}

export function BulkBar({ count, newCount, onReview, onClear }: { count: number; newCount: number; onReview: () => void; onClear: () => void }) {
  if (!count) return null;
  return (
    <div className="fixed bottom-4 left-1/2 z-30 flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-1.5 rounded-[20px] border border-white/10 bg-[#2B2118]/90 py-2 pe-3 ps-2 text-white shadow-[0_18px_50px_rgba(30,20,10,.38)] backdrop-blur-xl max-md:bottom-2.5 max-md:w-[calc(100%-24px)] max-md:flex-wrap max-md:justify-center">
      <span className="flex items-center gap-2 whitespace-nowrap pe-3.5 ps-3 font-bold max-md:w-full max-md:justify-center">
        <b className="grid h-7 min-w-7 place-items-center rounded-full bg-[#8A6D47] px-2 text-sm"><Num>{count}</Num></b>
        محددة
      </span>
      <i className="h-6 w-px bg-white/20 max-md:hidden" />
      {newCount ? (
        <button type="button" onClick={onReview} className="inline-flex min-h-[42px] items-center gap-2 rounded-[14px] bg-[#2F7D4F] px-3 text-sm font-bold max-md:flex-1 max-md:justify-center">
          <Check className="size-[18px]" />
          تمت المراجعة (<Num>{newCount}</Num>)
        </button>
      ) : (
        <span className="px-2 text-sm text-white/60">لا جديد في المحدد</span>
      )}
      <i className="h-6 w-px bg-white/20 max-md:hidden" />
      <button type="button" onClick={onClear} className="min-h-[42px] rounded-[14px] px-3 text-sm font-bold text-white/65 hover:text-white max-md:flex-1">
        إلغاء
      </button>
    </div>
  );
}
