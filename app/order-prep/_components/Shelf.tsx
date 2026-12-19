'use client';
import { useState, useEffect, useRef } from 'react';
import { useBarcodeScanner } from '@/components/hooks/useBarcodeScanner';
import { ScannerPanel } from './ScannerPanel';
import type { PrepItem, PrepAssignmentView } from '@/app/lib/order-prep/types';
const url = '/api/order-prep/v2/reservations';
type Task = {
  orderId: string;
  number: string;
  state: string;
  items: PrepItem[];
  checks: Record<number, number>;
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
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.message || 'تعذر تنفيذ العملية');
  return result;
}
async function print(row: Task) {
  const response = await fetch('/api/order-prep/print-order-number', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: row.orderId, orderNumber: row.number }),
  });
  if (!response.ok || !(await response.json()).success) throw Error('تعذرت الطباعة، أعد المحاولة');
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
                    {r.items
                      .map((i) => i.name + ' ' + (i.size || '') + ' ' + (r.checks[i.index] || 0) + '/' + i.quantity)
                      .join('، ')}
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
                          alert(String(e));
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
  claim,
  block,
  refresh,
}: {
  view: PrepAssignmentView | null;
  claim: boolean;
  block: (b: boolean) => void;
  refresh: () => Promise<void>;
}) {
  const [task, set] = useState<Task | null>(null);
  const [received, receive] = useState('');
  const [error, warn] = useState('');
  const [busy, wait] = useState(false);
  const lock = useRef(false);
  const pickup = view?.order.shelfNumber && received !== view.assignmentId ? view : null;
  const visible = !!(task || pickup);
  useEffect(() => block(visible), [visible, block]);
  async function act(action: string, code?: string) {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    warn('');
    try {
      if (action === 'printed' && task) await print(task);
      const result = await post({
        action,
        orderId: task?.orderId ?? view?.order.orderId,
        version: task?.updatedAt,
        code,
      });
      if (action === 'store') await refresh();
      if (action === 'collect' && view) receive(view.assignmentId);
      else if (action === 'missing') warn('تم إبلاغ المشرف، انتظر حل المشكلة ثم حدّث الصفحة');
      else set(result);
    } catch (e) {
      warn(String(e));
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      if (lock.current || pickup || task) return;
      lock.current = true;
      try {
        const result = await post({ action: 'poll', claim });
        if (alive) {
          set(result);
          warn('');
        }
      } catch {
        if (alive) warn('تعذر تحميل حجوزات الاستبدال');
      } finally {
        lock.current = false;
      }
    };
    void poll();
    const id = setInterval(poll, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [claim, pickup, task]);
  const restock = task?.state === 'restock';
  const printed = task?.state === 'printed';
  const scanner = useBarcodeScanner({
    keyboard: visible && !restock,
    onScan: (value) => {
      if (visible && !restock) void act(task ? (printed ? 'store' : 'scan') : 'collect', value.trim());
    },
  });
  const stop = scanner.stop;
  useEffect(() => {
    if (!visible) stop();
  }, [visible, stop]);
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
                ? 'ألصق الملصق وضع الطلب على رف الاستبدال ثم امسح ملصق الطلب لتأكيد الحجز'
                : 'لا تشحن الطلب. امسح كل قطعة وتأكد من المقاس ثم اطبع الملصق'
              : 'استلم الطلب من رف الاستبدال وامسح باركود ملصق الطلب'}
        </p>
        {task?.items.map((i) => (
          <div className="rounded-xl bg-white p-4 shadow" key={i.index}>
            <b>
              {i.name} · {i.size} {i.color}
            </b>
            <p>
              {i.sku} · {i.location} {i.locationNote}
            </p>
            تم مسح {task.checks[i.index] || 0} من {i.quantity}
          </div>
        ))}
        {error && (
          <p role="alert" className="text-red-800">
            {error}
          </p>
        )}
        <fieldset
          disabled={busy}
          className="flex flex-wrap gap-3 [&_button]:rounded-xl [&_button]:border [&_button]:bg-white [&_button]:p-4"
        >
          {restock ? (
            <button onClick={() => act('returned')}>تمت إعادة القطع للمخزون</button>
          ) : (
            <>
              <button onClick={() => (scanner.active ? scanner.stop() : void scanner.start())}>الكاميرا</button>
              {task && task.items.every((i) => task.checks[i.index] >= i.quantity) && (
                <button onClick={() => act('printed')}>{printed ? 'إعادة الطباعة' : 'طباعة ملصق الطلب'}</button>
              )}
              <button
                onClick={() => {
                  if (confirm('إبلاغ المشرف بالمشكلة؟')) void act(task ? 'issue' : 'missing');
                }}
              >
                {task ? 'تعذر الحجز' : 'الطلب غير موجود'}
              </button>
            </>
          )}
          <button onClick={() => location.reload()}>تحديث</button>
        </fieldset>
        <ScannerPanel active={scanner.active} videoRef={scanner.videoRef} onClose={scanner.stop} />
      </div>
    </div>
  );
}
