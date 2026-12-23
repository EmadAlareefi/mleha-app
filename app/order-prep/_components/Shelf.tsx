'use client';
import { useState, useEffect, useRef } from 'react';
import { useBarcodeScanner } from '@/components/hooks/useBarcodeScanner';
import { ItemRow, SingleItem, ZoomedImage } from './OrderView';
import type { PrepItem, PrepAssignmentView } from '@/app/lib/order-prep/types';
const url = '/api/order-prep/v2/reservations';
// Without a limit, one hung request would leave every button disabled.
const REQUEST_TIMEOUT_MS = 30_000;
type Task = {
  orderId: string;
  number: string;
  state: string;
  items: PrepItem[];
  updatedAt: string;
  employee: string;
  reservedAt: string;
};
const labels: Record<string, string> = {
  pending: 'بانتظار الحجز',
  picking: 'جاري الحجز',
  printed: 'بانتظار الإيداع',
  stored: 'تم الحجز',
  ready: 'جاهز للاستلام',
  collected: 'تم الاستلام',
  issue: 'يحتاج تدخل',
  restock: 'بانتظار إعادة القطع',
  closed: 'مغلق',
};
async function post(body: object) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const result = await response.json().catch(() => undefined);
  if (response.ok && result !== undefined) return result;
  throw new PostError(result?.message || result?.error?.message || 'تعذر تنفيذ العملية، أعد المحاولة', !!result?.stale);
}
class PostError extends Error {
  constructor(
    message: string,
    readonly stale: boolean,
  ) {
    super(message);
  }
}
const messageOf = (e: unknown) =>
  e instanceof TypeError || (e instanceof DOMException && e.name === 'TimeoutError') ? 'تعذر الاتصال. تحقق من الشبكة وحاول مرة أخرى' : e instanceof Error ? e.message : String(e);
async function print(row: Task) {
  const response = await fetch('/api/order-prep/print-order-number', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: row.orderId, orderNumber: row.number, printDate: new Date().toISOString() }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok || !(await response.json().catch(() => null))?.success) throw Error('تعذرت الطباعة، أعد المحاولة');
}
export function ShelfBoard({ requestId, orderId }: { requestId?: string; orderId?: string }) {
  const [rows, set] = useState<Task[]>([]);
  const [query, search] = useState('');
  useEffect(() => {
    const refresh = () =>
      fetch(url + (requestId ? '?requestId=' + encodeURIComponent(requestId) : ''))
        .then(async (r) => {
          if (r.ok) set(await r.json());
        })
        .catch(() => {});
    void refresh();
    const timer = setInterval(refresh, 30000);
    return () => clearInterval(timer);
  }, [requestId]);
  function summary(r: Task) {
    return (
      <span>
        {labels[r.state]} · {r.employee} {r.reservedAt && new Date(r.reservedAt).toLocaleString('ar-SA')}
      </span>
    );
  }
  if (requestId) {
    const row = rows.find((r) => r.orderId === orderId);
    return row ? <div>رف الاستبدال · {summary(row)}</div> : null;
  }
  return (
    <details className="rounded-xl border bg-background p-3" dir="rtl">
      <summary className="cursor-pointer font-bold">
        حجوزات الاستبدال · {rows.filter((r) => r.state === 'issue').length} تحتاج تدخل
      </summary>
      <div className="my-2 flex flex-wrap gap-3">
        {Object.entries(labels).map(([key, label]) => (
          <span key={key}>
            {label} ({rows.filter((r) => r.state === key).length})
          </span>
        ))}
      </div>
      <input className="border p-2" placeholder="رقم الطلب" value={query} onChange={(e) => search(e.target.value)} />
      <div className="max-h-80 overflow-auto">
        {rows
          .filter((r) => r.number.includes(query))
          .map((r) => (
            <div key={r.orderId} className="flex flex-wrap gap-4 border-b py-3">
              #{r.number} {summary(r)}
              <button onClick={() => print(r).catch((e) => alert(e.message))}>إعادة الطباعة</button>
              {['issue', 'restock', 'picking', 'printed'].includes(r.state) && (
                <>
                  <span>
                    {r.items.map((i) => i.name + ' ' + (i.size || '') + ' ×' + i.quantity).join('، ')}
                  </span>
                  {['resume', 'reset'].map((action) => (
                    <button
                      key={action}
                      onClick={async () => {
                        if (
                          !confirm(
                            action === 'reset'
                              ? 'تأكد أن جميع القطع أعيدت للمخزون قبل إغلاق الحجز'
                              : 'تأكد من تسليم القطع وإيقاف العمل السابق قبل إعادة الإسناد',
                          )
                        )
                          return;
                        try {
                          await post({ action, orderId: r.orderId, version: r.updatedAt });
                          location.reload();
                        } catch (e) {
                          alert(messageOf(e));
                        }
                      }}
                    >
                      {action === 'reset' ? 'إغلاق بعد الإعادة' : 'إعادة الإسناد'}
                    </button>
                  ))}
                </>
              )}
            </div>
          ))}
      </div>
    </details>
  );
}

export function ShelfGate({
  view,
  turn,
  block,
  refresh,
}: {
  view: PrepAssignmentView | null;
  /**
   * The point in the packer's work where a reservation may be handed out: the
   * order that just appeared, 'idle' when there is none, null when they are busy.
   * A reservation is its own turn between two orders, so each order gets one check.
   */
  turn: string | null;
  block: (b: boolean) => void;
  refresh: () => Promise<void>;
}) {
  const [task, set] = useState<Task | null>(null);
  const [received, receive] = useState('');
  const [error, warn] = useState('');
  const [busy, wait] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const lock = useRef(false);
  const polling = useRef<Promise<void> | null>(null);
  const pollFailures = useRef(0);
  const offered = useRef<string | null>(null);
  const pickup = view?.order.shelfNumber && received !== view.assignmentId ? view : null;
  const visible = !!(task || pickup);
  useEffect(() => block(visible), [visible, block]);
  async function act(action: string, extra: { code?: string } = {}) {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    warn('');
    setReporting(false);
    try {
      // A tap during the background check waits for it instead of being dropped.
      await polling.current;
      if (action === 'printed' && task) await print(task);
      const result = await post({
        action,
        orderId: task?.orderId ?? view?.order.orderId,
        version: task?.updatedAt,
        ...extra,
      });
      if (action === 'store' || action === 'missing') await refresh();
      if (action === 'collect' && view) receive(view.assignmentId);
      else if (action !== 'missing') set(result);
    } catch (e) {
      warn(messageOf(e));
      if (e instanceof PostError && e.stale) {
        // Freed or changed elsewhere: drop this copy and load the current one.
        if (task) set(null);
        else await refresh();
      }
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      if (lock.current || polling.current || pickup || task) return;
      let finished = () => {};
      polling.current = new Promise((resolve) => (finished = resolve));
      try {
        const claim = turn !== null && (turn === 'idle' || offered.current !== turn);
        const result = await post({ action: 'poll', claim });
        if (claim) offered.current = turn;
        if (alive) {
          pollFailures.current = 0;
          set(result);
          warn('');
        }
      } catch {
        // One missed check is normal on warehouse Wi-Fi; the next is seconds away.
        pollFailures.current += 1;
        if (alive && pollFailures.current >= 3) warn('تعذر تحميل حجوزات الاستبدال');
      } finally {
        polling.current = null;
        finished();
      }
    };
    void poll();
    const id = setInterval(poll, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [turn, pickup, task]);
  const restock = task?.state === 'restock';
  const printed = task?.state === 'printed';
  // A packer who scans the shelf label anyway still collects the order.
  useBarcodeScanner({
    keyboard: !!pickup && !task,
    onScan: (value) => {
      if (pickup && !task) void act('collect', { code: value.trim() });
    },
  });
  const items = task?.items ?? pickup?.order.items ?? [];
  const main = restock
    ? { action: 'returned', label: 'تمت إعادة القطع للمخزون' }
    : printed
      ? { action: 'store', label: 'تم الحجز' }
      : task
        ? { action: 'printed', label: 'طباعة ملصق الطلب' }
        : { action: 'collect', label: 'أخذت الطلب من الرف' };
  if (!visible) return error ? <p className="bg-red-100 p-2 text-red-900">{error}</p> : null;
  return (
    <div
      dir="rtl"
      className={'fixed inset-0 z-[100] overflow-auto p-5 text-slate-950 ' + (task ? 'bg-amber-50' : 'bg-emerald-50')}
    >
      <div className="mx-auto max-w-xl space-y-5 pb-72">
        <h1 className="text-2xl font-bold">
          {restock ? 'إعادة القطع للمخزون' : task ? 'حجز طلب استبدال' : 'طلب استبدال محجوز مسبقاً'} #
          {task?.number ?? pickup?.order.shelfNumber}
        </h1>
        <p className="text-xl font-bold">
          {restock
            ? 'أعد القطع المحجوزة من رف الاستبدال إلى مواقعها'
            : task
              ? printed
                ? 'ألصق الملصق على الطلب وضعه على رف الاستبدال ثم اضغط «تم الحجز»'
                : 'لا تشحن الطلب. خذ القطع وتأكد من المقاس ثم اطبع ملصق الطلب'
              : 'القطع محجوزة وعليها ملصق بهذا الرقم. خذها من رف الاستبدال'}
        </p>
        {items.length === 1 ? (
          <SingleItem item={items[0]} progress={undefined} onZoom={setZoom} />
        ) : (
          items.map((i) => <ItemRow key={i.index} item={i} checked={0} scanned={false} onZoom={setZoom} hideCount />)
        )}
        {error && (
          <p role="alert" className="text-red-800">
            {error}
          </p>
        )}
        <fieldset disabled={busy} className="fixed inset-x-0 bottom-0 z-10 border-t bg-white p-3 pb-[max(env(safe-area-inset-bottom),12px)]">
          <div className="mx-auto max-w-xl space-y-2">
            {reporting && (
              <p className="text-center font-bold">{task ? 'إبلاغ المشرف بتعذر الحجز؟' : 'إبلاغ المشرف أن الطلب غير موجود على الرف؟'}</p>
            )}
            {printed && !reporting && (
              <button onClick={() => void act('printed')} className="block w-full p-2 text-center font-bold underline disabled:opacity-50">
                إعادة طباعة الملصق
              </button>
            )}
            <div className="flex gap-2 [&_button]:h-16 [&_button]:rounded-2xl [&_button]:font-bold [&_button]:disabled:opacity-50">
              {!restock && (
                <button onClick={() => setReporting(!reporting)} className="w-[30%] border-2 border-amber-500 bg-amber-50 text-sm text-amber-900">
                  {reporting ? 'رجوع' : task ? 'تعذر الحجز' : 'الطلب غير موجود'}
                </button>
              )}
              {reporting ? (
                <button onClick={() => void act(task ? 'issue' : 'missing')} className="flex-1 bg-red-700 text-lg text-white">
                  نعم، أبلغ المشرف
                </button>
              ) : (
                <button onClick={() => void act(main.action)} className="flex-1 bg-emerald-600 text-lg text-white">
                  {busy ? 'جاري الحفظ…' : main.label}
                </button>
              )}
            </div>
          </div>
        </fieldset>
        {zoom && <ZoomedImage url={zoom} onClose={() => setZoom(null)} />}
      </div>
    </div>
  );
}
