'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export const STORE_URL = 'https://mleha.com/ar';
const SUPPORT_WHATSAPP = '966531349631';

export function formatMoney(value: number | string | { toString(): string } | null | undefined, currency?: string | null) {
  const amount = Number(value);
  const code = currency?.trim().toUpperCase() || 'SAR';
  return `${(Number.isFinite(amount) ? amount : 0).toFixed(2)} ${code === 'SAR' ? 'ر.س' : code}`;
}

export function whatsappLink(orderNumber?: string, message?: string) {
  const text =
    message || (orderNumber ? `مرحبًا، أحتاج مساعدة بخصوص طلبي رقم ${orderNumber}` : 'مرحبًا، أحتاج مساعدة بخصوص طلب إرجاع أو استبدال');
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`;
}

/* ---------------- shell: top bar, help sheet, toast ---------------- */

interface ShellContextValue {
  openHelp: () => void;
  toast: (message: string) => void;
  setOrderNumber: (orderNumber: string) => void;
}

const ShellContext = createContext<ShellContextValue>({ openHelp: () => {}, toast: () => {}, setOrderNumber: () => {} });
export const useReturnsShell = () => useContext(ShellContext);

export function ReturnsShell({ children }: { children: ReactNode }) {
  const [helpOpen, setHelpOpen] = useState(false);
  const [orderNumber, setOrderNumber] = useState('');
  const [toastText, setToastText] = useState<string | null>(null);

  useEffect(() => {
    if (!toastText) return;
    const timer = setTimeout(() => setToastText(null), 1800);
    return () => clearTimeout(timer);
  }, [toastText]);

  const openHelp = useCallback(() => setHelpOpen(true), []);
  const value = useMemo(() => ({ openHelp, toast: setToastText, setOrderNumber }), [openHelp]);

  return (
    <ShellContext.Provider value={value}>
      <div className="rf" dir="rtl" lang="ar">
        <header className="topbar">
          <div className="topbar-in">
            <a className="logo" href="/returns" aria-label="مليحة">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/returns/mleha-logo.svg" alt="مليحة" width={85} height={46} />
            </a>
            <button type="button" className="help" onClick={openHelp}>
              مساعدة
            </button>
          </div>
        </header>
        <main className="screen">{children}</main>

        {helpOpen && (
          <Sheet title="نحن هنا لمساعدتك" onClose={() => setHelpOpen(false)}>
            <div className="tiny" style={{ marginBottom: 6 }}>
              تواصلي مع خدمة العملاء وسنرد عليك بأسرع وقت.
            </div>
            <a className="btn wa" href={whatsappLink(orderNumber)} target="_blank" rel="noopener noreferrer">
              التواصل عبر واتساب
            </a>
          </Sheet>
        )}
        {toastText && (
          <div className="toast" role="status">
            {toastText}
          </div>
        )}
      </div>
    </ShellContext.Provider>
  );
}

/* ---------------- building blocks ---------------- */

/** Bottom sheet (centred dialog on wide screens): ✕, Esc and backdrop close it. */
export function Sheet({ title, onClose, children, lead }: { title: string; onClose: () => void; children: ReactNode; lead?: ReactNode }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && close.current();
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, []);
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div className="sheet">
        <button type="button" className="x" aria-label="إغلاق" onClick={onClose}>
          ✕
        </button>
        <h2>{title}</h2>
        {lead ? <p className="lead">{lead}</p> : null}
        {children}
      </div>
    </div>
  );
}

export function Eyebrow({ orderNumber, label = 'طلب رقم' }: { orderNumber: string; label?: string }) {
  return (
    <div className="eyebrow">
      <span>{label}</span>
      <b>{orderNumber}</b>
    </div>
  );
}

export interface BarRow {
  label: string;
  /** Signed amount: '+' adds to what the customer gets, '−' takes from it. */
  sign: '+' | '−';
  value: number;
  /** Struck-through amount before Mleha's share (shown only when higher). */
  was?: number;
  /** Small lines under the label, e.g. the per-shipment breakdown. */
  breakdown?: string[];
  note?: string;
}

/** Animates a number from its last value to `to`. */
function useTween(to: number) {
  const [shown, setShown] = useState(to);
  const from = useRef(to);
  useEffect(() => {
    const start = from.current;
    from.current = to;
    if (start === to || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setShown(to);
      return;
    }
    const t0 = performance.now();
    let frame = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / 520);
      const eased = 1 - Math.pow(1 - p, 4);
      setShown(start + (to - start) * eased);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return shown;
}

/** Sticky bottom bar: collapsible calculation, animated total and the main button. */
export function ActionBar({
  rows,
  label,
  sub,
  amount,
  showTotal,
  currency,
  cta,
  disabled,
  busy,
  onSubmit,
  legal,
  extra,
}: {
  rows: BarRow[];
  label: string;
  /** Under the label, e.g. "بعد الشحن"; the open/close hint is added. */
  sub?: string;
  amount: number;
  /** Show the calculation (only once the choices are complete). */
  showTotal: boolean;
  currency?: string;
  cta: ReactNode;
  disabled?: boolean;
  busy?: boolean;
  onSubmit: () => void;
  legal?: string;
  extra?: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const shown = useTween(amount);
  const code = currency?.trim().toUpperCase() || 'SAR';
  const unit = code === 'SAR' ? 'ر.س' : code;
  const num = (sign: string, value: number) => (
    <>
      <bdi dir="ltr">
        {sign}
        {value.toFixed(2)}
      </bdi>{' '}
      {unit}
    </>
  );
  return (
    <div className="bar">
      <div className="in">
        <div className={`tot ${showTotal ? 'show' : ''}`} aria-hidden={!showTotal}>
          <div className="tot-in">
            <div className={`calc-rows ${open ? 'open' : ''}`}>
              <div>
                <ul>
                  {rows.map((row, index) => (
                    <li key={row.label} style={{ ['--i' as string]: index }}>
                      <span>
                        {row.label}
                        {row.breakdown?.length ? (
                          <span className="bd">
                            {row.breakdown.map((line) => (
                              <em key={line}>{line}</em>
                            ))}
                          </span>
                        ) : null}
                      </span>
                      <b>
                        {row.was !== undefined && row.was - row.value >= 0.01 ? <s className="was">{num(row.sign, row.was)}</s> : null}
                        <span>{num(row.sign, row.value)}</span>
                      </b>
                      {row.note ? <small className="note">{row.note}</small> : null}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <button type="button" className={`sum ${open ? 'open' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)} tabIndex={showTotal ? 0 : -1}>
              <div className="l">
                <span>{label}</span>
                <small>
                  {sub ? `${sub} · ` : ''}
                  {open ? 'إخفاء الحساب' : 'عرض الحساب'}
                </small>
              </div>
              <div className="v">
                <span className="num">{amount > 0 || shown > 0.005 ? formatMoney(shown, currency) : ''}</span>
                <i />
              </div>
            </button>
          </div>
        </div>
        {extra ? <div className="extra">{extra}</div> : null}
        <button type="button" className="btn" disabled={disabled || busy} onClick={onSubmit}>
          {busy && <span className="spin" />}
          {cta}
        </button>
        {legal ? <div className="legal">{legal}</div> : null}
      </div>
    </div>
  );
}

export function Thumb({ src, alt }: { src?: string | null; alt: string }) {
  return <div className="thumb">{src ? <Image src={src} alt={alt} fill sizes="92px" /> : null}</div>;
}

export function ProdRow({
  name,
  imageUrl,
  details,
  price,
  listPrice,
  currency,
  children,
}: {
  name: string;
  imageUrl?: string | null;
  details?: string;
  price?: number;
  /** Shown struck through when a discount brought `price` below it. */
  listPrice?: number;
  currency?: string;
  children?: ReactNode;
}) {
  const discounted = price !== undefined && listPrice !== undefined && listPrice - price >= 0.01;
  return (
    <div className="prod">
      <Thumb src={imageUrl} alt={name} />
      <div className="info">
        <div className="nm">{name}</div>
        {details ? <div className="sz">{details}</div> : null}
        {price !== undefined ? (
          <div className="pr">
            {formatMoney(price, currency)}
            {discounted ? <s>{formatMoney(listPrice, currency)}</s> : null}
          </div>
        ) : null}
        {discounted ? <div className="tiny">المبلغ المدفوع بعد الخصم</div> : null}
        {children}
      </div>
    </div>
  );
}

export function Timeline({
  names,
  current,
  allDone,
  currentLabel,
}: {
  names: string[];
  current: number;
  allDone?: boolean;
  /** Text under the current step; defaults to "المرحلة الحالية". */
  currentLabel?: string;
}) {
  return (
    <div className="card timeline">
      <div className="sect" style={{ marginBottom: 14 }}>
        حالة الطلب
      </div>
      {names.map((name, index) => {
        const step = index + 1;
        const done = allDone || step < current;
        const isCurrent = !allDone && step === current;
        return (
          <div key={name} className={`st ${isCurrent ? 'cur' : ''}`}>
            <span className={`c ${done || isCurrent ? 'done' : ''}`}>{step}</span>
            <div>
              <b>{name}</b>
              <span>{done ? 'مكتمل' : isCurrent ? currentLabel || 'المرحلة الحالية' : 'بانتظار المرحلة السابقة'}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function RulesBlock() {
  return (
    <div className="rules">
      <h3>شروط الإرجاع والاستبدال</h3>
      <div className="card" style={{ padding: '6px 16px' }}>
        <div className="r">
          <b>فساتين السهرة</b>
          <p>يتم الاسترجاع والاستبدال خلال (24) ساعة فقط لفساتين السهرات من تاريخ استلام الطلبية.</p>
        </div>
        <div className="r">
          <b>الفساتين غير فساتين السهرة</b>
          <p>يتم الاسترجاع خلال (3) أيام للفساتين غير فساتين السهرة من تاريخ استلام الطلبية.</p>
        </div>
        <div className="r">
          <b>الاستبدال</b>
          <p>يتم الاستبدال خلال (3) أيام من تاريخ استلام الطلبية.</p>
        </div>
      </div>
    </div>
  );
}

/** 05XXXXXXXX form of a Saudi mobile typed as 05…, 9665…, +9665… or 009665…. */
export function toLocalMobile(mobile: string) {
  const digits = mobile.replace(/\D/g, '');
  const local = digits.replace(/^(?:00)?966/, '');
  return local.startsWith('5') && local.length === 9 ? `0${local}` : digits;
}

export function maskPhone(mobile: string) {
  const digits = toLocalMobile(mobile);
  if (digits.length < 4) return '05••••••••';
  return `${digits.slice(0, 2)}${'•'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-2)}`;
}

/* ---------------- small client pieces for server pages ---------------- */

export function HelpButton({ label = 'التواصل مع خدمة العملاء', className = 'btn ghost', orderNumber }: { label?: string; className?: string; orderNumber?: string | null }) {
  const { openHelp, setOrderNumber } = useReturnsShell();
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        if (orderNumber) setOrderNumber(orderNumber);
        openHelp();
      }}
    >
      {label}
    </button>
  );
}

export function CopyCode({ code }: { code: string }) {
  const { toast } = useReturnsShell();
  return (
    <>
      <div className="code">{code}</div>
      <button
        type="button"
        className="btn"
        onClick={() => {
          navigator.clipboard?.writeText(code).then(
            () => toast('تم نسخ الكوبون'),
            () => toast('تعذر النسخ، انسخيه يدويًا'),
          );
        }}
      >
        نسخ الكوبون
      </button>
    </>
  );
}

/** Re-renders a server page every `seconds`, while it is on screen. */
export function AutoRefresh({ seconds = 60 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}
