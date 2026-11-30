'use client';

import Image from 'next/image';
import { useState, type FormEvent } from 'react';
import type { PublicTrackedOrder, TrackBy } from '@/app/lib/order-tracking/service';

const STORE_URL = 'https://mleha.com/ar';
const LOGO_URL =
  'https://cdn.salla.sa/cdn-cgi/image/fit=scale-down,width=400,height=400,onerror=redirect,format=auto/AzEboQ/fvTE4nMRp8E2TspQVyR6HYuaRnDIsiEelEnlruyT.png';
const SUPPORT_WHATSAPP = '966531349631';

const STORE_LINKS = [
  { label: 'من نحن', href: `${STORE_URL}/redirect/pages/867188649` },
  { label: 'معلومات الشحن', href: `${STORE_URL}/redirect/pages/692100276` },
  { label: 'سياسة الاستبدال والاسترجاع', href: `${STORE_URL}/redirect/pages/1302158389` },
  { label: 'سياسة الأمان والخصوصية', href: `${STORE_URL}/redirect/pages/228417194` },
  { label: 'اتصل بنا', href: `${STORE_URL}/redirect/pages/1537524623` },
];

const TABS: Array<{ key: TrackBy; label: string }> = [
  { key: 'order', label: 'رقم الطلب' },
  { key: 'awb', label: 'رقم الشحنة' },
  { key: 'phone', label: 'رقم الجوال' },
];

function whatsappLink(orderNumber?: string | null) {
  const text = orderNumber ? `مرحبًا، أحتاج مساعدة بخصوص طلبي رقم ${orderNumber}` : 'مرحبًا، أحتاج مساعدة بخصوص تتبّع طلبي';
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`;
}

const dateFormat = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  timeZone: 'Asia/Riyadh',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const dateTimeFormat = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  timeZone: 'Asia/Riyadh',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

function formatDate(iso: string | null, withTime = false) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return (withTime ? dateTimeFormat : dateFormat).format(date);
}

function StoreHeader() {
  return (
    <header className="tk-header">
      <div className="tk-header-in">
        <a href={STORE_URL} className="tk-logo" aria-label="مليحة - الصفحة الرئيسية">
          <Image src={LOGO_URL} alt="مليحة" width={120} height={36} priority style={{ width: 'auto', height: 36 }} />
        </a>
        <nav className="tk-nav" aria-label="روابط المتجر">
          <a href={STORE_URL}>المتجر</a>
          <a href="/returns">الإرجاع والاستبدال</a>
          <a href={whatsappLink()} target="_blank" rel="noopener noreferrer">
            تواصلي معنا
          </a>
        </nav>
      </div>
    </header>
  );
}

function StoreFooter() {
  return (
    <footer className="tk-footer">
      <div className="tk-footer-in">
        <a href={STORE_URL} className="tk-footer-logo" aria-label="مليحة">
          <Image src={LOGO_URL} alt="مليحة" width={120} height={40} style={{ width: 'auto', height: 40 }} />
        </a>
        <ul className="tk-footer-links">
          {STORE_LINKS.map((link) => (
            <li key={link.href}>
              <a href={link.href}>{link.label}</a>
            </li>
          ))}
        </ul>
        <p className="tk-copy">© {new Date().getFullYear()} مليحة. جميع الحقوق محفوظة.</p>
      </div>
    </footer>
  );
}

function Steps({ order }: { order: PublicTrackedOrder }) {
  if (!order.steps) return null;
  return (
    <ol className="tk-steps" aria-label="مراحل الطلب">
      {order.steps.map((step, index) => (
        <li key={step.key} className={`tk-step ${step.state}`} aria-current={step.state === 'current' ? 'step' : undefined}>
          <span className="tk-step-dot" aria-hidden="true">
            {step.state === 'done' ? '✓' : index + 1}
          </span>
          <span className="tk-step-label">{step.label}</span>
        </li>
      ))}
    </ol>
  );
}

function OrderCard({ order, showHeading }: { order: PublicTrackedOrder; showHeading: boolean }) {
  const [copied, setCopied] = useState(false);
  const placed = formatDate(order.placedAt);
  const updated = formatDate(order.updatedAt, true);
  const tone = order.stage === 'cancelled' ? 'bad' : order.stage === 'delivered' ? 'good' : order.stage.startsWith('return') ? 'muted' : 'brand';

  const copyAwb = async () => {
    if (!order.carrier?.trackingNumber) return;
    try {
      await navigator.clipboard.writeText(order.carrier.trackingNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked: the number stays visible to copy by hand.
    }
  };

  return (
    <article className="tk-card tk-order">
      {showHeading ? (
        <div className="tk-order-top">
          <span className="tk-order-title">{order.orderNumber ? `طلب رقم ${order.orderNumber}` : placed ? `طلب بتاريخ ${placed}` : 'طلبك'}</span>
          {order.piecesCount ? <span className="tk-pill">{order.piecesCount} {order.piecesCount === 1 ? 'قطعة' : order.piecesCount === 2 ? 'قطعتان' : order.piecesCount <= 10 ? 'قطع' : 'قطعة'}</span> : null}
        </div>
      ) : null}

      <div className={`tk-status ${tone}`}>
        <strong>{order.stageLabel}</strong>
        <p>{order.stageHint}</p>
      </div>

      <Steps order={order} />

      <dl className="tk-facts">
        {order.orderNumber ? (
          <div>
            <dt>رقم الطلب</dt>
            <dd>{order.orderNumber}</dd>
          </div>
        ) : null}
        {placed ? (
          <div>
            <dt>تاريخ الطلب</dt>
            <dd>{placed}</dd>
          </div>
        ) : null}
        {order.carrier ? (
          <div>
            <dt>شركة الشحن</dt>
            <dd>{order.carrier.name}</dd>
          </div>
        ) : null}
        {order.carrier?.trackingNumber ? (
          <div>
            <dt>رقم الشحنة</dt>
            <dd className="tk-awb">
              <span dir="ltr">{order.carrier.trackingNumber}</span>
              <button type="button" onClick={copyAwb} className="tk-copy-btn">
                {copied ? 'تم النسخ' : 'نسخ'}
              </button>
            </dd>
          </div>
        ) : null}
        {updated ? (
          <div>
            <dt>آخر تحديث</dt>
            <dd>{updated}</dd>
          </div>
        ) : null}
      </dl>

      {order.carrier?.trackingUrl ? (
        <a className="tk-btn ghost" href={order.carrier.trackingUrl} target="_blank" rel="noopener noreferrer">
          تتبّع الشحنة في موقع {order.carrier.name}
        </a>
      ) : null}

      {order.movements.length > 0 ? (
        <section className="tk-moves" aria-label="حركة الشحنة">
          <h3>حركة الشحنة</h3>
          <ol>
            {order.movements.map((movement, index) => (
              <li key={`${movement.at}-${index}`} className={index === 0 ? 'latest' : ''}>
                <span className="tk-move-dot" aria-hidden="true" />
                <div>
                  <b>{movement.label}</b>
                  <span>{[movement.city, formatDate(movement.at, true)].filter(Boolean).join(' · ')}</span>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <div className="tk-order-actions">
        {order.stage === 'delivered' ? (
          <a className="tk-btn" href="/returns">
            طلب إرجاع أو استبدال
          </a>
        ) : null}
        <a className="tk-btn wa" href={whatsappLink(order.orderNumber)} target="_blank" rel="noopener noreferrer">
          تحتاجين مساعدة؟ تواصلي معنا
        </a>
      </div>
    </article>
  );
}

export function TrackClient({ initialOrder, initialAwb }: { initialOrder: string; initialAwb: string }) {
  const [by, setBy] = useState<TrackBy>(initialAwb && !initialOrder ? 'awb' : 'order');
  const [orderNumber, setOrderNumber] = useState(initialOrder);
  const [awb, setAwb] = useState(initialAwb);
  const [mobile, setMobile] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orders, setOrders] = useState<PublicTrackedOrder[] | null>(null);

  const switchTab = (next: TrackBy) => {
    setBy(next);
    setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const value = by === 'order' ? orderNumber : by === 'awb' ? awb : mobile;
    if (!value.trim() || (by === 'order' && !mobile.trim())) {
      setError(by === 'order' ? 'يرجى إدخال رقم الطلب ورقم الجوال.' : 'يرجى تعبئة الحقل.');
      return;
    }
    setBusy(true);
    setError(null);
    setOrders(null);
    try {
      const response = await fetch('/api/public/order-tracking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ by, value, mobile: by === 'order' ? mobile : undefined }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(typeof data?.error === 'string' ? data.error : 'حدث خطأ، يرجى المحاولة مرة أخرى.');
        return;
      }
      setOrders(Array.isArray(data.orders) ? data.orders : []);
      requestAnimationFrame(() => document.getElementById('tk-results')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } catch {
      setError('تعذر الاتصال، تأكدي من الإنترنت وحاولي مرة أخرى.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tk" dir="rtl" lang="ar">
      <StoreHeader />

      <section className="tk-hero">
        <div className="tk-wrap">
          <nav className="tk-crumbs" aria-label="مسار الصفحة">
            <a href={STORE_URL}>الرئيسية</a>
            <span aria-hidden="true">/</span>
            <span>تتبّع الطلب</span>
          </nav>
          <h1>تتبّعي طلبك</h1>
          <p>اعرفي أين وصل طلبك من مليحة برقم الطلب أو رقم الشحنة أو رقم الجوال.</p>
        </div>
      </section>

      <main className="tk-wrap tk-main">
        <form className="tk-card tk-form" onSubmit={submit} noValidate>
          <div className="tk-tabs" role="tablist" aria-label="طريقة التتبّع">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={by === tab.key}
                className={by === tab.key ? 'on' : ''}
                onClick={() => switchTab(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {by === 'order' ? (
            <>
              <label className="tk-label" htmlFor="tk-order">
                رقم الطلب
              </label>
              <input
                id="tk-order"
                className="tk-input"
                inputMode="numeric"
                autoComplete="off"
                placeholder="مثال: 123456789"
                value={orderNumber}
                onChange={(event) => setOrderNumber(event.target.value)}
              />
            </>
          ) : null}

          {by === 'awb' ? (
            <>
              <label className="tk-label" htmlFor="tk-awb">
                رقم الشحنة (البوليصة)
              </label>
              <input
                id="tk-awb"
                className="tk-input"
                autoComplete="off"
                autoCapitalize="characters"
                placeholder="مثال: AJA100012345678 أو LOCAL-20261130-12345"
                value={awb}
                onChange={(event) => setAwb(event.target.value)}
              />
              <p className="tk-help">رقم شحنة سمسا أو إيجكس أو DHL، أو رقم شحنة مندوب مليحة.</p>
            </>
          ) : null}

          {by === 'order' || by === 'phone' ? (
            <>
              <label className="tk-label" htmlFor="tk-mobile">
                {by === 'order' ? 'رقم الجوال المسجل في الطلب' : 'رقم الجوال'}
              </label>
              <input
                id="tk-mobile"
                className="tk-input"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="05XXXXXXXX"
                value={mobile}
                onChange={(event) => setMobile(event.target.value)}
              />
              {by === 'phone' ? <p className="tk-help">نعرض آخر طلباتك المسجلة بهذا الرقم. لعرض رقم الطلب ورقم الشحنة ابحثي برقم الطلب.</p> : null}
            </>
          ) : null}

          {error ? (
            <p className="tk-error" role="alert">
              {error}
            </p>
          ) : null}

          <button type="submit" className="tk-btn" disabled={busy}>
            {busy ? <span className="tk-spin" aria-label="جاري البحث" /> : 'تتبّع الطلب'}
          </button>
        </form>

        <div id="tk-results" aria-live="polite">
          {orders?.map((order, index) => (
            <OrderCard key={`${order.orderNumber ?? order.placedAt}-${index}`} order={order} showHeading />
          ))}
        </div>

        <section className="tk-help-grid" aria-label="روابط مفيدة">
          <a className="tk-card tk-help-card" href="/returns">
            <b>الإرجاع والاستبدال</b>
            <span>اطلبي إرجاع أو استبدال قطعة خلال دقائق.</span>
          </a>
          <a className="tk-card tk-help-card" href={`${STORE_URL}/redirect/pages/692100276`}>
            <b>معلومات الشحن</b>
            <span>مدة التوصيل وشركات الشحن ورسومه.</span>
          </a>
          <a className="tk-card tk-help-card" href={whatsappLink()} target="_blank" rel="noopener noreferrer">
            <b>خدمة العملاء</b>
            <span>فريقنا جاهز لمساعدتك عبر واتساب.</span>
          </a>
        </section>
      </main>

      <StoreFooter />
    </div>
  );
}
