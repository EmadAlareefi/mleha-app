'use client';

import { useMemo, useRef, useState } from 'react';
import type { ArrivalView, CaseView, LineView } from '@/app/lib/shortages/view';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import {
  CaseCard,
  MissingLine,
  Notice,
  Photo,
  Tabs,
  field,
  formatDay,
  primary,
  secondary,
  toDateInput,
  useShortageApi,
} from '@/components/shortages/shared';
import MissingItemsClient from './MissingItemsClient';

type Tab = 'sourcing' | 'expected' | 'late' | 'arrival' | 'history';
type Payload = { cases: CaseView[]; arrivals: ArrivalView[] };
type Group = { line: LineView; need: number; orders: string[] };

export default function SourcingClient() {
  const { data, error, busy, act } = useShortageApi<Payload>('/api/shortages/sourcing');
  const [tab, setTab] = useState<Tab>('sourcing');
  const [search, setSearch] = useState('');

  const entries = useMemo(
    () => (data?.cases ?? []).flatMap((row) => row.lines.filter((line) => line.need > 0).map((line) => ({ row, line }))),
    [data],
  );
  const by = (state: string) => entries.filter(({ line }) => line.state === state);
  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const { row, line } of entries) {
      const group = map.get(line.variantKey) ?? { line, need: 0, orders: [] };
      group.need += line.need;
      group.orders.push(row.orderNumber);
      map.set(line.variantKey, group);
    }
    return [...map.values()].sort((a, b) => b.need - a.need);
  }, [entries]);

  const query = search.trim().toLowerCase();
  const matches = (line: LineView, orders: string[]) =>
    !query || [line.name, line.sku, line.size, line.color, ...orders].some((value) => value?.toLowerCase().includes(query));
  // «غير متوفر» stays under expected work: Saleh keeps the piece until it is supplied or cancelled.
  const listed = (tab === 'expected' ? [...by('expected'), ...by('unavailable')] : tab === 'late' ? by('late') : by('sourcing')).filter(
    ({ row, line }) => matches(line, [row.orderNumber]),
  );

  return (
    <div className="space-y-4" dir="rtl">
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'sourcing', label: 'يحتاج توفير', count: by('sourcing').length, hot: true },
          { key: 'late', label: 'متأخر', count: by('late').length, hot: true },
          { key: 'expected', label: 'له نتيجة', count: by('expected').length + by('unavailable').length },
          { key: 'arrival', label: 'وصول قطع', count: groups.length },
          { key: 'history', label: 'السجل السابق' },
        ]}
      />
      {tab === 'history' ? (
        <MissingItemsClient />
      ) : (
        <>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="ابحث برقم الطلب أو الموديل أو المقاس"
            aria-label="بحث"
            className={`${field} w-full`}
          />
          {error && <Notice tone="error">{error}</Notice>}
          {!data && !error && <Notice>جاري التحميل…</Notice>}
          {data && tab === 'arrival' && (
            <>
              {groups.length === 0 && <Notice>لا توجد قطع تنتظرها الطلبات</Notice>}
              <div className="grid gap-3 md:grid-cols-2">
                {groups
                  .filter((group) => matches(group.line, group.orders))
                  .map((group) => (
                    <ArrivalCard key={group.line.variantKey} group={group} busy={busy} act={act} />
                  ))}
              </div>
              <RecentArrivals arrivals={data.arrivals} />
            </>
          )}
          {data && tab !== 'arrival' && (
            <>
              {listed.length === 0 && <Notice>لا توجد قطع هنا</Notice>}
              <div className="grid gap-3 md:grid-cols-2">
                {listed.map(({ row, line }) => (
                  <CaseCard key={line.id} row={row}>
                    <MissingLine line={line}>
                      <ResultForm
                        key={`${line.id}:${row.version}`}
                        row={row}
                        line={line}
                        busy={busy}
                        act={act}
                        onArrived={() => {
                          setSearch(row.orderNumber);
                          setTab('arrival');
                        }}
                      />
                    </MissingLine>
                  </CaseCard>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

type Act = (body: object) => Promise<boolean>;

function ResultForm({ row, line, busy, act, onArrived }: { row: CaseView; line: LineView; busy: boolean; act: Act; onArrived: () => void }) {
  const today = toDateInput(new Date());
  const [date, setDate] = useState(line.state === 'expected' && line.expectedAt ? toDateInput(new Date(line.expectedAt)) : '');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const send = (result: 'expected' | 'unavailable') =>
    act({ caseId: row.id, version: row.version, lineId: line.id, result, date, note: note.trim() || null });

  return (
    <div className="mt-3 space-y-2 border-t pt-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex-1 space-y-1 text-sm font-bold text-neutral-700">
          <span className="block">سيتوفر بتاريخ</span>
          <input type="date" min={today} value={date} onChange={(event) => setDate(event.target.value)} className={`${field} w-full`} />
        </label>
        <button type="button" disabled={busy || !date} onClick={() => void send('expected')} className={primary}>
          حفظ الموعد
        </button>
      </div>
      <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={400} placeholder="ملاحظة (اختياري)" aria-label="ملاحظة" className={`${field} w-full`} />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={onArrived} className={secondary}>
          وصلت القطعة
        </button>
        {line.state !== 'unavailable' && (
          <button type="button" disabled={busy} onClick={() => setConfirming(true)} className={`${secondary} text-rose-700`}>
            لن تتوفر نهائياً
          </button>
        )}
      </div>
      <ConfirmationDialog
        open={confirming}
        title="القطعة لن تتوفر نهائياً؟"
        message={`ينتقل الطلب #${row.orderNumber} إلى خدمة العملاء للتواصل مع العميلة.`}
        confirmLabel="نعم، لن تتوفر"
        confirmVariant="danger"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          void send('unavailable');
        }}
      />
    </div>
  );
}

function ArrivalCard({ group, busy, act }: { group: Group; busy: boolean; act: Act }) {
  const [quantity, setQuantity] = useState('');
  // Kept until the server answers, so sending again after a lost answer counts once.
  const request = useRef<{ id: string; quantity: number } | null>(null);
  const count = Number(quantity);
  const valid = Number.isInteger(count) && count >= 1 && count <= 1000;
  const { line } = group;
  const submit = async () => {
    if (request.current?.quantity !== count) request.current = { id: crypto.randomUUID(), quantity: count };
    if (await act({ action: 'arrival', requestId: request.current.id, variantKey: line.variantKey, quantity: count })) {
      request.current = null;
      setQuantity('');
    }
  };
  return (
    <article className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="flex gap-3">
        <Photo url={line.imageUrl} className="h-24 w-20" />
        <div className="min-w-0 space-y-1">
          <p className="font-bold text-neutral-900">{line.name}</p>
          <p className="text-sm text-neutral-600">{[line.size && `المقاس ${line.size}`, line.color, line.sku].filter(Boolean).join(' · ')}</p>
          <p className="text-sm text-neutral-600">
            المطلوب <b className="text-neutral-900">{group.need}</b> · الأقدم أولاً: {group.orders.slice(0, 4).map((order) => `#${order}`).join('، ')}
            {group.orders.length > 4 && ` +${group.orders.length - 4}`}
          </p>
        </div>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && !busy) void submit();
        }}
      >
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={1000}
          value={quantity}
          onChange={(event) => setQuantity(event.target.value)}
          placeholder="عدد القطع الواصلة"
          aria-label="عدد القطع الواصلة"
          className={`${field} min-w-0 flex-1`}
        />
        <button type="submit" disabled={busy || !valid} className={primary}>
          تسجيل الوصول
        </button>
      </form>
    </article>
  );
}

function RecentArrivals({ arrivals }: { arrivals: ArrivalView[] }) {
  if (arrivals.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-base font-black text-neutral-900">آخر القطع الواصلة</h2>
      <ul className="divide-y rounded-2xl border border-neutral-200 bg-white">
        {arrivals.map((arrival) => (
          <li key={arrival.id} className="space-y-0.5 p-3 text-sm text-neutral-600">
            <p className="font-bold text-neutral-900">
              {arrival.name} {arrival.size ? `· ${arrival.size}` : ''} ×{arrival.quantity}
            </p>
            <p>
              {formatDay(arrival.createdAt)} · {arrival.source === 'freed' ? 'من طلب ملغي أو مسترجع' : arrival.createdByName}
              {arrival.allocations.length > 0 && ` · خُصصت: ${arrival.allocations.map((entry) => `#${entry.orderNumber ?? entry.orderId}`).join('، ')}`}
            </p>
            {arrival.remaining > 0 && arrival.source === 'arrival' && (
              <p className="font-bold text-amber-800">زاد {arrival.remaining}: أضفه إلى مخزون سلة من صفحة الجرد</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
