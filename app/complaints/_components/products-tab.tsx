'use client';

import { useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LEVEL_TEXT, ageInDays, categoryOf, levelOf, sizeHot, topOf, type ProductStat } from '@/app/lib/complaints/rules';
import { AlertsStrip, complaintAlerts } from './overview';
import { CategoryPill, EmptyBox, LevelTag, LevelTrack, muted, Num, proCard, Thumb, card } from './ui';

type Filter = 'all' | 'over' | 'near';

export function ProductsTab({ products, threshold, fixes, now, onOpen }: {
  products: ProductStat[];
  threshold: number;
  /** productKey → ISO date it was marked fixed. */
  fixes: Record<string, string>;
  now: Date;
  onOpen: (key: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const over = products.filter((p) => p.n >= threshold);
  const near = products.filter((p) => p.n >= threshold - 2 && p.n < threshold);
  const rows = filter === 'over' ? over : filter === 'near' ? near : products;
  const mx = Math.max(threshold, ...products.map((p) => p.n));
  const grid = 'grid grid-cols-[52px_minmax(170px,1.1fr)_minmax(150px,1fr)_64px_210px_120px_22px] items-center gap-3.5 px-[18px] py-3';

  return (
    <>
      <AlertsStrip items={complaintAlerts({ newItems: [], over, hotSize: null, onOpenProduct: onOpen })} />
      <div className={cn(proCard, 'mb-4')}>
        <div className="text-[19px] font-extrabold max-md:text-[17px]">شكاوى المنتجات</div>
        <div className={cn('mt-0.5 text-[13.5px]', muted)}>
          آخر 30 يومًا · يُرسَل تنبيه واتساب للبارعي عند بلوغ <b className="text-[#2B2118]"><Num>{threshold}</Num></b> شكاوى لنفس المنتج
        </div>
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        {([
          ['all', 'الكل', products.length],
          ['over', 'تجاوزت الحد', over.length],
          ['near', 'قاربت الحد', near.length],
        ] as [Filter, string, number][]).map(([k, label, n]) => (
          <button
            key={k}
            type="button"
            onClick={() => setFilter(k)}
            className={cn(
              'inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold',
              filter === k ? 'border-[#2B2118] bg-[#2B2118] text-white' : 'border-[#E7DCCB] bg-white'
            )}
          >
            {label} <b className="text-xs font-bold opacity-70"><Num>{n}</Num></b>
          </button>
        ))}
      </div>
      <div className={cn(card, 'overflow-hidden p-0')}>
        <div className={cn(grid, 'border-b border-[#E7DCCB] bg-[#FBF7F0] text-[13px] font-bold max-[1080px]:hidden', muted)}>
          <span />
          <span>المنتج</span>
          <span>عدد الشكاوى</span>
          <span />
          <span>أكثر فئة</span>
          <span>الحالة</span>
          <span />
        </div>
        {rows.map((p) => {
          const l = levelOf(p.n, threshold);
          const tc = topOf(p.items.map((c) => c.category)) ?? 'other';
          const size = topOf(p.items.map((c) => c.size));
          const hot = sizeHot(p.items);
          const fixedAt = fixes[p.key];
          return (
            <button
              key={p.key}
              type="button"
              onClick={() => onOpen(p.key)}
              className={cn(
                grid,
                'w-full border-b border-[#E7DCCB] text-start last:border-0 hover:bg-[#FDFAF5]',
                'max-[1080px]:grid-cols-[52px_1fr_auto] max-[1080px]:gap-x-3 max-[1080px]:gap-y-1.5 max-[1080px]:p-3.5',
                'max-[1080px]:[grid-template-areas:"th_nm_ct""th_br_br""th_cx_tg"]'
              )}
            >
              <span className="max-[1080px]:self-start max-[1080px]:[grid-area:th]"><Thumb url={p.imageUrl} /></span>
              <span className="min-w-0 max-[1080px]:[grid-area:nm]">
                <b className="line-clamp-2 font-bold">{p.name}</b>
                {p.sku && <small className={cn('block text-[12.5px]', muted)}><Num>{p.sku}</Num></small>}
                {fixedAt && <small className="block text-[12.5px] font-bold text-[#2F7D4F]">أُصلح منذ <Num>{ageInDays(fixedAt, now)}</Num> يومًا</small>}
              </span>
              <span className="max-[1080px]:[grid-area:br]">
                <LevelTrack level={l} pct={(p.n / mx) * 100} markAt={((threshold - 1) / mx) * 100} />
              </span>
              <span className="max-[1080px]:[grid-area:ct]">
                <span className={cn('inline-grid h-[30px] min-w-[30px] place-items-center rounded-full px-[9px] text-sm font-extrabold text-white', p.n >= threshold ? 'bg-[#B3261E]' : 'bg-[#8A6D47]')}>
                  <Num>{p.n}</Num>
                </span>
              </span>
              <span className="max-[1080px]:[grid-area:cx]" title={categoryOf(tc).name}>
                <CategoryPill category={tc} />
                {hot ? (
                  <small className="mt-0.5 block text-[13px] font-bold text-[#9A5B00]">⚠ مقاس <Num>{hot.size}</Num>: <Num>{hot.n}</Num> من <Num>{hot.total}</Num></small>
                ) : (
                  size && <small className={cn('mt-0.5 block text-[13px]', muted)}>أكثر مقاس: <Num>{size}</Num></small>
                )}
              </span>
              <span className="max-[1080px]:justify-self-end max-[1080px]:[grid-area:tg]"><LevelTag level={l}>{LEVEL_TEXT[l]}</LevelTag></span>
              <ChevronLeft className={cn('size-5 max-[1080px]:hidden', muted)} />
            </button>
          );
        })}
        {!rows.length && <EmptyBox title="لا منتجات" hint="لا يوجد ما يطابق هذه التصفية" />}
      </div>
    </>
  );
}
