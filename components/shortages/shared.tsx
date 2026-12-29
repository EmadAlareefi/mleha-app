'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useToast } from '@/components/ui/use-toast';
import { formatAgeAr } from '@/app/lib/order-prep/riyadh-time';
import { LINE_STATE_LABELS, type LineState } from '@/app/lib/shortages/rules';
import type { CaseView, LineView } from '@/app/lib/shortages/view';
import { cn } from '@/lib/utils';

const REFRESH_MS = 60_000;

/** Loads a shortage API, keeps it fresh, and posts actions to it. */
export function useShortageApi<T extends { cases: CaseView[] }>(url: string) {
  const { toast } = useToast();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch(url, { cache: 'no-store' });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.success) throw new Error(body?.error || 'تعذر التحميل');
      setData(body as T);
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'تعذر التحميل');
    }
  }, [url]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => !working.current && void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const act = useCallback(
    async (body: object): Promise<boolean> => {
      if (working.current) return false;
      working.current = true;
      setBusy(true);
      try {
        const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.success) {
          toast({ variant: 'destructive', description: result?.error || 'تعذر إتمام العملية' });
          if (result?.stale) await load();
          return false;
        }
        if (result.message) toast({ description: result.message });
        await load();
        return true;
      } catch {
        // The answer was lost: the page must show what really happened.
        toast({ variant: 'destructive', description: 'انقطع الاتصال. تحقق من حالة الطلب قبل إعادة المحاولة' });
        await load();
        return false;
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
    [load, toast, url],
  );

  return { data, error, busy, load, act };
}

export const formatDay = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short' }) : '—';
/** Riyadh date as yyyy-mm-dd, for date inputs. */
export const toDateInput = (date: Date) => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });

export const daysLate = (line: LineView) =>
  line.expectedAt ? Math.max(0, Math.ceil((Date.now() - Date.parse(line.expectedAt)) / 86_400_000)) : 0;

export function Tabs<K extends string>({ tabs, value, onChange }: { tabs: Array<{ key: K; label: string; count?: number; hot?: boolean }>; value: K; onChange: (key: K) => void }) {
  return (
    <div className="flex gap-2 overflow-x-auto pb-1" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          role="tab"
          aria-selected={value === tab.key}
          onClick={() => onChange(tab.key)}
          className={cn(
            'flex h-11 shrink-0 items-center gap-2 rounded-xl border px-4 text-sm font-bold',
            value === tab.key ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-200 bg-white text-neutral-700',
          )}
        >
          {tab.label}
          {tab.count !== undefined && (
            <span className={cn('rounded-full px-2 text-xs tabular-nums', tab.hot && tab.count > 0 ? 'bg-rose-600 text-white' : 'bg-neutral-200 text-neutral-800')}>
              {tab.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

const STATE_STYLE: Record<string, string> = {
  sourcing: 'bg-amber-100 text-amber-900',
  expected: 'bg-sky-100 text-sky-900',
  late: 'bg-rose-600 text-white',
  unavailable: 'bg-neutral-800 text-white',
  allocated: 'bg-emerald-100 text-emerald-900',
};

export function Photo({ url, className }: { url: string | null; className?: string }) {
  if (!url) return <div className={cn('shrink-0 rounded-lg bg-neutral-100', className)} />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" loading="lazy" className={cn('shrink-0 rounded-lg object-cover', className)} />;
}

/** One missing piece: what it is, where it stands, and its dates. */
export function MissingLine({ line, children }: { line: LineView; children?: ReactNode }) {
  const moved = line.originalExpectedAt && line.expectedAt && line.originalExpectedAt !== line.expectedAt;
  return (
    <div className="rounded-xl border border-neutral-200 p-3">
      <div className="flex gap-3">
        <Photo url={line.imageUrl} className="h-20 w-16" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-bold', STATE_STYLE[line.state] ?? 'bg-neutral-100 text-neutral-700')}>
              {LINE_STATE_LABELS[line.state as LineState] ?? line.state}
              {line.state === 'late' && ` ${daysLate(line)} يوم`}
            </span>
            {line.escalate && <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-800">يُقترح تصعيده للإدارة</span>}
          </div>
          <p className="text-sm font-bold text-neutral-900">{line.name}</p>
          <p className="text-sm text-neutral-600">
            {[line.size && `المقاس ${line.size}`, line.color, line.sku].filter(Boolean).join(' · ')}
          </p>
          <p className="text-sm text-neutral-600">
            الناقص <b className="text-neutral-900">{line.missing}</b>
            {line.allocated > 0 && ` · وصل ${line.allocated}`}
          </p>
          {line.expectedAt && (
            <p className="text-sm text-neutral-600">
              موعد التوفر <b className="text-neutral-900">{formatDay(line.expectedAt)}</b>
              {moved && ` · الموعد الأول ${formatDay(line.originalExpectedAt)}`}
              {line.postponements > 0 && ` · تأجل ${line.postponements} مرة`}
            </p>
          )}
          {line.note && <p className="text-sm text-neutral-600">ملاحظة: {line.note}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}

export function CaseCard({ row, badge, children }: { row: CaseView; badge?: ReactNode; children: ReactNode }) {
  const age = row.placedAt ? formatAgeAr(Math.max(0, Date.now() - Date.parse(row.placedAt))) : null;
  return (
    <article className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-black text-neutral-900">#{row.orderNumber}</h2>
        <div className="flex items-center gap-2 text-sm text-neutral-600">
          {badge}
          {age && <span>عمر الطلب {age}</span>}
        </div>
      </header>
      {row.reportNote && <p className="rounded-lg bg-neutral-50 p-2 text-sm text-neutral-700">ملاحظة المجهّز: {row.reportNote}</p>}
      {children}
    </article>
  );
}

export function Notice({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'error' }) {
  return (
    <p
      role={tone === 'error' ? 'alert' : undefined}
      className={cn('rounded-2xl border p-6 text-center text-sm font-semibold', tone === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-dashed bg-white text-neutral-500')}
    >
      {children}
    </p>
  );
}

export const primary = 'h-11 rounded-xl bg-neutral-900 px-4 text-sm font-bold text-white disabled:opacity-40';
export const secondary = 'h-11 rounded-xl border border-neutral-300 bg-white px-4 text-sm font-bold text-neutral-800 disabled:opacity-40';
export const field = 'h-11 rounded-xl border border-neutral-300 bg-white px-3 text-base text-neutral-900';
