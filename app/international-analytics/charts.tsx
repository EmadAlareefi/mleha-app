'use client';

import { useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { BreakdownRow, CountRow, Format, Kpi, StageRow, TrendPoint } from '@/app/lib/international-analytics/types';
import { change, count, format, kpiChange, tick, type Change } from './format';

/** One hue for every magnitude on the page; labels and position carry identity. */
const BLUE = '#257de0';
const SOFT = '#9dc8f7';

export function Panel({ title, note, action, children, className }: { title: string; note?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('min-w-0 rounded-xl border bg-card p-4 md:p-5', className)}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-foreground">{title}</h2>
          {note && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{note}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export const Empty = ({ text = 'لا توجد بيانات في هذه الفترة' }: { text?: string }) => <p className="py-8 text-center text-sm text-muted-foreground">{text}</p>;

function Delta({ value }: { value: Change }) {
  const Icon = value.up ? ArrowUp : ArrowDown;
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-xs font-semibold', value.tone === 'good' ? 'text-emerald-800' : value.tone === 'bad' ? 'text-red-700' : 'text-muted-foreground')}>
      {value.text !== 'دون تغيير' && <Icon className="size-3" aria-label={value.up ? 'ارتفاع' : 'انخفاض'} />}
      {value.text}
    </span>
  );
}

export function Headline({ kpis }: { kpis: Kpi[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {kpis.map((kpi) => {
        const delta = kpiChange(kpi);
        return (
          <div key={kpi.key} className="min-w-0 rounded-xl border bg-card p-4">
            <div className="text-xs text-muted-foreground md:text-sm">{kpi.label}</div>
            <div className="mt-1 text-xl font-bold text-foreground md:text-2xl">{format(kpi.value, kpi.format)}</div>
            <div className="mt-1 min-h-5">
              {delta && (
                <span className="flex flex-wrap items-center gap-x-1.5">
                  <Delta value={delta} />
                  <span className="text-xs text-muted-foreground">كان {format(kpi.previous, kpi.format)}</span>
                </span>
              )}
            </div>
            {kpi.hint && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{kpi.hint}</p>}
          </div>
        );
      })}
    </div>
  );
}

/** The long tail of KPIs: compact rows, so many figures stay readable. */
export function KpiList({ kpis }: { kpis: Kpi[] }) {
  return (
    <dl className="grid gap-x-8 sm:grid-cols-2 xl:grid-cols-3">
      {kpis.map((kpi) => {
        const delta = kpiChange(kpi);
        return (
          <div key={kpi.key} className="flex items-start justify-between gap-3 border-b py-2.5">
            <dt className="min-w-0 text-sm text-foreground">
              {kpi.label}
              {kpi.hint && <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{kpi.hint}</span>}
            </dt>
            <dd className="shrink-0 text-left">
              <span className="block text-sm font-bold tabular-nums text-foreground">{format(kpi.value, kpi.format)}</span>
              {delta && <Delta value={delta} />}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function niceMax(max: number): { top: number; step: number } {
  const raw = Math.max(max, 1) / 3;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  const step = Math.max(1, (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 2.5 ? 2.5 : unit <= 5 ? 5 : 10) * power);
  return { top: Math.ceil(Math.max(max, 1) / step) * step, step };
}

/** Columns with a grid, a readout for the hovered or focused one, and a table behind it. Reads right to left. */
function Columns({ points, kind, unit, height = 190, valueLabels }: { points: Array<{ label: string; value: number | null }>; kind: Format; unit?: string; height?: number; valueLabels?: boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const { top, step } = niceMax(Math.max(0, ...points.map((point) => point.value ?? 0)));
  const every = Math.ceil(points.length / 10);
  const lines = [];
  for (let value = 0; value <= top + step / 1e6; value += step) lines.push(value);
  const shown = active !== null ? points[active] : null;
  return (
    <div>
      {!valueLabels && (
        <p className="mb-2 h-5 text-sm text-muted-foreground" aria-live="polite">
          {shown ? (
            <>
              {shown.label}: <b className="text-foreground">{format(shown.value, kind)}</b>
            </>
          ) : (
            unit ?? 'مرّر على العمود لرؤية قيمته'
          )}
        </p>
      )}
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1 pt-5" onMouseLeave={() => setActive(null)}>
          <div className="relative flex items-end gap-[2px]" style={{ height }}>
            {lines.map((value) => (
              <span key={value} className="pointer-events-none absolute inset-x-0 border-t border-border/60" style={{ bottom: (value / top) * height }} />
            ))}
            {points.map((point, index) => (
              <button
                key={`${point.label}-${index}`}
                type="button"
                aria-label={`${point.label}: ${format(point.value, kind)}`}
                onMouseEnter={() => setActive(index)}
                onFocus={() => setActive(index)}
                onBlur={() => setActive(null)}
                onClick={() => setActive(index)}
                className="relative flex h-full min-w-0 flex-1 cursor-default flex-col items-center justify-end outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {valueLabels && <span className="mb-1 text-xs font-semibold tabular-nums text-foreground">{format(point.value, kind)}</span>}
                <span
                  className="w-full max-w-6 rounded-t-[4px]"
                  style={{ height: point.value ? Math.max(2, (point.value / top) * (height - (valueLabels ? 20 : 0))) : 0, background: active === null || active === index ? BLUE : SOFT }}
                />
              </button>
            ))}
          </div>
          <div className="mt-1.5 flex gap-[2px]">
            {points.map((point, index) => (
              <span key={`${point.label}-${index}`} className={cn('min-w-0 flex-1 text-center text-xs tabular-nums text-muted-foreground', points.length > 8 && 'whitespace-nowrap')}>
                {/* Zero-width box: a thinned label may be wider than its own column. */}
                {index % every === 0 && (points.length > 8 ? <span className="inline-flex w-0 justify-center">{point.label}</span> : point.label)}
              </span>
            ))}
          </div>
        </div>
        {!valueLabels && (
          <div className="relative w-9 shrink-0" style={{ height: height + 20 }} aria-hidden>
            {lines.map((value) => (
              <span key={value} className="absolute left-0 text-xs tabular-nums text-muted-foreground" style={{ bottom: (value / top) * height - 8 }}>
                {tick(value, kind)}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const MEASURES = [
  { key: 'revenue', label: 'المبيعات', kind: 'sar', unit: 'بالريال' },
  { key: 'orders', label: 'الطلبات', kind: 'int', unit: 'عدد الطلبات' },
  { key: 'aov', label: 'قيمة الطلب', kind: 'sar', unit: 'متوسط قيمة الطلب بالريال' },
  { key: 'deliveryHours', label: 'مدة التسليم', kind: 'hours', unit: 'وسيط الأيام من الطلب حتى التسليم، حسب تاريخ الطلب' },
] as const;

export function Trend({ points, granularity }: { points: TrendPoint[]; granularity: 'day' | 'week' | 'month' }) {
  const [key, setKey] = useState<(typeof MEASURES)[number]['key']>('revenue');
  const measure = MEASURES.find((entry) => entry.key === key)!;
  const title = { day: 'يوماً بيوم', week: 'أسبوعاً بأسبوع', month: 'شهراً بشهر' }[granularity];
  return (
    <Panel
      title={`الأداء ${title}`}
      note={granularity === 'week' ? 'التاريخ هو بداية الأسبوع. آخر عمود قد يكون غير مكتمل.' : 'آخر عمود قد يكون غير مكتمل.'}
      action={
        <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1" role="group" aria-label="المقياس">
          {MEASURES.map((entry) => (
            <button
              key={entry.key}
              type="button"
              aria-pressed={entry.key === key}
              onClick={() => setKey(entry.key)}
              className={cn('rounded-md px-2.5 py-1.5 text-xs font-semibold', entry.key === key ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
            >
              {entry.label}
            </button>
          ))}
        </div>
      }
    >
      <Columns points={points.map((point) => ({ label: point.label, value: point[key] }))} kind={measure.kind} unit={measure.unit} />
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">عرض الأرقام في جدول</summary>
        <div className="mt-2 max-h-72 overflow-auto">
          <table className="w-full text-right text-sm tabular-nums">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1.5 font-medium">الفترة</th>
                {MEASURES.map((entry) => <th key={entry.key} className="py-1.5 font-medium">{entry.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {points.map((point, index) => (
                <tr key={index} className="border-t">
                  <td className="py-1.5">{point.label}</td>
                  {MEASURES.map((entry) => <td key={entry.key} className="py-1.5">{format(point[entry.key], entry.kind)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </Panel>
  );
}

export function Histogram({ rows }: { rows: CountRow[] }) {
  if (!rows.some((row) => row.count > 0)) return <Empty />;
  return <Columns points={rows.map((row) => ({ label: row.label, value: row.count }))} kind="int" height={150} valueLabels />;
}

export function Bars({ rows, kind = 'int', limit = 10, total }: { rows: Array<{ key: string; label: string; value: number; note?: string }>; kind?: Format; limit?: number; total?: number }) {
  const [open, setOpen] = useState(false);
  if (rows.length === 0) return <Empty />;
  const max = Math.max(1, ...rows.map((row) => row.value));
  const shown = open ? rows : rows.slice(0, limit);
  return (
    <div>
      <ul className="space-y-3">
        {shown.map((row) => (
          <li key={row.key} title={row.note}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate text-foreground">{row.label}</span>
              <span className="flex shrink-0 items-baseline gap-2 tabular-nums">
                <b className="text-foreground">{format(row.value, kind)}</b>
                {total ? <span className="w-12 text-left text-xs text-muted-foreground">{format((row.value / total) * 100, 'pct')}</span> : null}
              </span>
            </div>
            <div className="h-2 rounded-l-[4px]" style={{ width: `${Math.max(0.5, (row.value / max) * 100)}%`, background: BLUE }} />
          </li>
        ))}
      </ul>
      {rows.length > limit && (
        <button type="button" onClick={() => setOpen(!open)} className="mt-3 text-sm font-semibold text-primary hover:underline">
          {open ? 'عرض أقل' : `عرض الكل (${rows.length})`}
        </button>
      )}
    </div>
  );
}

export const revenueBars = (rows: BreakdownRow[]) => rows.filter((row) => row.orders > 0).map((row) => ({ key: row.key, label: row.label, value: row.revenue, note: `${count(row.orders)} طلب` }));
export const orderBars = (rows: BreakdownRow[]) => rows.filter((row) => row.orders > 0).map((row) => ({ key: row.key, label: row.label, value: row.orders })).sort((a, b) => b.value - a.value);
export const countBars = (rows: CountRow[]) => rows.map((row) => ({ key: row.key, label: row.label, value: row.count }));

export function Funnel({ rows }: { rows: CountRow[] }) {
  const first = rows[0]?.count ?? 0;
  if (first === 0) return <Empty />;
  return (
    <ol className="space-y-3">
      {rows.map((row) => (
        <li key={row.key}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="text-foreground">{row.label}</span>
            <span className="flex items-baseline gap-2 tabular-nums">
              <b className="text-foreground">{count(row.count)}</b>
              <span className="w-12 text-left text-xs text-muted-foreground">{format((row.count / first) * 100, 'pct')}</span>
            </span>
          </div>
          <div className="h-2.5 rounded-l-[4px]" style={{ width: `${(row.count / first) * 100}%`, background: BLUE }} />
        </li>
      ))}
    </ol>
  );
}

export function Stages({ rows }: { rows: StageRow[] }) {
  const max = Math.max(1, ...rows.map((row) => row.p90Hours ?? 0));
  if (!rows.some((row) => row.count > 0)) return <Empty />;
  return (
    <div>
      <div className="mb-3 flex gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: BLUE }} />الوسيط</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: SOFT }} />90% من الطلبات</span>
      </div>
      <ol className="space-y-4">
        {rows.map((row) => (
          <li key={row.key} className={row.key === 'total' ? 'border-t pt-4' : undefined}>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
              <span className="text-foreground">{row.label}</span>
              <span className="flex items-baseline gap-2 tabular-nums">
                <b className="text-foreground">{format(row.medianHours, 'hours')}</b>
                <span className="text-xs text-muted-foreground">90%: {format(row.p90Hours, 'hours')} · {count(row.count)} طلب</span>
              </span>
            </div>
            <div className="relative h-2.5">
              <span className="absolute inset-y-0 right-0 rounded-l-[4px]" style={{ width: `${((row.p90Hours ?? 0) / max) * 100}%`, background: SOFT }} />
              <span className="absolute inset-y-0 right-0 rounded-l-[4px]" style={{ width: `${((row.medianHours ?? 0) / max) * 100}%`, background: BLUE }} />
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const hourLabel = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? 'ص' : 'م'}`;

export function Heatmap({ grid }: { grid: number[][] }) {
  const [active, setActive] = useState<{ day: number; hour: number } | null>(null);
  const max = Math.max(...grid.flat());
  if (max === 0) return <Empty />;
  let peak = { day: 0, hour: 0 };
  grid.forEach((row, day) => row.forEach((value, hour) => value > grid[peak.day][peak.hour] && (peak = { day, hour })));
  const shown = active ?? peak;
  return (
    <div>
      <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">
        {active ? '' : 'الذروة: '}
        <b className="text-foreground">{WEEKDAYS[shown.day]} {hourLabel(shown.hour)}</b>، {count(grid[shown.day][shown.hour])} طلب
      </p>
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[620px]" onMouseLeave={() => setActive(null)}>
          {[6, 0, 1, 2, 3, 4, 5].map((day) => (
            <div key={day} className="mb-[2px] flex items-center gap-[2px]">
              <span className="w-16 shrink-0 text-xs text-muted-foreground">{WEEKDAYS[day]}</span>
              {grid[day].map((value, hour) => (
                <span
                  key={hour}
                  role="img"
                  aria-label={`${WEEKDAYS[day]} ${hourLabel(hour)}: ${value}`}
                  onMouseEnter={() => setActive({ day, hour })}
                  onClick={() => setActive({ day, hour })}
                  className={cn('h-6 min-w-0 flex-1 rounded-[3px]', value === 0 && 'bg-muted')}
                  style={value > 0 ? { background: `color-mix(in oklab, #0e3d7e ${Math.round((value / max) * 100)}%, #cce3fd)` } : undefined}
                />
              ))}
            </div>
          ))}
          <div className="flex gap-[2px]">
            <span className="w-16 shrink-0" />
            {grid[0].map((_, hour) => (
              <span key={hour} className="min-w-0 flex-1 whitespace-nowrap text-xs text-muted-foreground">
                {hour % 3 === 0 && <span className="inline-flex w-0">{hourLabel(hour)}</span>}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

type Column = { key: keyof BreakdownRow; label: string; kind: Format };
const COLUMNS = {
  orders: { key: 'orders', label: 'الطلبات', kind: 'int' },
  revenue: { key: 'revenue', label: 'المبيعات', kind: 'sar' },
  share: { key: 'share', label: 'الحصة', kind: 'pct' },
  aov: { key: 'aov', label: 'قيمة الطلب', kind: 'sar' },
  shipping: { key: 'shippingPerOrder', label: 'رسوم الشحن', kind: 'sar' },
  fresh: { key: 'newCustomerPct', label: 'جديدات', kind: 'pct' },
  delivery: { key: 'deliveryMedianHours', label: 'حتى التسليم', kind: 'hours' },
  transit: { key: 'transitMedianHours', label: 'مدة الشحن', kind: 'hours' },
  transit90: { key: 'transitP90Hours', label: 'مدة 90%', kind: 'hours' },
  delivered: { key: 'deliveredPct', label: 'سُلّم', kind: 'pct' },
  cancel: { key: 'cancelPct', label: 'إلغاء', kind: 'pct' },
  returned: { key: 'returnPct', label: 'مرتجع', kind: 'pct' },
  missing: { key: 'missingInfoPct', label: 'بيانات ناقصة', kind: 'pct' },
} satisfies Record<string, Column>;
export type ColumnName = keyof typeof COLUMNS;

/** Sortable comparison table. */
export function Breakdown({ rows, name, columns, onPick, limit = 12 }: { rows: BreakdownRow[]; name: string; columns: ColumnName[]; onPick?: (key: string) => void; limit?: number }) {
  const [sort, setSort] = useState<{ key: keyof BreakdownRow; down: boolean }>({ key: 'revenue', down: true });
  const [open, setOpen] = useState(false);
  if (rows.length === 0) return <Empty />;
  const sorted = [...rows].sort((a, b) => {
    const [x, y] = [a[sort.key] as number | null, b[sort.key] as number | null];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return sort.down ? y - x : x - y;
  });
  const shown = open ? sorted : sorted.slice(0, limit);
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="py-2 pl-4 font-medium">{name}</th>
              {columns.map((column) => {
                const { key, label } = COLUMNS[column];
                const on = sort.key === key;
                return (
                  <th key={column} className="py-2 pl-4 font-medium" aria-sort={on ? (sort.down ? 'descending' : 'ascending') : 'none'}>
                    <button type="button" onClick={() => setSort({ key, down: on ? !sort.down : true })} className={cn('inline-flex items-center gap-0.5 whitespace-nowrap hover:text-foreground', on && 'font-bold text-foreground')}>
                      {label}
                      {on && (sort.down ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const delta = change(row.revenue, row.previousRevenue, 'sar', 'up');
              return (
                <tr key={row.key} className="border-b last:border-0 hover:bg-muted/50">
                  <td className="py-2.5 pl-4 font-semibold text-foreground">
                    {onPick ? (
                      <button type="button" onClick={() => onPick(row.key)} className="text-right hover:underline">{row.label}</button>
                    ) : row.label}
                  </td>
                  {columns.map((column) => {
                    const { key, kind } = COLUMNS[column];
                    return (
                      <td key={column} className="whitespace-nowrap py-2.5 pl-4 tabular-nums text-foreground">
                        {format(row[key] as number | null, kind)}
                        {column === 'revenue' && delta && <span className="block"><Delta value={delta} /></span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <button type="button" onClick={() => setOpen(!open)} className="mt-3 text-sm font-semibold text-primary hover:underline">
          {open ? 'عرض أقل' : `عرض الكل (${rows.length})`}
        </button>
      )}
    </div>
  );
}
