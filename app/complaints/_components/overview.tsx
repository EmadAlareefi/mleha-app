'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import {
  categoryOf,
  countText,
  customerKeyOf,
  inWindow,
  isSolved,
  lastDays,
  levelOf,
  percentChange,
  riyadhDay,
  type ComplaintRecord,
  type ProductStat,
} from '@/app/lib/complaints/rules';
import { fmtDayLabel, fmtGregorian } from '../shared';
import { card, EmptyBox, LevelTag, LevelTrack, muted, Num, proCard, Thumb } from './ui';

export type AlertItem = {
  key: string;
  tone: 'warn' | 'bad';
  title: string;
  body: ReactNode;
  action: string;
  onClick?: () => void;
};

/** Warning strip above the KPIs (amber = needs you, red = over a limit). */
export function AlertsStrip({ items }: { items: AlertItem[] }) {
  if (!items.length) return null;
  const al = 'flex min-h-11 min-w-0 flex-[1_1_300px] items-center justify-between gap-2.5 rounded-xl border px-3.5 py-1.5 text-start text-sm transition hover:brightness-[.97] max-md:flex-none max-md:text-[13px]';
  const em = 'flex-none whitespace-nowrap text-[13px] font-extrabold not-italic after:content-["_‹"]';
  return (
    <div className="mb-3.5 flex flex-wrap gap-2.5 max-md:flex-col max-md:gap-2">
      {items.map((a) => (
        <button
          key={a.key}
          type="button"
          className={cn(al, a.tone === 'bad' ? 'border-[#F1BDB9] bg-[#FBE3E1]' : 'border-[#F0D49A] bg-[#FCEBCB]', !a.onClick && 'cursor-default hover:brightness-100')}
          onClick={a.onClick}
        >
          <span>
            <b className={cn('me-1.5', a.tone === 'bad' ? 'text-[#B3261E]' : 'text-[#9A5B00]')}>{a.title}</b> {a.body}
          </span>
          {a.onClick && <em className={cn(em, a.tone === 'bad' ? 'text-[#B3261E]' : 'text-[#9A5B00]')}>{a.action}</em>}
        </button>
      ))}
    </div>
  );
}

/** The complaints tab alerts: waiting review, a product over the limit, one size dominating. */
export function complaintAlerts(args: {
  newItems: ComplaintRecord[];
  over: ProductStat[];
  hotSize: { product: ProductStat; size: string; n: number; total: number } | null;
  onReview?: () => void;
  onOpenProduct: (key: string) => void;
}): AlertItem[] {
  const out: AlertItem[] = [];
  const urgent = args.newItems.filter((c) => c.severity === 'urgent').length;
  if (args.newItems.length && args.onReview) {
    out.push({
      key: 'review', tone: 'warn', title: 'بانتظار مراجعتك', action: 'مراجعة', onClick: args.onReview,
      body: <><Num>{args.newItems.length}</Num>{urgent > 0 && <> · منها <Num>{urgent}</Num> عاجلة</>}</>,
    });
  }
  if (args.over.length) {
    const o = args.over[0];
    out.push({
      key: 'over', tone: 'bad', title: 'تجاوز الحد', action: 'عرض', onClick: () => args.onOpenProduct(o.key),
      body: <>{o.name} · <Num>{o.n}</Num> مرات خلال 30 يومًا{args.over.length > 1 && <> +<Num>{args.over.length - 1}</Num></>}</>,
    });
  }
  if (args.hotSize) {
    const h = args.hotSize;
    out.push({
      key: 'size', tone: 'warn', title: 'تركّز في مقاس', action: 'عرض', onClick: () => args.onOpenProduct(h.product.key),
      body: <>{h.product.name} · المقاس <Num>{h.size}</Num> · <Num>{h.n}</Num> من <Num>{h.total}</Num> شكاوى</>,
    });
  }
  return out;
}

export function Kpis({ list, now }: { list: ComplaintRecord[]; now: Date }) {
  const cur = list.filter((c) => inWindow(c, now, 0, 30));
  const prev = list.filter((c) => inWindow(c, now, 30, 60)).length;
  const p = percentChange(cur.length, prev);
  const newItems = list.filter((c) => c.status === 'new');
  const urgent = newItems.filter((c) => c.severity === 'urgent').length;
  const perCustomer = new Map<string, number>();
  for (const c of cur) {
    const k = customerKeyOf(c);
    perCustomer.set(k, (perCustomer.get(k) ?? 0) + 1);
  }
  const repeat = [...perCustomer.values()].filter((n) => n > 1).length;
  const byCat = new Map<string, number>();
  for (const c of cur) byCat.set(c.category, (byCat.get(c.category) ?? 0) + 1);
  const top = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0];

  const kpi = cn(card, 'p-[18px] max-md:p-3.5');
  const small = cn('block text-[13px] max-md:text-[12.5px]', muted);
  const v = 'my-1 text-[28px] font-extrabold max-md:text-[23px]';
  return (
    <div className="mb-4 grid grid-cols-4 gap-3.5 max-[900px]:grid-cols-2 max-md:gap-2.5">
      <div className={kpi}>
        <small className={small}>إجمالي المشاكل · 30 يومًا</small>
        <div className={v}><Num>{cur.length}</Num></div>
        {p === null ? (
          <span className={cn('mt-1 block text-[13px] font-bold', muted)}>لا مقارنة متاحة</span>
        ) : (
          <span className={cn('mt-1 block text-[13px] font-bold', p > 0 ? 'text-[#B3261E]' : p < 0 ? 'text-[#2F7D4F]' : muted)}>
            {p > 0 ? '▲' : p < 0 ? '▼' : '■'} <Num>{Math.abs(p)}%</Num> عن الـ30 يومًا السابقة
          </span>
        )}
        <span className={cn('mt-1 block text-[13px]', muted)}>
          <Num>{cur.filter(isSolved).length}</Num> حُلّت · <Num>{cur.filter((c) => !isSolved(c)).length}</Num> مفتوحة
        </span>
      </div>
      <div className={kpi}>
        <small className={small}>بانتظار المراجعة</small>
        <div className={v}><Num>{newItems.length}</Num></div>
        <span className={cn('mt-1 block text-[13px]', muted)}>{urgent ? <>منها <Num>{urgent}</Num> عاجلة</> : 'لا عاجلة'}</span>
      </div>
      <div className={kpi}>
        <small className={small}>عميلات متكررات</small>
        <div className={v}><Num>{repeat}</Num></div>
        <span className={cn('mt-1 block text-[13px]', muted)}>أكثر من مشكلة خلال 30 يومًا</span>
      </div>
      <div className={kpi}>
        <small className={small}>أكثر فئة تكرارًا</small>
        <div className={cn(v, 'text-[22px] max-md:text-[19px]')}>{top ? categoryOf(top[0]).name : '—'}</div>
        {top && (
          <span className={cn('mt-1 block text-[13px]', muted)}>
            <Num>{top[1]}</Num> · <Num>{Math.round((top[1] / cur.length) * 100)}%</Num>
          </span>
        )}
      </div>
    </div>
  );
}

type Seg = { k: string; name: string; color: string; v: number };

export function CategoryRing({ list, now, onPick }: { list: ComplaintRecord[]; now: Date; onPick: (cat: string) => void }) {
  const [active, setActive] = useState<string | null>(null);
  const cur = list.filter((c) => inWindow(c, now, 0, 30));
  const tot = cur.length;
  const byCat = new Map<string, number>();
  for (const c of cur) byCat.set(c.category, (byCat.get(c.category) ?? 0) + 1);
  const sorted = [...byCat.entries()].sort((a, b) => b[1] - a[1]);
  const segs: Seg[] = sorted.slice(0, 5).map(([k, v]) => ({ k, name: categoryOf(k).name, color: categoryOf(k).color, v }));
  const rest = sorted.slice(5).reduce((a, [, v]) => a + v, 0);
  if (rest) segs.push({ k: 'rest', name: 'باقي الفئات', color: '#CDBFAB', v: rest });

  const R = 78;
  const C = 2 * Math.PI * R;
  const GAP = segs.length > 1 ? 22 : 0;
  let off = 0;
  const arcs = segs.map((s) => {
    const len = Math.max(0.5, (s.v / tot) * C - GAP);
    const arc = { ...s, len, offset: -(off + GAP / 2) };
    off += (s.v / tot) * C;
    return arc;
  });
  const act = segs.find((s) => s.k === active);

  return (
    <div className={proCard}>
      <div className="mb-5 max-md:mb-3.5">
        <div className="text-[19px] font-extrabold max-md:text-[17px]">توزيع الفئات</div>
        <div className={cn('mt-0.5 text-[13.5px]', muted)}>أين تتركز مشاكل العميلات خلال 30 يومًا</div>
      </div>
      {!segs.length ? (
        <EmptyBox title="لا شكاوى خلال 30 يومًا" />
      ) : (
        <div className="flex flex-col items-center gap-[22px]">
          <div className="relative aspect-square w-[min(300px,100%)] flex-none max-md:w-[min(230px,100%)]">
            <svg viewBox="0 0 200 200" className="block size-full">
              <circle r={R} cx={100} cy={100} fill="none" stroke="#F3ECE0" strokeWidth={17} />
              {arcs.map((a) => (
                <circle
                  key={a.k}
                  r={R}
                  cx={100}
                  cy={100}
                  fill="none"
                  stroke={a.color}
                  strokeWidth={active === a.k ? 19 : 17}
                  strokeLinecap={GAP ? 'round' : 'butt'}
                  strokeDasharray={`${a.len} ${C - a.len}`}
                  strokeDashoffset={a.offset}
                  transform="rotate(-90 100 100)"
                  className="cursor-pointer transition-[opacity,stroke-width] duration-200"
                  style={{ opacity: active && active !== a.k ? 0.18 : 1 }}
                  onMouseEnter={() => setActive(a.k)}
                  onMouseLeave={() => setActive(null)}
                  onClick={() => a.k !== 'rest' && onPick(a.k)}
                />
              ))}
            </svg>
            <div className="pointer-events-none absolute inset-0 grid place-content-center gap-0.5 text-center">
              <small className={cn('text-sm', muted)}>{act ? act.name : 'الإجمالي'}</small>
              <b className="text-[42px] font-extrabold leading-tight tracking-[-1.5px] max-md:text-[30px]"><Num>{act ? act.v : tot}</Num></b>
              <small className={cn('text-sm', muted)}>{act ? `${Math.round((act.v / tot) * 100)}% من الإجمالي` : countText(tot)}</small>
            </div>
          </div>
          <div className="grid w-full grid-cols-2 gap-x-3.5 gap-y-0.5 max-md:grid-cols-1">
            {segs.map((s) => (
              <button
                key={s.k}
                type="button"
                className={cn(
                  'grid min-h-[38px] grid-cols-[auto_1fr_auto] items-center gap-[7px] rounded-[10px] px-2.5 py-1.5 text-start text-[13px] transition hover:bg-[#F7F1E7]',
                  active === s.k && 'bg-[#F7F1E7]',
                  active && active !== s.k && 'opacity-45'
                )}
                onMouseEnter={() => setActive(s.k)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(s.k)}
                onBlur={() => setActive(null)}
                onClick={() => s.k !== 'rest' && onPick(s.k)}
              >
                <i className="size-2 rounded-full" style={{ background: s.color }} />
                <span className="font-semibold">{s.name}</span>
                <span className={cn('text-end text-[12.5px]', muted)}><Num>{s.v}</Num></span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function TopProducts({
  products,
  threshold,
  onOpen,
  onAll,
}: {
  products: ProductStat[];
  threshold: number;
  onOpen: (key: string) => void;
  onAll: () => void;
}) {
  return (
    <div className={proCard}>
      <div className="mb-5 flex items-start justify-between gap-3 max-md:mb-3.5">
        <div>
          <div className="text-[19px] font-extrabold max-md:text-[17px]">المنتجات الأكثر شكاوى</div>
          <div className={cn('mt-0.5 text-[13.5px]', muted)}>
            يُنبَّه البارعي عند <b className="text-[#2B2118]"><Num>{threshold}</Num></b> فأكثر لنفس المنتج
          </div>
        </div>
        <button type="button" onClick={onAll} className="min-h-[34px] whitespace-nowrap rounded-full bg-[#F0E6D6] px-3.5 text-[13.5px] font-bold text-[#6F5636] transition hover:bg-[#E8DAC2]">
          عرض الكل
        </button>
      </div>
      <div className="grid gap-[18px]">
        {products.slice(0, 5).map((p) => {
          const l = levelOf(p.n, threshold);
          return (
            <button key={p.key} type="button" className="block w-full rounded-xl py-0.5 text-start" onClick={() => onOpen(p.key)}>
              <div className="mb-[9px] flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2.5 font-bold">
                  <Thumb url={p.imageUrl} className="h-[38px] w-[30px]" />
                  <span className="min-w-0">
                    <span className="line-clamp-1">{p.name}</span>
                    {p.sku && <small className={cn('block text-xs font-medium', muted)}><Num>{p.sku}</Num></small>}
                  </span>
                </span>
                <LevelTag level={l}>{l === 'over' ? 'تجاوز الحد' : l === 'near' ? 'قارب الحد' : countText(p.n)}</LevelTag>
              </div>
              <LevelTrack level={l} pct={(p.n / threshold) * 100} markAt={80} />
              <span className={cn('mt-[7px] block text-[12.5px]', muted)}>
                {countText(p.n)} · {p.n >= threshold ? 'وصل حد التنبيه' : <><Num>{threshold - p.n}</Num> للوصول إلى التنبيه</>}
              </span>
            </button>
          );
        })}
        {!products.length && <EmptyBox title="لا منتجات بشكاوى" />}
      </div>
    </div>
  );
}

/** Smoothed line of events per day, newest on the left (RTL). */
export function Trend({
  dates,
  now,
  title = 'اتجاه الشكاوى',
  unit = (n: number) => (n === 1 ? 'شكوى' : 'شكاوى'),
  count = countText,
}: {
  /** ISO times of the events. */
  dates: string[];
  now: Date;
  title?: string;
  unit?: (n: number) => string;
  count?: (n: number) => string;
}) {
  const [n, setN] = useState<7 | 30>(30);
  const [hover, setHover] = useState<number | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);

  const data = useMemo(() => {
    const by = new Map<string, number>();
    for (const iso of dates) {
      const d = riyadhDay(iso);
      by.set(d, (by.get(d) ?? 0) + 1);
    }
    const days = lastDays(n, now);
    const prevDays = lastDays(2 * n, now).slice(0, n);
    const dv = days.map((d) => by.get(d) ?? 0);
    const tot = dv.reduce((a, b) => a + b, 0);
    const ptot = prevDays.reduce((a, d) => a + (by.get(d) ?? 0), 0);
    const W = 1000, H = 140, PX = 6, TOP = 14, BASE = H - 8;
    const step = (W - 2 * PX) / (n - 1);
    const mx = Math.max(...dv, 1);
    const ry = dv.map((v) => v / mx);
    const sy = ry.map((v, j) => (j === 0 ? (3 * v + ry[1]) / 4 : j === n - 1 ? (3 * v + ry[n - 2]) / 4 : (ry[j - 1] + 2 * v + ry[j + 1]) / 4));
    // Oldest day on the right, today on the left.
    const pts = dv
      .map((v, j) => ({ x: PX + (n - 1 - j) * step, y: BASE - sy[j] * (BASE - TOP), v, d: days[j] }))
      .sort((a, b) => a.x - b.x);
    let line = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    for (let j = 0; j < pts.length - 1; j++) {
      const a = pts[j - 1] || pts[j], b = pts[j], c = pts[j + 1], e = pts[j + 2] || c;
      const lo = Math.min(b.y, c.y), hi = Math.max(b.y, c.y);
      const y1 = Math.min(hi, Math.max(lo, b.y + (c.y - a.y) / 6));
      const y2 = Math.min(hi, Math.max(lo, c.y - (e.y - b.y) / 6));
      line += ` C${(b.x + (c.x - a.x) / 6).toFixed(1)},${y1.toFixed(1)} ${(c.x - (e.x - b.x) / 6).toFixed(1)},${y2.toFixed(1)} ${c.x.toFixed(1)},${c.y.toFixed(1)}`;
    }
    const area = `${line} L${pts[pts.length - 1].x},${BASE} L${pts[0].x},${BASE} Z`;
    return { days, pts, line, area, tot, dl: percentChange(tot, ptot), W, H, last: pts[0] };
  }, [dates, now, n]);

  const onMove = (clientX: number) => {
    const r = plotRef.current?.getBoundingClientRect();
    if (!r) return;
    const xs = ((clientX - r.left) / r.width) * data.W;
    let best = 0;
    data.pts.forEach((p, i) => {
      if (Math.abs(p.x - xs) < Math.abs(data.pts[best].x - xs)) best = i;
    });
    setHover(best);
  };
  const hp = hover === null ? null : data.pts[hover];

  return (
    <div className={cn(proCard, 'mb-4 px-[26px] pb-5 pt-[22px] max-[900px]:p-[18px]')}>
      <div className="mb-[18px] flex flex-wrap items-center justify-between gap-3.5">
        <div className={cn('text-[13px] font-extrabold tracking-[.6px]', muted)}>{title}</div>
        <div className="relative grid w-[260px] max-w-full grid-cols-2 rounded-full bg-[#EEE8DC] p-[3px] shadow-[inset_0_1px_2px_rgba(80,55,20,.12)] max-md:w-full">
          <i
            className="absolute inset-y-[3px] start-[3px] w-[calc((100%-6px)/2)] rounded-full bg-white shadow-[0_1px_2px_rgba(60,40,10,.14),0_4px_12px_rgba(60,40,10,.1)] transition-transform duration-[450ms] [transition-timing-function:cubic-bezier(.22,.9,.28,1)]"
            style={{ transform: n === 7 ? 'translateX(0)' : 'translateX(-100%)' }}
          />
          {([7, 30] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setN(d)}
              className={cn('relative z-[1] min-h-9 rounded-full text-[13.5px] font-bold transition-colors', n === d ? 'text-[#2B2118]' : muted)}
            >
              {d === 7 ? '7 أيام' : '30 يومًا'}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-[minmax(230px,290px)_1fr] items-start gap-7 max-[900px]:grid-cols-1 max-[900px]:gap-4">
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-baseline gap-2">
            <b className="text-[46px] font-extrabold leading-none tracking-[-2px] max-[900px]:text-[38px]"><Num>{data.tot}</Num></b>
            <small className={cn('text-sm font-bold', muted)}>{unit(data.tot)}</small>
            {data.dl !== null && (
              <span
                className={cn(
                  'self-center rounded-full px-2.5 py-[3px] text-[13px] font-extrabold',
                  data.dl > 0 ? 'bg-[#FBE3E1] text-[#B3261E]' : data.dl < 0 ? 'bg-[#E3F3E9] text-[#2F7D4F]' : 'bg-[#F1EBE0]'
                )}
              >
                {data.dl > 0 ? '↑' : data.dl < 0 ? '↓' : '■'} <Num>{Math.abs(data.dl)}%</Num>
              </span>
            )}
          </div>
          <div className={cn('text-[12.5px]', muted)}>إجمالي آخر {n === 7 ? '7 أيام' : '30 يومًا'} · مقارنة بالفترة السابقة</div>
        </div>
        <div className="relative self-end pt-[34px]">
          <div
            ref={plotRef}
            className="relative h-[140px] [direction:ltr]"
            onMouseMove={(e) => onMove(e.clientX)}
            onMouseLeave={() => setHover(null)}
            onTouchStart={(e) => onMove(e.touches[0].clientX)}
            onTouchMove={(e) => onMove(e.touches[0].clientX)}
            onTouchEnd={() => setHover(null)}
          >
            <svg viewBox={`0 0 ${data.W} ${data.H}`} preserveAspectRatio="none" className="block h-[140px] w-full">
              <defs>
                <linearGradient id="cmpTrendFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#8A6D47" stopOpacity=".32" />
                  <stop offset="1" stopColor="#8A6D47" stopOpacity="0" />
                </linearGradient>
              </defs>
              <line x1="0" x2={data.W} y1={data.last.y} y2={data.last.y} stroke="#D9CDB9" strokeDasharray="5 6" vectorEffect="non-scaling-stroke" />
              <path d={data.area} fill="url(#cmpTrendFill)" />
              <path d={data.line} fill="none" stroke="#8A6D47" strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </svg>
            <i
              className="pointer-events-none absolute -ms-[5.5px] -mt-[5.5px] size-[11px] rounded-full bg-[#8A6D47] shadow-[0_0_0_5px_rgba(138,109,71,.2),0_0_18px_rgba(138,109,71,.55)]"
              style={{ left: `${(data.last.x / data.W) * 100}%`, top: `${(data.last.y / data.H) * 100}%` }}
            />
            {hp && (
              <>
                <i className="pointer-events-none absolute top-0 h-full border-s-[1.5px] border-dashed border-[#BBA98C]" style={{ left: `${(hp.x / data.W) * 100}%` }} />
                <i
                  className="pointer-events-none absolute -ms-[5.5px] -mt-[5.5px] size-[11px] rounded-full border-[3px] border-[#8A6D47] bg-white"
                  style={{ left: `${(hp.x / data.W) * 100}%`, top: `${(hp.y / data.H) * 100}%` }}
                />
                <div
                  className={cn('pointer-events-none absolute -translate-x-1/2 -translate-y-[135%] whitespace-nowrap rounded-xl bg-white px-3 py-1.5 text-center text-[12.5px] leading-snug shadow-[0_6px_22px_rgba(60,40,10,.16),0_0_0_1px_rgba(90,65,30,.08)]', muted)}
                  style={{ left: `${Math.min(88, Math.max(12, (hp.x / data.W) * 100))}%`, top: `${Math.max((hp.y / data.H) * 100, 22)}%` }}
                  dir="rtl"
                >
                  {fmtGregorian(`${hp.d}T12:00:00Z`)}
                  <b className="block text-[13.5px] text-[#2B2118]">{count(hp.v)}</b>
                </div>
              </>
            )}
          </div>
          <div className={cn('mt-2.5 flex justify-between text-xs', muted)}>
            <span>{fmtDayLabel(data.days[0])}</span>
            <span>{fmtDayLabel(data.days[Math.floor(n / 2)])}</span>
            <span>{fmtDayLabel(data.days[n - 1])}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
