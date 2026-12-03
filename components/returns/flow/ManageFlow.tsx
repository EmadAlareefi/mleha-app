'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CatalogProduct, CatalogProductSummary, CatalogSku } from '@/app/lib/returns/exchange-catalog';
import { AltSheet } from './AltSheet';
import { buildPieceViews, itemOptionValueIds, orderCurrency, piecesFromOrder, type PieceView, type ReturnsOrder } from './model';
import { SkuPicker, skuName } from './SkuPicker';
import { ActionBar, Eyebrow, formatMoney, HelpButton, maskPhone, ProdRow, Sheet, STORE_URL, Thumb, whatsappLink, type BarRow } from './ui';

/**
 * Cancel or change a new order before prep starts, one piece at a time, on
 * one screen (design v2). The server re-checks everything at submit under the
 * order-prep claim lock; this screen only collects choices. A one-time code
 * sent on WhatsApp confirms the change.
 */

export interface ManageVerdicts {
  cancel: boolean;
  swap: boolean;
  items: boolean;
  reason: string | null;
}

type Action = 'cancel' | 'size' | 'product';

interface Choice {
  selected: boolean;
  action: Action;
  reason: string;
  other: string;
  /** product: the other dress picked in the sheet (before its size). */
  alt?: CatalogProductSummary;
  /** size / product: the new variant and its product. */
  product?: CatalogProduct;
  sku?: CatalogSku;
}

interface ChangeStatus {
  id: string;
  serviceNumber: string;
  kind: string;
  state: string;
  refundStatus: string;
  refundAmount: number | null;
  paymentStatus: string | null;
  paymentUrl: string | null;
  paymentExpiresAt: string | null;
  amountDelta: number | null;
}

const TYPE_NAME: Record<Action, string> = { cancel: 'إلغاء', size: 'تغيير المقاس', product: 'تغيير الفستان' };
const CANCEL_REASONS = ['غيّرت رأيي', 'وجدت سعرًا أفضل', 'طلبت بالخطأ', 'تأخر الشحن', 'سبب آخر'];
/** The server wants a reason for every piece; changes have no reason step in v2. */
const CHANGE_REASON: Record<Exclude<Action, 'cancel'>, string> = { size: 'تغيير المقاس', product: 'تغيير المنتج' };
const API = '/api/public/order-manage';
const GENERIC = 'حدث خطأ، يرجى المحاولة مرة أخرى.';

async function postJson(path: string, body: unknown) {
  const response = await fetch(`${API}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data: data as Record<string, any> };
}

const newKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().replace(/-/g, '') : `${Date.now()}${Math.random().toString(36).slice(2)}`.padEnd(20, '0');

/* ---------------- money ---------------- */

function lineUnits(order: ReturnsOrder, itemId: string) {
  return order.items.find((item) => String(item.id) === itemId)?.quantity ?? 1;
}

interface ManageCalc {
  rows: BarRow[];
  label: string;
  amount: number;
  pay: number;
  refund: number;
}

function buildManageCalc(order: ReturnsOrder, chosen: PieceView[], choices: Record<string, Choice>, wholeOrder: boolean): ManageCalc {
  if (wholeOrder) {
    const total = Number(order.amounts?.total?.amount) || 0;
    return {
      rows: [{ label: 'إجمالي الطلب المدفوع', sign: '+', value: total, note: 'يشمل رسوم الشحن، ويُسترد إلى وسيلة الدفع الأصلية' }],
      label: 'المبلغ المسترد',
      amount: total,
      pay: 0,
      refund: total,
    };
  }
  let oldValue = 0;
  let newValue = 0;
  let cancelled = 0;
  const perLine = new Map<string, number>();
  for (const view of chosen) perLine.set(view.piece.orderItemId, (perLine.get(view.piece.orderItemId) ?? 0) + 1);
  for (const view of chosen) {
    const choice = choices[view.key];
    if (choice.action === 'cancel') {
      cancelled += view.price;
      continue;
    }
    oldValue += view.price;
    if (choice.action === 'size') {
      // A one-piece line keeps its paid price when only the size changes.
      const inPlace = lineUnits(order, view.piece.orderItemId) === 1 && perLine.get(view.piece.orderItemId) === 1;
      newValue += inPlace ? view.price : choice.sku?.price ?? view.price;
    } else {
      newValue += choice.sku?.price ?? choice.alt?.price ?? 0;
    }
  }
  const rows: BarRow[] = [];
  if (cancelled > 0) rows.push({ label: 'قيمة القطع الملغاة', sign: '+', value: cancelled });
  if (oldValue > 0) {
    rows.push({ label: 'سعر القطع الحالية', sign: '+', value: oldValue }, { label: 'سعر القطع الجديدة', sign: '−', value: newValue });
  }
  const net = Math.round((newValue - oldValue - cancelled) * 100) / 100;
  const pay = Math.max(0, net);
  const refund = Math.max(0, -net);
  if (pay > 0) return { rows, label: 'ستدفعين', amount: pay, pay, refund };
  if (refund > 0) return { rows, label: 'المبلغ المسترد', amount: refund, pay, refund };
  return { rows, label: 'لا مبلغ مستحق', amount: 0, pay, refund };
}

/* ---------------- piece card ---------------- */

function PieceCard({
  view,
  choice,
  multi,
  verdicts,
  currency,
  merchantId,
  currentValueIds,
  onChange,
  onOpenAlt,
}: {
  view: PieceView;
  choice: Choice;
  multi: boolean;
  verdicts: ManageVerdicts;
  currency: string;
  merchantId: string;
  currentValueIds: string[];
  onChange: (next: Partial<Choice>) => void;
  onOpenAlt: () => void;
}) {
  const on = choice.selected;
  const types: Array<[Action, boolean]> = [
    ['cancel', verdicts.items || verdicts.cancel],
    ['size', verdicts.swap],
    ['product', verdicts.items],
  ];
  const prod = <ProdRow name={view.name} imageUrl={view.imageUrl} details={view.details} price={view.price} listPrice={view.listPrice} currency={currency} />;
  const head = multi ? (
    <button type="button" className="pick" aria-pressed={on} onClick={() => onChange({ selected: !on })}>
      <span className={`chk ${on ? 'on' : ''}`}>{on ? '✓' : ''}</span>
      {prod}
    </button>
  ) : (
    prod
  );
  if (!on) return <div className="card">{head}</div>;

  return (
    <div className="card sel">
      {head}
      <div className="hr" />
      <div className="seg">
        {types.map(([type, allowed]) => (
          <button
            key={type}
            type="button"
            className={choice.action === type ? 'on' : ''}
            disabled={!allowed}
            onClick={() => choice.action !== type && onChange({ action: type, reason: '', other: '', alt: undefined, product: undefined, sku: undefined })}
          >
            {TYPE_NAME[type]}
          </button>
        ))}
      </div>
      {choice.action === 'cancel' && (
        <>
          <label className="f">اختاري السبب</label>
          <div className="chips">
            {CANCEL_REASONS.map((reason) => (
              <button key={reason} type="button" className={choice.reason === reason ? 'on' : ''} onClick={() => onChange({ reason })}>
                {reason}
              </button>
            ))}
          </div>
          {choice.reason === 'سبب آخر' && (
            <textarea
              className="inp"
              placeholder="اكتبي السبب باختصار"
              value={choice.other}
              maxLength={500}
              aria-label="السبب"
              onChange={(event) => onChange({ other: event.target.value })}
            />
          )}
        </>
      )}
      {choice.action === 'size' && (
        <SkuPicker
          merchantId={merchantId}
          productId={view.piece.productId}
          chosenSkuId={choice.sku?.id}
          currentValueIds={currentValueIds}
          onPick={(product, sku) => onChange({ product, sku })}
        />
      )}
      {choice.action === 'product' &&
        (choice.alt ? (
          <>
            <div className="altpick">
              <Thumb src={choice.alt.imageUrl} alt={choice.alt.name} />
              <div>
                <b>{choice.alt.name}</b>
                <span className="tiny">{formatMoney(choice.sku?.price ?? choice.alt.price, choice.alt.currency || currency)}</span>
              </div>
              <button type="button" className="link" onClick={onOpenAlt}>
                تغيير
              </button>
            </div>
            <SkuPicker merchantId={merchantId} productId={choice.alt.id} label="المقاس" chosenSkuId={choice.sku?.id} onPick={(product, sku) => onChange({ product, sku })} />
          </>
        ) : (
          <button type="button" className="btn ghost" style={{ marginTop: 14 }} onClick={onOpenAlt}>
            اختيار الفستان
          </button>
        ))}
    </div>
  );
}

/* ---------------- the flow ---------------- */

export function ManageFlow({
  order,
  mobile,
  merchantId,
  verdicts,
  onBack,
}: {
  order: ReturnsOrder;
  mobile: string;
  merchantId: string;
  verdicts: ManageVerdicts;
  onBack: () => void;
}) {
  const currency = orderCurrency(order);
  const orderNumber = String(order.reference_id);
  const views = useMemo(() => buildPieceViews(order, piecesFromOrder(order)), [order]);
  const multi = views.length > 1;
  const [step, setStepState] = useState<'items' | 'result'>('items');
  const [sheet, setSheet] = useState<'confirm' | 'code' | null>(null);
  const [altFor, setAltFor] = useState<string | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const [status, setStatus] = useState<ChangeStatus | null>(null);
  const [outcome, setOutcome] = useState<Record<string, any> | null>(null);
  const keyRef = useRef<string>(newKey());

  const choiceOf = useCallback(
    (key: string): Choice =>
      choices[key] ?? {
        // One piece: selected straight away (design v2).
        selected: views.length === 1,
        action: verdicts.items || verdicts.cancel ? 'cancel' : 'size',
        reason: '',
        other: '',
      },
    [choices, verdicts, views.length],
  );
  const update = useCallback(
    (key: string) => (next: Partial<Choice>) => {
      keyRef.current = newKey();
      setError('');
      setChoices((previous) => ({ ...previous, [key]: { ...choiceOf(key), ...next } }));
    },
    [choiceOf],
  );

  const selected = views.filter((view) => choiceOf(view.key).selected);
  const all = Object.fromEntries(views.map((view) => [view.key, choiceOf(view.key)]));
  const cancels = selected.filter((view) => all[view.key].action === 'cancel');
  const allCancel = selected.length > 0 && cancels.length === selected.length;
  const wholeOrder = allCancel && selected.length === views.length;
  const calc = buildManageCalc(order, selected, all, wholeOrder);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  // Follow the change until it settles.
  const changeId = status?.id ?? (outcome?.changeId as string | undefined);
  const refresh = useCallback(async () => {
    if (!changeId) return;
    const response = await fetch(`${API}/changes/${changeId}`, { cache: 'no-store' }).catch(() => null);
    if (!response?.ok) return;
    const data = await response.json().catch(() => null);
    if (data?.change) setStatus(data.change as ChangeStatus);
  }, [changeId]);
  useEffect(() => {
    if (step !== 'result') return;
    void refresh();
    if (status && !['awaiting_payment', 'applying', 'held'].includes(status.state)) return;
    const timer = setInterval(refresh, 10_000);
    return () => clearInterval(timer);
  }, [step, refresh, status]);

  /* ---- validation: the first thing missing, as the button text ---- */
  const missing = (): string => {
    if (!selected.length) return 'حددي قطعة للمتابعة';
    for (const view of selected) {
      const choice = all[view.key];
      if (choice.action === 'cancel') {
        if (!choice.reason) return 'اختاري السبب';
        if (choice.reason === 'سبب آخر' && !choice.other.trim()) return 'اكتبي السبب';
      }
      if (choice.action === 'product' && !choice.alt) return 'اختاري الفستان الجديد';
      if (choice.action !== 'cancel' && !choice.sku) return 'اختاري المقاس';
    }
    if (!verdicts.items && !wholeOrder && selected.some((view) => all[view.key].action !== 'size')) {
      return verdicts.reason || 'يمكن إلغاء الطلب كاملًا فقط';
    }
    return '';
  };
  const miss = missing();

  const sendCode = async () => {
    setBusy(true);
    setError('');
    setCodeError('');
    try {
      const result = await postJson('start', { orderNumber, mobile });
      if (result.status === 503) {
        setSheet(null);
        setError('هذه الخدمة غير متاحة حالياً.');
        return;
      }
      if (result.ok || result.data.code === 'wait') {
        setResendIn(result.ok ? 60 : Number(result.data.retryAfterSeconds) || 60);
        setCode('');
        setSheet('code');
        return;
      }
      setSheet(null);
      setError(result.data.error || GENERIC);
    } catch {
      setSheet(null);
      setError(GENERIC);
    } finally {
      setBusy(false);
    }
  };

  const proceed = () => {
    if (miss || busy) return;
    if (cancels.length) setSheet('confirm');
    else void sendCode();
  };

  const submit = async () => {
    setBusy(true);
    setCodeError('');
    try {
      const verified = await postJson('verify', { orderNumber, mobile, code });
      if (!verified.ok) {
        setCodeError(verified.data.error || 'الرمز غير صحيح.');
        return;
      }
      const pieces = selected.map((view) => {
        const choice = all[view.key];
        return {
          itemId: view.piece.orderItemId,
          action: choice.action,
          reason: choice.action === 'cancel' ? choice.reason : CHANGE_REASON[choice.action],
          note: choice.action === 'cancel' && choice.reason === 'سبب آخر' ? choice.other.trim() : undefined,
          productId: choice.action === 'product' ? choice.product?.id ?? choice.alt?.id : choice.action === 'size' ? view.piece.productId : undefined,
          optionValueIds: choice.sku?.optionValueIds,
        };
      });
      const result = await postJson('changes', { idempotencyKey: keyRef.current, pieces });
      const data = result.data;
      setSheet(null);
      if (data.status === 'denied' || data.status === 'failed' || (!result.ok && !data.changeId)) {
        setError(data.message || data.error || GENERIC);
        return;
      }
      setOutcome(data);
      setStatus(null);
      setStepState('result');
      window.scrollTo(0, 0);
    } catch {
      setCodeError(GENERIC);
    } finally {
      setBusy(false);
    }
  };

  /* ---------------- the edit screen ---------------- */
  if (step === 'items') {
    const altView = altFor ? views.find((view) => view.key === altFor) : null;
    const cta = busy ? 'جارٍ التنفيذ...' : miss || (calc.pay > 0 ? `متابعة للدفع ${formatMoney(calc.pay, currency)}` : wholeOrder ? 'إلغاء الطلب' : allCancel ? 'تأكيد الإلغاء' : 'حفظ التعديل');
    const cancelNames = cancels.map((view) => view.name).join('، ');
    return (
      <>
        <div className="pad">
          <Eyebrow orderNumber={orderNumber} />
          {multi && (
            <p className="lead" style={{ marginTop: -6 }}>
              اختاري القطع التي تريدين إلغاءها أو تعديلها.
            </p>
          )}
          {views.map((view) => (
            <PieceCard
              key={view.key}
              view={view}
              choice={all[view.key]}
              multi={multi}
              verdicts={verdicts}
              currency={currency}
              merchantId={merchantId}
              currentValueIds={itemOptionValueIds(order.items.find((item) => String(item.id) === view.piece.orderItemId))}
              onChange={update(view.key)}
              onOpenAlt={() => setAltFor(view.key)}
            />
          ))}
          {error && (
            <div className="banner err" role="alert">
              {error}
            </div>
          )}
          <div className="center">
            <button type="button" className="link" onClick={onBack}>
              الرجوع إلى البحث عن الطلب
            </button>
          </div>
        </div>

        <ActionBar
          rows={calc.rows}
          label={calc.label}
          amount={calc.amount}
          showTotal={!miss}
          currency={currency}
          cta={cta}
          disabled={Boolean(miss)}
          busy={busy && sheet === null}
          onSubmit={proceed}
          legal={calc.pay > 0 ? 'يصلك رابط دفع الفرق على واتساب، ولديك 30 دقيقة لإتمامه' : 'الإلغاء والتعديل متاحان قبل بدء تجهيز الطلب'}
        />

        {altView && (
          <AltSheet
            merchantId={merchantId}
            currency={currency}
            excludeProductId={altView.piece.productId}
            onClose={() => setAltFor(null)}
            onPick={(product) => {
              update(altView.key)({ alt: product, product: undefined, sku: undefined });
              setAltFor(null);
            }}
          />
        )}

        {sheet === 'confirm' && (
          <Sheet
            title={wholeOrder ? 'إلغاء الطلب؟' : cancels.length > 1 ? 'إلغاء القطع المحددة؟' : 'إلغاء القطعة؟'}
            lead={`${wholeOrder ? `سيُلغى الطلب ${orderNumber}.` : `${cancelNames}.`}${calc.refund > 0 ? ` يعود ${formatMoney(calc.refund, currency)} إلى وسيلة الدفع الأصلية.` : ''}`}
            onClose={() => !busy && setSheet(null)}
          >
            <button type="button" className="btn" disabled={busy} onClick={() => void sendCode()}>
              {busy && <span className="spin" />}
              {allCancel ? 'نعم، إلغاء' : 'نعم، تأكيد'}
            </button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setSheet(null)}>
              تراجع
            </button>
          </Sheet>
        )}

        {sheet === 'code' && (
          <Sheet title="تأكيد الطلب" lead={`أرسلنا رمز تحقق إلى جوالك ${maskPhone(mobile)} عبر واتساب. أدخليه لتأكيد الطلب.`} onClose={() => !busy && setSheet(null)}>
            <input
              className={`inp ${codeError ? 'err' : ''}`}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              aria-label="رمز التحقق"
              style={{ textAlign: 'center', letterSpacing: '.3em', fontSize: 22 }}
              value={code}
              onChange={(event) => {
                setCodeError('');
                setCode(event.target.value.replace(/\D/g, '').slice(0, 6));
              }}
            />
            {codeError ? <div className="err-t">{codeError}</div> : <div className="help-t">الرمز صالح لمدة 10 دقائق.</div>}
            <button type="button" className="btn" style={{ marginTop: 16 }} disabled={busy || code.length < 6} onClick={submit}>
              {busy && <span className="spin" />}
              {busy ? 'جارٍ تنفيذ طلبك...' : 'تأكيد'}
            </button>
            <button type="button" className="btn ghost" disabled={busy || resendIn > 0} onClick={() => void sendCode()}>
              {resendIn > 0 ? `إعادة إرسال الرمز بعد ${resendIn} ثانية` : 'إعادة إرسال الرمز'}
            </button>
          </Sheet>
        )}
      </>
    );
  }

  /* ---------------- result (payment, progress and outcome) ---------------- */
  const serviceNo = status?.serviceNumber ?? (outcome?.serviceNumber as string | undefined) ?? '';
  const state =
    status?.state ??
    (outcome?.status === 'awaiting_payment'
      ? 'awaiting_payment'
      : outcome?.status === 'completed'
        ? 'completed'
        : outcome?.status === 'pending_review'
          ? 'needs_staff'
          : 'applying');
  const payUrl = status?.paymentUrl ?? (outcome?.paymentUrl as string | undefined) ?? null;
  const payAmount = status?.amountDelta ?? (outcome?.amount as number | undefined) ?? calc.pay;
  const refundAmount = status?.refundAmount ?? (outcome?.refundAmount as number | undefined) ?? calc.refund;
  const whole = Boolean(outcome?.wholeOrder) || wholeOrder;
  const done = state === 'completed';
  const failed = state === 'failed';

  const title = failed
    ? 'لم يُنفذ طلبك'
    : state === 'awaiting_payment'
      ? 'بانتظار دفع الفرق'
      : state === 'needs_staff'
        ? 'تم استلام طلبك'
        : !done
          ? 'جارٍ تنفيذ طلبك'
          : whole
            ? 'تم إلغاء طلبك'
            : allCancel
              ? 'تم الإلغاء'
              : 'تم تعديل طلبك';
  const money =
    state === 'awaiting_payment' && payAmount > 0
      ? `المطلوب دفعه ${formatMoney(payAmount, currency)}`
      : done && payAmount > 0 && calc.pay > 0
        ? `تم دفع ${formatMoney(payAmount, currency)}`
        : refundAmount > 0 && !failed
          ? `يعود ${formatMoney(refundAmount, currency)} إلى وسيلة الدفع الأصلية`
          : '';

  return (
    <div className="pad">
      <div className={`ok-ic ${done ? '' : failed ? 'bad' : 'wait'}`}>{done ? '✓' : failed ? '!' : '…'}</div>
      <h1>{title}</h1>
      <p className="lead">
        طلب رقم {orderNumber}
        {serviceNo ? ` · رقم الخدمة ${serviceNo}` : ''}
        {money ? ` · ${money}` : ''}
      </p>

      {state === 'awaiting_payment' && (
        <div className="card">
          <div className="crow">
            <span>
              دفع فرق السعر
              <small>أرسلنا رابط الدفع إلى واتساب. أكمليه خلال 30 دقيقة، وإلا يبقى طلبك كما هو دون تعديل.</small>
            </span>
            <span className="v">{formatMoney(payAmount, currency)}</span>
          </div>
          {payUrl && (
            <a className="btn" href={payUrl} target="_blank" rel="noopener noreferrer" style={{ marginTop: 14 }}>
              ادفعي الآن {formatMoney(payAmount, currency)}
            </a>
          )}
        </div>
      )}
      {state === 'needs_staff' && <div className="banner">استلمنا طلبك ويتأكد منه فريق خدمة العملاء الآن، وسنتواصل معك إن لزم الأمر.</div>}
      {failed && (
        <div className="banner err">
          {status?.paymentStatus === 'expired' ? 'انتهت مهلة دفع الفرق، فبقي طلبك كما كان دون تعديل.' : 'لم نتمكن من تنفيذ طلبك، ولم يتغير شيء في الطلب.'}
        </div>
      )}
      {done && refundAmount > 0 && status?.refundStatus === 'manual' && (
        <div className="banner">يُسترد المبلغ إلى وسيلة الدفع الأصلية بعد مراجعة فريقنا.</div>
      )}

      <div className="card">
        {selected.map((view) => {
          const choice = all[view.key];
          const what =
            choice.action === 'cancel'
              ? 'ملغاة'
              : choice.action === 'size'
                ? `المقاس الجديد: ${choice.product && choice.sku ? skuName(choice.product, choice.sku) : '—'}`
                : `الفستان الجديد: ${choice.product?.name ?? choice.alt?.name ?? ''}${choice.product && choice.sku ? ` · ${skuName(choice.product, choice.sku)}` : ''}`;
          return (
            <div key={view.key} className="crow">
              <span>
                {view.name}
                <small>{what}</small>
              </span>
            </div>
          );
        })}
      </div>

      {!done && !failed && (
        <button type="button" className="btn ghost" onClick={() => void refresh()}>
          تحديث حالة الطلب
        </button>
      )}
      <a className="btn wa" href={whatsappLink(orderNumber, `بخصوص طلبي ${orderNumber}`)} target="_blank" rel="noopener noreferrer">
        متابعة عبر واتساب
      </a>
      {failed ? (
        <HelpButton orderNumber={orderNumber} label="تواصلي معنا" />
      ) : (
        <a className="btn ghost" href={STORE_URL}>
          العودة إلى المتجر
        </a>
      )}
    </div>
  );
}
