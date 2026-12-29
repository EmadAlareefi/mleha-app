'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ShelfTask } from '@/app/lib/shortages/service';
import { ItemRow, SingleItem, ZoomedImage } from './OrderView';

const POLL_MS = 15_000;
// Without a limit, one hung request would leave the buttons disabled.
const REQUEST_TIMEOUT_MS = 30_000;

async function post(url: string, body: object) {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new Error('تعذر الاتصال. تحقق من الشبكة وحاول مرة أخرى');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) {
    throw Object.assign(new Error(data?.message || data?.error?.message || 'تعذر تنفيذ العملية، أعد المحاولة'), { stale: Boolean(data?.stale) });
  }
  return data;
}

/**
 * Full screen after a packer reports missing pieces: print the order's label,
 * put what was found on the incomplete-orders shelf, tap done. Also hands out
 * "return to location" tasks for cancelled orders, between two orders.
 */
export function IncompleteShelf({
  trigger,
  free,
  block,
  refresh,
}: {
  /** Changes when a new task is likely, to ask at once. */
  trigger: string;
  /** The packer is between orders, so a task nobody holds may be handed out. */
  free: boolean;
  block: (blocked: boolean) => void;
  refresh: () => Promise<void>;
}) {
  const [task, setTask] = useState<ShelfTask | null>(null);
  const [printed, setPrinted] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState<string | null>(null);
  const working = useRef(false);
  const visible = task !== null;

  useEffect(() => block(visible), [block, visible]);

  useEffect(() => {
    if (visible) return;
    let alive = true;
    const poll = async () => {
      if (working.current) return;
      try {
        const data = await post('/api/order-prep/v2/shelf', { action: 'poll', claim: free });
        if (alive && data.task) {
          setError('');
          setTask(data.task);
        }
      } catch {
        // The next check is seconds away.
      }
    };
    void poll();
    const timer = window.setInterval(poll, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [free, trigger, visible]);

  const run = useCallback(async (work: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'تعذر تنفيذ العملية، أعد المحاولة');
      if ((failure as { stale?: boolean })?.stale) setTask(null);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }, []);

  if (!task) return null;
  const restock = task.kind === 'restock';
  const ready = restock || printed === task.id;

  const print = () =>
    run(async () => {
      await post('/api/order-prep/print-order-number', {
        orderId: task.orderId,
        orderNumber: task.orderNumber,
        printDate: new Date().toISOString(),
      });
      setPrinted(task.id);
    });
  const done = () =>
    run(async () => {
      const data = await post('/api/order-prep/v2/shelf', { action: 'done', id: task.id });
      setTask(data.task ?? null);
      await refresh();
    });

  return (
    <div dir="rtl" className="fixed inset-0 z-[110] overflow-auto bg-violet-50 p-5 text-slate-950">
      <div className="mx-auto max-w-xl space-y-5 pb-48">
        <h1 className="text-2xl font-bold">
          {restock ? 'إعادة قطع طلب ملغي' : 'طلب غير مكتمل'} #{task.orderNumber}
        </h1>
        <p className="text-xl font-bold">
          {restock
            ? 'خذ القطع من رف غير المكتمل وأعدها إلى مواقعها'
            : ready
              ? 'ألصق الملصق على القطع وضعها على رف غير المكتمل ثم اضغط «تم الحجز»'
              : 'لا تشحن الطلب. اطبع ملصق الطلب وضعه على القطع المتوفرة'}
        </p>
        {task.items.length === 1 ? (
          <SingleItem item={task.items[0]} progress={undefined} onZoom={setZoom} />
        ) : (
          task.items.map((item) => <ItemRow key={item.key} item={item} checked={0} scanned={false} onZoom={setZoom} hideCount />)
        )}
        {error && (
          <p role="alert" className="font-bold text-red-800">
            {error}
          </p>
        )}
      </div>
      <fieldset disabled={busy} className="fixed inset-x-0 bottom-0 z-10 border-t bg-white p-3 pb-[max(env(safe-area-inset-bottom),12px)]">
        <div className="mx-auto max-w-xl space-y-2">
          {!restock && (
            <button type="button" onClick={() => void (ready ? print() : setPrinted(task.id))} className="block w-full p-2 text-center font-bold underline disabled:opacity-50">
              {ready ? 'إعادة طباعة الملصق' : 'الطابعة لا تعمل؟ اكتب رقم الطلب يدوياً وأكمل'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void (ready ? done() : print())}
            className="h-16 w-full rounded-2xl bg-emerald-600 text-lg font-bold text-white disabled:opacity-50"
          >
            {busy ? 'جاري الحفظ…' : restock ? 'تمت إعادة القطع' : ready ? 'تم الحجز' : 'طباعة ملصق الطلب'}
          </button>
        </div>
      </fieldset>
      {zoom && <ZoomedImage url={zoom} onClose={() => setZoom(null)} />}
    </div>
  );
}
