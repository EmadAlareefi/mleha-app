'use client';

import { useEffect, useState } from 'react';
import { CUSTOMER_REASONS } from '@/lib/returns/reasons';
import type { PieceType } from '@/lib/returns/pieces';
import { AltSheet } from './AltSheet';
import { SkuPicker, skuName } from './SkuPicker';
import { ActionBar, Eyebrow, formatMoney, ProdRow, Thumb, useReturnsShell } from './ui';
import { buildBarCalc, itemOptionValueIds, type ExchangeHow, type Money, type OrderItem, type PieceState, type PieceView } from './model';

const TYPE_LABEL: Record<PieceType, string> = { exchange: 'استبدال', return: 'استرجاع' };
const HOW_LABEL: Record<ExchangeHow, string> = { size: 'نفس الفستان', alt: 'فستان آخر', coupon: 'كوبون' };

/** The exchange choice actually in force: coupon only while replacements are off. */
export function effectiveHow(state: PieceState | undefined, replacementAllowed: boolean): ExchangeHow {
  return replacementAllowed ? state?.how ?? 'size' : 'coupon';
}

/** First thing still missing on a selected piece, as the button text. */
function pieceMissing(state: PieceState, replacementAllowed: boolean): string {
  if (!state.reason) return 'اختاري السبب';
  if (state.reason === 'other' && !state.other.trim()) return 'اكتبي السبب';
  if (state.ribbonRemoved === undefined) return 'أجيبي عن سؤال شريط الحماية';
  // Left out of the request (ribbon removed): nothing more to choose.
  if (state.ribbonRemoved === true) return '';
  if (state.type === 'exchange') {
    const how = effectiveHow(state, replacementAllowed);
    if (how === 'alt' && !state.alt) return 'اختاري الفستان البديل';
    if ((how === 'size' || how === 'alt') && !state.pick) return 'اختاري المقاس';
  }
  return '';
}

interface ItemsStepProps {
  orderNumber: string;
  merchantId: string;
  items: OrderItem[];
  views: PieceView[];
  states: Record<string, PieceState>;
  onPiece: (key: string, next: Partial<PieceState>) => void;
  replacementAllowed: boolean;
  money: Money;
  manualReview: boolean;
  /** One-off message, e.g. after cancelling an earlier request. */
  notice?: string | null;
  feeError?: string;
  paymentMethods: Array<{ slug: string; label: string }>;
  paymentMethod: string;
  onPaymentMethod: (slug: string) => void;
  submitting: boolean;
  error: string;
  onSubmit: () => void;
  onBack: () => void;
}

export function ItemsStep({
  orderNumber,
  merchantId,
  items,
  views,
  states,
  onPiece,
  replacementAllowed,
  money,
  manualReview,
  notice,
  feeError,
  paymentMethods,
  paymentMethod,
  onPaymentMethod,
  submitting,
  error,
  onSubmit,
  onBack,
}: ItemsStepProps) {
  const { openHelp } = useReturnsShell();
  const [altFor, setAltFor] = useState<string | null>(null);
  const eligibleViews = views.filter((view) => view.piece.allowedTypes.length > 0);
  const multi = views.length > 1;

  // One eligible piece: select it straight away (design v2).
  useEffect(() => {
    if (eligibleViews.length === 1 && !states[eligibleViews[0].key]) onPiece(eligibleViews[0].key, { selected: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligibleViews.length]);

  const selected = views.filter((view) => states[view.key]?.selected && view.piece.allowedTypes.length > 0);
  const usable = selected.filter((view) => states[view.key]?.ribbonRemoved !== true);
  const calc = buildBarCalc(money);
  const due = calc.pay > 0;
  const needsMethod = due && paymentMethods.length > 1;

  const PAY_METHOD = 'اختاري طريقة الدفع';
  let missing = '';
  if (!selected.length) missing = 'حددي قطعة للمتابعة';
  else {
    for (const view of selected) {
      missing = pieceMissing(states[view.key], replacementAllowed);
      if (missing) break;
    }
    if (!missing && !usable.length) missing = 'لا توجد قطع مؤهلة للمتابعة';
    if (!missing && feeError) missing = 'تعذر حساب الرسوم';
    if (!missing && needsMethod && !paymentMethod) missing = PAY_METHOD;
  }
  const ready = !missing;
  const cta = submitting ? 'جارٍ الإرسال...' : missing || (due ? `إرسال الطلب ودفع ${formatMoney(calc.pay, money.currency)}` : 'إرسال الطلب');

  const altView = altFor ? views.find((view) => view.key === altFor) : null;

  return (
    <>
      <div className="pad">
        <Eyebrow orderNumber={orderNumber} />
        {multi && (
          <p className="lead" style={{ marginTop: -6 }}>
            اختاري القطع التي تريدين إرجاعها أو استبدالها.
          </p>
        )}
        {notice && (
          <div className="banner" role="status">
            <b>تم الإلغاء</b>
            <p>{notice}</p>
          </div>
        )}
        {manualReview && (
          <div className="banner">
            <b>تعذر التحقق من الطلب تلقائيًا</b>
            <p>يمكنك متابعة تقديم الطلب وسيراجعه فريق خدمة العملاء يدويًا.</p>
          </div>
        )}
        {views.length === 0 && (
          <div className="card">
            <p className="lead" style={{ margin: 0 }}>
              لا توجد منتجات في هذا الطلب.
            </p>
          </div>
        )}

        {views.map((view) => (
          <PieceCard
            key={view.key}
            view={view}
            item={items.find((item) => String(item.id) === view.piece.orderItemId)}
            state={states[view.key]}
            multi={multi}
            merchantId={merchantId}
            currency={money.currency}
            replacementAllowed={replacementAllowed}
            onChange={(next) => onPiece(view.key, next)}
            onOpenAlt={() => setAltFor(view.key)}
          />
        ))}

        {feeError && (
          <div className="banner err">
            <p>{feeError}</p>
          </div>
        )}
        {error && (
          <div className="banner err" role="alert">
            <b>لم يتم إرسال الطلب</b>
            <p>{error}</p>
          </div>
        )}
        {selected.length > 0 && !usable.length && (
          <button type="button" className="btn ghost" onClick={openHelp}>
            التواصل مع خدمة العملاء
          </button>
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
        sub={calc.sub}
        amount={calc.amount}
        showTotal={ready || missing === PAY_METHOD}
        currency={money.currency}
        cta={cta}
        disabled={!ready}
        busy={submitting}
        onSubmit={onSubmit}
        legal={due ? 'يصلك رابط دفع الفرق على واتساب بعد الإرسال' : 'بإرسالك الطلب توافقين على شروط الإرجاع والاستبدال'}
        extra={
          needsMethod ? (
            <>
              <div className="f">طريقة دفع الفرق</div>
              <div className="chips">
                {paymentMethods.map((method) => (
                  <button key={method.slug} type="button" className={paymentMethod === method.slug ? 'on' : ''} onClick={() => onPaymentMethod(method.slug)}>
                    {method.label}
                  </button>
                ))}
              </div>
            </>
          ) : null
        }
      />

      {altView && (
        <AltSheet
          merchantId={merchantId}
          currency={money.currency}
          excludeProductId={altView.piece.productId}
          onClose={() => setAltFor(null)}
          onPick={(product) => {
            onPiece(altView.key, { alt: product, pick: undefined });
            setAltFor(null);
          }}
        />
      )}
    </>
  );
}

function PieceCard({
  view,
  item,
  state,
  multi,
  merchantId,
  currency,
  replacementAllowed,
  onChange,
  onOpenAlt,
}: {
  view: PieceView;
  item: OrderItem | undefined;
  state: PieceState | undefined;
  multi: boolean;
  merchantId: string;
  currency: string;
  replacementAllowed: boolean;
  onChange: (next: Partial<PieceState>) => void;
  onOpenAlt: () => void;
}) {
  const { piece } = view;
  const blocked = piece.allowedTypes.length === 0;
  const on = Boolean(state?.selected) && !blocked;
  const type = state?.type ?? piece.allowedTypes[0] ?? 'exchange';
  const reason = state?.reason ?? '';
  const limit = piece.exchangeOnlyReason || piece.returnOnlyReason;
  const how = effectiveHow(state, replacementAllowed);

  const prod = (
    <ProdRow name={view.name} imageUrl={view.imageUrl} details={view.details} price={view.price} listPrice={view.listPrice} currency={currency}>
      {blocked && <span className="pill warn">{piece.blockedReason || 'غير قابلة للإرجاع أو الاستبدال'}</span>}
    </ProdRow>
  );
  if (blocked) return <div className="card off">{prod}</div>;

  const head = multi ? (
    <button type="button" className="pick" aria-pressed={on} onClick={() => onChange({ selected: !on })}>
      <span className={`chk ${on ? 'on' : ''}`}>{on ? '✓' : ''}</span>
      {prod}
    </button>
  ) : (
    prod
  );
  if (!on || !state) return <div className="card">{head}</div>;

  const pickFrom = (productId: string, name: string, imageUrl: string | null) => ({
    productId,
    name,
    imageUrl,
  });

  return (
    <div id={`piece-${view.key}`} className="card sel">
      {head}
      <div className="hr" />
      <div className="seg">
        {(['exchange', 'return'] as PieceType[]).map((value) => (
          <button
            key={value}
            type="button"
            className={type === value ? 'on' : ''}
            disabled={!piece.allowedTypes.includes(value)}
            onClick={() => onChange({ type: value, reason: '', other: '' })}
          >
            {TYPE_LABEL[value]}
          </button>
        ))}
      </div>
      {limit && <div className="note">{limit}</div>}

      <label className="f">اختاري السبب</label>
      <div className="chips">
        {CUSTOMER_REASONS[type].map((option) => (
          <button key={option.value} type="button" className={reason === option.value ? 'on' : ''} onClick={() => onChange({ reason: option.value })}>
            {option.label}
          </button>
        ))}
      </div>
      {reason === 'other' && (
        <textarea
          className="inp"
          placeholder="اكتبي السبب باختصار"
          value={state.other}
          maxLength={500}
          aria-label="السبب"
          onChange={(event) => onChange({ other: event.target.value })}
        />
      )}

      <label className="f">هل أزلتِ شريط الحماية من الفستان؟</label>
      <div className="yn" role="radiogroup">
        <button type="button" role="radio" aria-checked={state.ribbonRemoved === false} className={state.ribbonRemoved === false ? 'on' : ''} onClick={() => onChange({ ribbonRemoved: false })}>
          لا، لم أزله
        </button>
        <button type="button" role="radio" aria-checked={state.ribbonRemoved === true} className={state.ribbonRemoved === true ? 'on' : ''} onClick={() => onChange({ ribbonRemoved: true })}>
          نعم، أزلته
        </button>
      </div>
      {state.ribbonRemoved === true ? (
        <div className="note warn">لا يُقبل الاستبدال أو الاسترجاع بعد إزالة شريط الحماية، لذلك لن تُضاف هذه القطعة للطلب.</div>
      ) : (
        <div className="note">لا يُقبل الاستبدال أو الاسترجاع في حال إزالة شريط الحماية.</div>
      )}

      {type === 'exchange' && state.ribbonRemoved !== true && (
        <>
          {replacementAllowed && (
            <>
              <label className="f">الاستبدال بـ</label>
              <div className="seg" style={{ marginTop: 0 }}>
                {(['size', 'alt', 'coupon'] as ExchangeHow[]).map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={how === value ? 'on' : ''}
                    onClick={() => how !== value && onChange({ how: value, pick: undefined, alt: value === 'alt' ? state.alt : undefined })}
                  >
                    {HOW_LABEL[value]}
                  </button>
                ))}
              </div>
            </>
          )}
          {how === 'size' && (
            <SkuPicker
              merchantId={merchantId}
              productId={piece.productId}
              chosenSkuId={state.pick?.sku.id}
              currentValueIds={itemOptionValueIds(item)}
              onPick={(product, sku) =>
                onChange({ pick: { ...pickFrom(product.id, product.name, product.imageUrl ?? view.imageUrl), sku, variantName: skuName(product, sku) } })
              }
            />
          )}
          {how === 'alt' &&
            (state.alt ? (
              <>
                <div className="altpick">
                  <Thumb src={state.alt.imageUrl} alt={state.alt.name} />
                  <div>
                    <b>{state.alt.name}</b>
                    <span className="tiny">{formatMoney(state.pick?.sku.price ?? state.alt.price, state.alt.currency || currency)}</span>
                  </div>
                  <button type="button" className="link" onClick={onOpenAlt}>
                    تغيير
                  </button>
                </div>
                <SkuPicker
                  merchantId={merchantId}
                  productId={state.alt.id}
                  label="المقاس"
                  chosenSkuId={state.pick?.sku.id}
                  onPick={(product, sku) =>
                    onChange({ pick: { ...pickFrom(product.id, product.name, product.imageUrl), sku, variantName: skuName(product, sku) } })
                  }
                />
              </>
            ) : (
              <button type="button" className="btn ghost" style={{ marginTop: 14 }} onClick={onOpenAlt}>
                اختيار الفستان
              </button>
            ))}
          {how === 'coupon' && (
            <div className="banner" style={{ margin: '14px 0 0' }}>
              يصلك كوبون بقيمة القطعة على واتساب بعد فحصها، لتستخدميه لاحقًا.
            </div>
          )}
        </>
      )}
    </div>
  );
}
