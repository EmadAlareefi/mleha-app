'use client';

import { useEffect, useState } from 'react';
import { Eyebrow, formatMoney, Sheet, STORE_URL, whatsappLink } from './ui';

// Salla issues the return waybill asynchronously, so poll until it is ready.
const TRACKING_POLL_INTERVAL_MS = 2000;
const TRACKING_MAX_WAIT_MS = 2 * 60 * 1000;

export interface CreatedReturn {
  id: string;
  orderNumber: string;
  type: 'return' | 'exchange' | 'mixed';
  status: string;
  smsaTrackingNumber?: string;
  smsaLabelDataUrl?: string | null;
  totalRefundAmount?: number;
  refundAmount?: number;
  couponAmount?: number;
  currency?: string;
  statusUrl?: string | null;
  exchangeOrder?: {
    created: boolean;
    orderNumber?: string;
    amountDue?: number;
    paymentUrl?: string | null;
    leftover?: number;
    fellBackToCoupon?: boolean;
    /** The payment link went out on WhatsApp. */
    paymentLinkSent?: boolean;
  } | null;
  createdAt: string;
}

/** One line per piece on the confirmation card. */
export interface DoneLine {
  key: string;
  name: string;
  what: string;
}

/* ---------------- confirmation ---------------- */

export function DoneStep({
  request,
  lines,
  onCancel,
  onStartOver,
}: {
  request: CreatedReturn;
  lines: DoneLine[];
  /** Cancels the request (the customer changed their mind); throws with a message on failure. */
  onCancel?: () => Promise<void>;
  onStartOver?: () => void;
}) {
  const [trackingNumber, setTrackingNumber] = useState(request.smsaTrackingNumber);
  const [waiting, setWaiting] = useState(!request.smsaTrackingNumber);
  const [timedOut, setTimedOut] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [cancelled, setCancelled] = useState(false);

  // Same rule as the server: before review ends and with no replacement order.
  const cancellable = Boolean(onCancel) && ['pending_review', 'approved'].includes(request.status) && !request.exchangeOrder?.created;
  const kind = request.type === 'exchange' ? 'الاستبدال' : request.type === 'return' ? 'الاسترجاع' : 'الاستبدال والاسترجاع';

  const cancel = async () => {
    if (!onCancel) return;
    setCancelling(true);
    setCancelError('');
    try {
      await onCancel();
      setCancelled(true);
      setWaiting(false);
      setConfirmCancel(false);
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : 'تعذر إلغاء الطلب');
    } finally {
      setCancelling(false);
    }
  };

  useEffect(() => {
    if (!waiting) return;
    let cancelled = false;
    const startedAt = Date.now();
    const poll = async () => {
      try {
        const response = await fetch(`/api/returns/tracking-status?returnRequestId=${encodeURIComponent(request.id)}`);
        if (!response.ok) return;
        const data = await response.json();
        if (!cancelled && data?.ready && data.trackingNumber) {
          setTrackingNumber(data.trackingNumber);
          setWaiting(false);
        } else if (!cancelled && data?.stuck) {
          // Late: say so plainly; the status page keeps checking.
          setTimedOut(true);
          setWaiting(false);
        }
      } catch {
        // Transient error — keep polling.
      }
    };
    void poll();
    const interval = setInterval(() => {
      if (Date.now() - startedAt >= TRACKING_MAX_WAIT_MS) {
        if (!cancelled) {
          setTimedOut(true);
          setWaiting(false);
        }
        return;
      }
      void poll();
    }, TRACKING_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [waiting, request.id]);

  if (cancelled) {
    return (
      <div className="pad">
        <Eyebrow orderNumber={request.orderNumber} />
        <h1>تم إلغاء طلبك</h1>
        <p className="lead">أُلغي طلب {kind} ولن يتواصل معكِ مندوب الشحن. لا تحتاجين إلى إرسال القطعة. يمكنك تقديم طلب جديد ما دامت المهلة سارية.</p>
        {onStartOver && (
          <button type="button" className="btn" onClick={onStartOver}>
            تقديم طلب جديد
          </button>
        )}
        <a className={`btn ${onStartOver ? 'ghost' : ''}`} href={STORE_URL}>
          العودة إلى المتجر
        </a>
      </div>
    );
  }

  const currency = request.currency;
  const refund = request.refundAmount ?? (request.type === 'return' ? request.totalRefundAmount : undefined);
  const exchangeOrder = request.exchangeOrder;
  const coupon = exchangeOrder?.created ? Number(exchangeOrder.leftover) || 0 : Number(request.couponAmount) || 0;
  const payUrl = exchangeOrder?.created ? exchangeOrder.paymentUrl : null;
  const due = Number(exchangeOrder?.amountDue) || 0;

  const money: string[] = [];
  if (Number(refund) > 0) money.push(`المتوقع استرداده ${formatMoney(refund, currency)} بعد الفحص`);
  if (coupon > 0) money.push(`كوبون ${formatMoney(coupon, currency)} يصلك على واتساب بعد الفحص`);

  return (
    <div className="pad">
      <div className="ok-ic">✓</div>
      <h1>تم استلام طلبك</h1>
      <p className="lead">
        طلب رقم {request.orderNumber}
        {money.length ? ` · ${money.join(' · ')}` : ''}
      </p>

      {payUrl && due > 0 && (
        <div className="card">
          <div className="crow">
            <span>
              دفع فرق السعر
              <small>
                {exchangeOrder?.paymentLinkSent ? 'أرسلنا رابط الدفع إلى واتساب. ' : ''}
                أكملي الدفع لتأكيد الفستان البديل، وإلا يتحول رصيدك إلى كوبون.
              </small>
            </span>
            <span className="v">{formatMoney(due, currency)}</span>
          </div>
          <a className="btn" href={payUrl} target="_blank" rel="noopener noreferrer" style={{ marginTop: 14 }}>
            ادفعي الآن {formatMoney(due, currency)}
          </a>
        </div>
      )}

      {lines.length > 0 && (
        <div className="card">
          {lines.map((line) => (
            <div key={line.key} className="crow">
              <span>
                {line.name}
                <small>{line.what}</small>
              </span>
            </div>
          ))}
          {exchangeOrder?.created && exchangeOrder.orderNumber && (
            <div className="crow">
              <span>
                طلب الفستان البديل
                <small>يُشحن لكِ بعد استلام شركة الشحن لقطعتك</small>
              </span>
              <span className="v">#{exchangeOrder.orderNumber}</span>
            </div>
          )}
        </div>
      )}
      {exchangeOrder?.fellBackToCoupon && (
        <div className="banner">تعذر تجهيز طلب الفستان البديل الآن، لذلك سيصلك رصيد الاستبدال ككوبون على واتساب بعد وصول القطع وفحصها.</div>
      )}

      {trackingNumber ? (
        <div className="banner">
          <b>صدرت بوليصة الإرجاع</b>
          رقم البوليصة <bdi dir="ltr">{trackingNumber}</bdi>. أبقي شريط الحماية في مكانه، وغلفي القطعة بإحكام وسلميها لمندوب الشحن. سيتواصل معكِ خلال يومين، وإن لم يتواصل
          سلميها لأقرب فرع خلال 3 أيام.
        </div>
      ) : timedOut ? (
        <div className="banner" role="status">
          تأخر إصدار بوليصة الإرجاع من شركة الشحن. طلبك محفوظ، وسنرسل لكِ رقم التتبع على واتساب فور إصداره. لا ترسلي القطعة قبل وصوله، وحتى ذلك الحين أبقي شريط
          الحماية وغلفي القطعة بإحكام.
        </div>
      ) : (
        <div className="banner">
          <span className="spin" /> جارٍ إصدار بوليصة الإرجاع... أبقي شريط الحماية وغلفي القطعة بإحكام.
        </div>
      )}
      <div className="tiny" style={{ margin: '-4px 4px 14px' }}>
        في حال التأخر عن تسليم الشحنة يُلغى طلب {kind}.
      </div>

      {request.smsaLabelDataUrl && (
        <>
          <div className="tiny" style={{ margin: '0 4px 8px' }}>
            ملصق شحنة الإرجاع (اختياري): اطبعيه وضعيه على الطرد قبل التسليم.
          </div>
          <iframe title="ملصق شحنة الإرجاع" src={request.smsaLabelDataUrl} className="label-frame" />
          <a className="btn ghost" href={request.smsaLabelDataUrl} download={`return-label-${trackingNumber || request.orderNumber}.pdf`}>
            تحميل الملصق
          </a>
        </>
      )}

      {request.statusUrl && (
        <a className="btn" href={request.statusUrl}>
          متابعة حالة الطلب
        </a>
      )}
      <a className="btn wa" href={whatsappLink(request.orderNumber, `بخصوص طلب الإرجاع أو الاستبدال لطلبي رقم ${request.orderNumber}`)} target="_blank" rel="noopener noreferrer">
        متابعة عبر واتساب
      </a>
      {cancellable && (
        <div className="center">
          <button type="button" className="link" onClick={() => setConfirmCancel(true)}>
            إلغاء الطلب
          </button>
        </div>
      )}
      <div className="tiny center" style={{ marginTop: 10 }}>
        رقم المرجع عند التواصل معنا: <bdi dir="ltr">{request.id}</bdi>
      </div>

      {confirmCancel && (
        <Sheet title={`إلغاء طلب ${kind}؟`} lead="سيُلغى الطلب ولن تُعاد القطعة. يمكنك تقديم طلب جديد ما دامت المهلة سارية." onClose={() => !cancelling && setConfirmCancel(false)}>
          {cancelError && (
            <div className="banner err" role="alert">
              {cancelError}
            </div>
          )}
          <button type="button" className="btn" disabled={cancelling} onClick={cancel}>
            {cancelling && <span className="spin" />}
            نعم، إلغاء الطلب
          </button>
          <button type="button" className="btn ghost" disabled={cancelling} onClick={() => setConfirmCancel(false)}>
            تراجع
          </button>
        </Sheet>
      )}
    </div>
  );
}
