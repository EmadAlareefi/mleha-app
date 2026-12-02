'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCcw, Search } from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { formatAgeAr } from '@/app/lib/order-prep/riyadh-time';
import type { InternationalOrderRow, Stage } from '@/app/lib/international-orders/service';

type Filter = 'attention' | 'all' | 'sent' | 'held';

const wasSent = (o: InternationalOrderRow) => Boolean(o.shippingInfo?.sentAt);

const REFRESH_MS = 60_000;

const STAGE: Record<Stage, { label: string; className: string }> = {
  new: { label: 'لم يبدأ تجهيزه', className: 'bg-sky-50 text-sky-700' },
  preparing: { label: 'قيد التجهيز', className: 'bg-amber-50 text-amber-700' },
  prepared: { label: 'تم التجهيز', className: 'bg-emerald-50 text-emerald-700' },
  label_ready: { label: 'البوليصة جاهزة', className: 'bg-violet-50 text-violet-700' },
  other: { label: 'أُعيد للتجهيز', className: 'bg-neutral-100 text-neutral-600' },
};

const MISSING: Record<string, string> = { name: 'الاسم غير ثلاثي', district: 'الحي ناقص', street: 'الشارع ناقص' };

const SHIPPING_INFO: Record<string, string> = {
  pending: 'أُرسل للعميلة رابط استكمال البيانات',
  applying: 'بيانات العميلة قيد التحديث في سلة',
  failed: 'فشل تحديث بيانات العميلة في سلة',
  awaiting_payment: 'بانتظار دفع فرق الشحن',
  applied: 'استكملت العميلة البيانات',
  released: 'أُطلق بدون استكمال',
  cancelled: 'ملغي',
};

const ageOf = (iso: string | null) => (iso ? formatAgeAr(Math.max(0, Date.now() - Date.parse(iso))) : '—');

function Field({ label, value, warn, ltr }: { label: string; value: string; warn?: boolean; ltr?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-neutral-500">{label}</div>
      <div
        className={`break-words text-sm ${warn ? 'font-semibold text-rose-700' : value ? 'text-neutral-900' : 'text-neutral-400'}`}
        dir={ltr ? 'ltr' : undefined}
        style={ltr ? { textAlign: 'right' } : undefined}
      >
        {value || '—'}
      </div>
    </div>
  );
}

export default function InternationalOrdersClient() {
  const { toast } = useToast();
  const [orders, setOrders] = useState<InternationalOrderRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('attention');
  const [query, setQuery] = useState('');
  const [holding, setHolding] = useState<InternationalOrderRow | null>(null);
  const [reason, setReason] = useState('');
  const [releasing, setReleasing] = useState<InternationalOrderRow | null>(null);
  const [messaging, setMessaging] = useState<InternationalOrderRow | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/international-orders', { cache: 'no-store' });
      const data = await response.json();
      if (!data.success) throw new Error(data.error || 'تعذر التحميل');
      setOrders(data.orders);
    } catch (error) {
      toast({ title: 'تعذر التحميل', description: error instanceof Error ? error.message : '', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  async function post(body: Record<string, unknown>, key: string, done: string) {
    setBusy(key);
    try {
      const response = await fetch('/api/international-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!data.success) throw new Error(data.error || 'لم يتم');
      toast({ title: done });
      await load();
    } catch (error) {
      toast({ title: 'لم يتم', description: error instanceof Error ? error.message : '', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  }

  const counts = useMemo(() => {
    const list = orders ?? [];
    return {
      attention: list.filter((o) => o.missing.length > 0 && !o.hold).length,
      all: list.length,
      sent: list.filter(wasSent).length,
      held: list.filter((o) => o.hold).length,
    };
  }, [orders]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (orders ?? [])
      .filter((o) =>
        filter === 'held' ? o.hold : filter === 'sent' ? wasSent(o) : filter === 'attention' ? o.missing.length > 0 && !o.hold : true,
      )
      .filter((o) =>
        !q
          ? true
          : [o.orderNumber, o.orderId, o.receiverName, o.customerName, o.receiverPhone, o.customerPhone, o.country, o.city]
              .join(' ')
              .toLowerCase()
              .includes(q),
      );
  }, [orders, filter, query]);

  if (loading && !orders) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-neutral-400" />
      </div>
    );
  }

  const tabs: Array<{ key: Filter; label: string }> = [
    { key: 'attention', label: `بيانات ناقصة (${counts.attention})` },
    { key: 'all', label: `الكل (${counts.all})` },
    { key: 'sent', label: `أُرسلت لها الرسالة (${counts.sent})` },
    { key: 'held', label: `موقوفة (${counts.held})` },
  ];

  return (
    <div className="space-y-4">
      <p className="rounded-xl bg-sky-50 px-4 py-3 text-sm text-sky-900">
        راجعي اسم المستلم والعنوان ورقم الجوال. إذا وجدتِ خطأ اضغطي «إيقاف الطلب»: لن يُسلَّم لمجهز ولن تُطبع بوليصته حتى
        تزيلي الإيقاف. الطلبات التي لا تُوقف تكمل في المستودع تلقائيًا.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setFilter(tab.key)}
            className={`rounded-full px-4 py-1.5 text-sm ${
              filter === tab.key ? 'bg-neutral-900 text-white' : 'border border-neutral-300 bg-white text-neutral-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
        <div className="relative ms-auto">
          <Search className="pointer-events-none absolute end-3 top-2.5 h-4 w-4 text-neutral-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="رقم الطلب، الاسم، الجوال، الدولة"
            className="w-64 rounded-lg border border-neutral-300 py-2 pe-9 ps-3 text-sm"
          />
        </div>
        <button type="button" onClick={load} className="text-neutral-500" aria-label="تحديث">
          <RefreshCcw className="h-4 w-4" />
        </button>
      </div>

      {visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-neutral-400">لا توجد طلبات</p>
      ) : (
        visible.map((o) => {
          const stage = STAGE[o.stage];
          const nameWarn = o.missing.includes('name');
          return (
            <div
              key={o.orderId}
              className={`rounded-xl border bg-white p-4 ${o.hold ? 'border-rose-300' : 'border-neutral-200'}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">#{o.orderNumber}</span>
                  <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs" dir="ltr">
                    {o.countryCode || o.country}
                  </span>
                  <span className="text-xs text-neutral-500">منذ {ageOf(o.placedAt)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-3 py-1 text-xs ${stage.className}`}>
                    {stage.label}
                    {o.packerName && o.stage === 'preparing' ? ` · ${o.packerName}` : ''}
                  </span>
                  {wasSent(o) ? (
                    <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs text-emerald-700">✓ أُرسلت رسالة الاستكمال</span>
                  ) : null}
                  {o.hold ? <span className="rounded-full bg-rose-100 px-3 py-1 text-xs text-rose-700">موقوف</span> : null}
                </div>
              </div>

              {o.missing.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  {o.missing.map((m) => (
                    <span key={m} className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-800">
                      {MISSING[m] ?? m}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                <Field label="اسم المستلم" value={o.receiverName} warn={nameWarn} />
                <Field label="جوال المستلم" value={o.receiverPhone} ltr />
                <Field label="العميلة" value={o.customerName} />
                <Field label="جوال العميلة" value={o.customerPhone} ltr />
                <Field label="الدولة" value={o.country} />
                <Field label="المدينة" value={o.city} />
                <Field label="الحي" value={o.district} warn={o.missing.includes('district')} />
                <Field label="الشارع" value={o.street} warn={o.missing.includes('street')} />
                <Field label="رقم المبنى" value={o.buildingNumber} />
                <Field label="الرمز البريدي" value={o.postalCode} ltr />
                <Field label="العنوان المختصر" value={o.shortAddress} ltr />
                <Field label="البريد" value={o.receiverEmail} ltr />
              </div>
              {o.addressLine ? (
                <div className="mt-2">
                  <Field label="العنوان كما كتبته العميلة" value={o.addressLine} />
                </div>
              ) : null}

              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-500">
                <span>شركة الشحن: {o.courier || '—'}</span>
                {o.trackingNumber ? <span dir="ltr">AWB {o.trackingNumber}</span> : null}
                <span>الدفع: {o.paymentMethod || '—'}</span>
                <span>الإجمالي: {o.total || '—'}</span>
                {o.shippingInfo ? <span>{SHIPPING_INFO[o.shippingInfo.status] ?? o.shippingInfo.status}</span> : null}
              </div>

              {o.shippingInfo?.sentAt || o.shippingInfo?.sendError ? (
                <div className="mt-2 text-xs text-neutral-600">
                  {o.shippingInfo.sentAt ? `أُرسلت رسالة الاستكمال منذ ${ageOf(o.shippingInfo.sentAt)}` : ''}
                  {o.shippingInfo.reminderSentAt ? ` · التذكير منذ ${ageOf(o.shippingInfo.reminderSentAt)}` : ''}
                  {o.shippingInfo.submittedAt ? ` · ردّت العميلة منذ ${ageOf(o.shippingInfo.submittedAt)}` : ''}
                  {o.shippingInfo.sendError ? (
                    <span className="mt-1 block rounded bg-amber-50 px-2 py-1 text-amber-800">تعذر الإرسال: {o.shippingInfo.sendError}</span>
                  ) : null}
                </div>
              ) : null}

              {o.hold ? (
                <div className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
                  {o.hold.notes || 'موقوف عن الشحن'}
                  <div className="mt-1 text-xs text-rose-600">
                    {o.hold.by ? `بواسطة ${o.hold.by} · ` : ''}منذ {ageOf(o.hold.at)}
                  </div>
                </div>
              ) : null}

              <div className="mt-3 flex flex-wrap gap-2">
                {!o.shippingInfo?.submittedAt && (!o.shippingInfo || ['pending', 'failed'].includes(o.shippingInfo.status)) ? (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setMessaging(o)}
                    className="rounded-lg border border-sky-300 px-3 py-1.5 text-sm text-sky-700 disabled:opacity-50"
                  >
                    {busy === `send:${o.orderId}` ? (
                      <Loader2 className="inline h-4 w-4 animate-spin" />
                    ) : wasSent(o) ? (
                      'إعادة ارسال رسالة اكمال البيانات'
                    ) : (
                      'ارسال رسالة اكمال البيانات للعميل'
                    )}
                  </button>
                ) : null}
                {o.hold ? (
                  o.hold.ownHold ? (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => setReleasing(o)}
                      className="rounded-lg border border-emerald-300 px-3 py-1.5 text-sm text-emerald-700 disabled:opacity-50"
                    >
                      {busy === `release:${o.orderId}` ? <Loader2 className="inline h-4 w-4 animate-spin" /> : 'إزالة الإيقاف'}
                    </button>
                  ) : (
                    <span className="text-xs text-neutral-500">موقوف من صفحة البحث عن الطلبات، ويُزال من هناك.</span>
                  )
                ) : (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => {
                      setReason('');
                      setHolding(o);
                    }}
                    className="rounded-lg border border-rose-300 px-3 py-1.5 text-sm text-rose-700 disabled:opacity-50"
                  >
                    {busy === `hold:${o.orderId}` ? <Loader2 className="inline h-4 w-4 animate-spin" /> : 'إيقاف الطلب'}
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}

      <ConfirmationDialog
        open={holding !== null}
        title={holding ? `إيقاف الطلب #${holding.orderNumber}` : ''}
        message={
          holding && holding.stage !== 'new'
            ? 'الطلب بدأ تجهيزه: سيكمل المجهز لكن لن تُطبع البوليصة ولن يُشحن حتى إزالة الإيقاف.'
            : 'لن يُسلَّم الطلب لمجهز ولن يُشحن حتى إزالة الإيقاف.'
        }
        content={
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={500}
            placeholder="ما الخطأ في البيانات؟ (مثال: الاسم ناقص، المدينة خاطئة)"
            className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
        }
        confirmLabel="إيقاف"
        cancelLabel="تراجع"
        confirmVariant="danger"
        confirmDisabled={!reason.trim()}
        onCancel={() => setHolding(null)}
        onConfirm={() => {
          if (!holding) return;
          const order = holding;
          setHolding(null);
          post({ action: 'hold', orderId: order.orderId, reason }, `hold:${order.orderId}`, 'تم إيقاف الطلب');
        }}
      />

      <ConfirmationDialog
        open={messaging !== null}
        title={messaging ? `رسالة اكمال البيانات للطلب #${messaging.orderNumber}` : ''}
        message={
          messaging && wasSent(messaging)
            ? 'أُرسلت الرسالة من قبل. ستُرسل مرة أخرى للعميلة عبر واتساب.'
            : 'ستُرسل للعميلة عبر واتساب رسالة فيها رابط لاستكمال الاسم الثلاثي والعنوان. الطلب لا يتوقف في المستودع بسببها.'
        }
        confirmLabel="ارسال"
        cancelLabel="تراجع"
        onCancel={() => setMessaging(null)}
        onConfirm={() => {
          if (!messaging) return;
          const order = messaging;
          setMessaging(null);
          post({ action: 'send_message', orderId: order.orderId }, `send:${order.orderId}`, 'أُرسلت الرسالة');
        }}
      />

      <ConfirmationDialog
        open={releasing !== null}
        title={releasing ? `إزالة إيقاف الطلب #${releasing.orderNumber}` : ''}
        message="سيعود الطلب لمساره الطبيعي في المستودع (التجهيز ثم الشحن)."
        confirmLabel="إزالة الإيقاف"
        cancelLabel="تراجع"
        onCancel={() => setReleasing(null)}
        onConfirm={() => {
          if (!releasing) return;
          const order = releasing;
          setReleasing(null);
          post({ action: 'release', orderId: order.orderId }, `release:${order.orderId}`, 'أُزيل الإيقاف');
        }}
      />
    </div>
  );
}
