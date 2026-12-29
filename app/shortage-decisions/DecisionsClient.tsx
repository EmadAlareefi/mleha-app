'use client';

import { useState, type ReactNode } from 'react';
import { MessageCircle, Phone } from 'lucide-react';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { CASE_STATE_LABELS, DECISION_LABELS, type CaseState, type Decision } from '@/app/lib/shortages/rules';
import type { CaseView } from '@/app/lib/shortages/view';
import { CaseCard, MissingLine, Notice, Photo, Tabs, field, formatDay, primary, secondary, useShortageApi } from '@/components/shortages/shared';

type Tab = 'decide' | 'waiting' | 'late' | 'supplement' | 'refunds';
type Act = (body: object) => Promise<boolean>;

const REFUND_LABELS: Record<string, string> = {
  pending: 'الاسترجاع قيد المعالجة',
  requested: 'أُرسل طلب الاسترجاع',
  manual: 'استرجاع يدوي مطلوب',
  failed: 'فشل الاسترجاع',
  unknown: 'نتيجة الاسترجاع غير معروفة: تحقق من سلة قبل أي استرجاع',
};

const isLate = (row: CaseView) => row.lines.some((line) => line.state === 'late');
const needsRefundWork = (row: CaseView) =>
  ['pending', 'requested', 'manual', 'failed', 'unknown'].includes(row.refundStatus) || row.lines.some((line) => line.stockFix === 'failed');

const IN_TAB: Record<Tab, (row: CaseView) => boolean> = {
  decide: (row) => ['awaiting_decision', 'needs_staff', 'processing'].includes(row.state),
  waiting: (row) => ['sourcing', 'waiting_stock', 'releasing'].includes(row.state) && !isLate(row),
  late: (row) => isLate(row) && row.state !== 'closed',
  supplement: (row) => row.state === 'supplement',
  refunds: needsRefundWork,
};

export default function DecisionsClient() {
  const { data, error, busy, act } = useShortageApi<{ cases: CaseView[] }>('/api/shortages/decisions');
  const [tab, setTab] = useState<Tab>('decide');
  const [search, setSearch] = useState('');
  const cases = data?.cases ?? [];
  const count = (key: Tab) => cases.filter(IN_TAB[key]).length;
  const query = search.trim();
  const rows = cases
    .filter(IN_TAB[tab])
    .filter((row) => !query || row.orderNumber.includes(query) || row.customer?.phone?.includes(query) || row.customer?.name?.includes(query));

  return (
    <div className="space-y-4" dir="rtl">
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'decide', label: 'يحتاج قرار', count: count('decide'), hot: true },
          { key: 'late', label: 'متأخر', count: count('late'), hot: true },
          { key: 'waiting', label: 'بالانتظار', count: count('waiting') },
          { key: 'supplement', label: 'شحن تكميلي', count: count('supplement') },
          { key: 'refunds', label: 'استرجاعات', count: count('refunds'), hot: true },
        ]}
      />
      <input
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="ابحث برقم الطلب أو الجوال أو الاسم"
        aria-label="بحث"
        className={`${field} w-full`}
      />
      {error && <Notice tone="error">{error}</Notice>}
      {!data && !error && <Notice>جاري التحميل…</Notice>}
      {data && rows.length === 0 && <Notice>لا توجد طلبات هنا</Notice>}
      <div className="grid gap-3 lg:grid-cols-2">
        {rows.map((row) => (
          <CaseCard key={row.id} row={row} badge={<span className="font-bold text-neutral-900">{CASE_STATE_LABELS[row.state as CaseState] ?? row.state}</span>}>
            <Customer row={row} />
            {row.lastError && <p className="rounded-lg bg-rose-50 p-2 text-sm font-semibold text-rose-800">{row.lastError}</p>}
            <div className="space-y-2">
              {row.lines.map((line) => (
                <MissingLine key={line.id} line={line} />
              ))}
            </div>
            {row.available.length > 0 && tab !== 'supplement' && tab !== 'refunds' && (
              <Section title="القطع المتوفرة">
                <ul className="flex flex-wrap gap-2">
                  {row.available.map((item, index) => (
                    <li key={index} className="flex items-center gap-2 rounded-lg bg-neutral-50 p-1.5 pl-3 text-sm">
                      <Photo url={item.imageUrl} className="h-10 w-8" />
                      {item.name} {item.size && `· ${item.size}`} ×{item.quantity}
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            {row.decision && (
              <p className="text-sm text-neutral-600">
                القرار: <b className="text-neutral-900">{DECISION_LABELS[row.decision as Decision] ?? row.decision}</b> · {row.decisionByName} · {formatDay(row.decisionAt)}
              </p>
            )}
            {tab === 'refunds' ? (
              <Refund row={row} busy={busy} act={act} />
            ) : row.state === 'needs_staff' ? (
              <StaffCheck row={row} busy={busy} act={act} />
            ) : row.state === 'supplement' ? (
              <Supplement row={row} busy={busy} act={act} />
            ) : ['sourcing', 'awaiting_decision', 'waiting_stock'].includes(row.state) ? (
              <DecisionForm key={row.version} row={row} busy={busy} act={act} />
            ) : null}
          </CaseCard>
        ))}
      </div>
    </div>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-1.5">
    <h3 className="text-sm font-bold text-neutral-700">{title}</h3>
    {children}
  </section>
);

function Customer({ row }: { row: CaseView }) {
  const customer = row.customer;
  const digits = customer?.phone?.replace(/\D/g, '') ?? '';
  const international = digits.startsWith('05') ? `966${digits.slice(1)}` : digits.length === 9 && digits.startsWith('5') ? `966${digits}` : digits;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-neutral-50 p-3 text-sm">
      <div>
        <p className="font-bold text-neutral-900">{customer?.name ?? '—'}</p>
        <p className="text-neutral-600">
          {customer?.total != null && `${customer.total} ${customer.currency ?? ''}`} {customer?.paymentMethod && `· ${customer.paymentMethod}`}
        </p>
      </div>
      {digits && (
        <div className="flex gap-2">
          <a href={`tel:+${international}`} className={`${secondary} flex items-center gap-2`}>
            <Phone className="h-4 w-4" /> <span dir="ltr">{customer?.phone}</span>
          </a>
          <a href={`https://wa.me/${international}`} target="_blank" rel="noreferrer" aria-label="واتساب" className={`${secondary} flex items-center`}>
            <MessageCircle className="h-4 w-4" />
          </a>
        </div>
      )}
    </div>
  );
}

const CONFIRM: Record<Decision, string> = {
  ship_available: 'يعود الطلب للتجهيز بالقطع المتوفرة فقط، وتُشحن الناقصة لاحقاً بدون طلب جديد.',
  wait: 'يبقى الطلب محجوزاً ويعود للتجهيز تلقائياً عند اكتماله.',
  refund_missing: 'تُحذف القطعة الناقصة من الطلب في سلة ويُسترجع مبلغها، ثم يعود الباقي للتجهيز. لا يمكن التراجع.',
  cancel_order: 'يُلغى الطلب كاملاً في سلة ويُسترجع المبلغ وتُعاد القطع لمواقعها. لا يمكن التراجع.',
};

function DecisionForm({ row, busy, act }: { row: CaseView; busy: boolean; act: Act }) {
  const [choice, setChoice] = useState<Decision | null>(null);
  const [note, setNote] = useState('');
  if (row.shelfState === 'to_store') return <p className="text-sm font-semibold text-amber-800">بانتظار أن يضع المجهّز القطع المتوفرة على الرف، ثم يمكن تسجيل القرار.</p>;
  const open = row.lines.filter((line) => line.need > 0);
  const hasAvailable = row.available.length > 0 || row.lines.some((line) => line.allocated > 0);
  const canWait = open.every((line) => line.state === 'expected') && row.decision !== 'wait';
  const options: Decision[] = [
    ...(hasAvailable ? (['ship_available'] as const) : []),
    ...(canWait ? (['wait'] as const) : []),
    ...(hasAvailable ? (['refund_missing'] as const) : []),
    'cancel_order',
  ];
  return (
    <Section title="قرار العميلة">
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((decision) => (
          <button
            key={decision}
            type="button"
            disabled={busy}
            onClick={() => setChoice(decision)}
            className={`${secondary} ${decision === 'cancel_order' ? 'text-rose-700' : ''}`}
          >
            {DECISION_LABELS[decision]}
          </button>
        ))}
      </div>
      <ConfirmationDialog
        open={choice !== null}
        title={choice ? `${DECISION_LABELS[choice]} — #${row.orderNumber}` : ''}
        message={choice ? CONFIRM[choice] : undefined}
        confirmLabel="تأكيد القرار"
        confirmVariant={choice === 'cancel_order' || choice === 'refund_missing' ? 'danger' : 'primary'}
        confirmDisabled={busy}
        content={
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={400}
            placeholder="ملاحظة (اختياري)"
            aria-label="ملاحظة"
            className={`${field} mt-4 w-full`}
          />
        }
        onCancel={() => setChoice(null)}
        onConfirm={() => {
          const decision = choice;
          setChoice(null);
          if (decision) void act({ action: 'decide', caseId: row.id, version: row.version, decision, note: note.trim() || null });
        }}
      />
    </Section>
  );
}

function StaffCheck({ row, busy, act }: { row: CaseView; busy: boolean; act: Act }) {
  const send = (done: boolean) => void act({ action: 'resolve_staff', caseId: row.id, version: row.version, done });
  return (
    <Section title="افتح الطلب في سلة وتحقق: هل نُفّذ القرار؟">
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => send(true)} className={primary}>
          نعم، تم في سلة
        </button>
        <button type="button" disabled={busy} onClick={() => send(false)} className={secondary}>
          لا، لم يتغير شيء
        </button>
      </div>
    </Section>
  );
}

function Supplement({ row, busy, act }: { row: CaseView; busy: boolean; act: Act }) {
  const [courier, setCourier] = useState(row.supplementCourier ?? '');
  const [tracking, setTracking] = useState(row.supplementTracking ?? '');
  const [refunding, setRefunding] = useState(false);
  const target = { caseId: row.id, version: row.version };
  return (
    <div className="space-y-3">
      {row.supplementState !== 'ready' ? (
        <p className="text-sm font-semibold text-neutral-700">شُحنت القطع المتوفرة. بانتظار وصول القطعة الناقصة.</p>
      ) : (
        <Section title="وصلت القطعة: اشحنها ثم سجّل رقم الشحنة">
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void act({ action: 'ship_supplement', ...target, courier: courier.trim(), tracking: tracking.trim() });
            }}
          >
            <input value={courier} onChange={(event) => setCourier(event.target.value)} placeholder="شركة الشحن" aria-label="شركة الشحن" className={`${field} min-w-36 flex-1`} />
            <input value={tracking} onChange={(event) => setTracking(event.target.value)} placeholder="رقم التتبع" aria-label="رقم التتبع" dir="ltr" className={`${field} min-w-36 flex-1`} />
            <button type="submit" disabled={busy || !courier.trim() || !tracking.trim()} className={primary}>
              تم الشحن
            </button>
          </form>
          {row.supplementLabelUrl && (
            <a href={row.supplementLabelUrl} target="_blank" rel="noreferrer" className="text-sm font-bold underline">
              فتح البوليصة
            </a>
          )}
        </Section>
      )}
      <button type="button" disabled={busy} onClick={() => setRefunding(true)} className={`${secondary} text-rose-700`}>
        العميلة لا تريد الانتظار: استرجاع قيمة القطعة
      </button>
      <ConfirmationDialog
        open={refunding}
        title="استرجاع قيمة القطعة الناقصة؟"
        message="شُحن باقي الطلب، لذلك يُسترجع المبلغ من سلة يدوياً. ينتقل الطلب إلى تبويب الاسترجاعات."
        confirmLabel="نعم، استرجاع"
        confirmVariant="danger"
        onCancel={() => setRefunding(false)}
        onConfirm={() => {
          setRefunding(false);
          void act({ action: 'refund_supplement', ...target });
        }}
      />
    </div>
  );
}

function Refund({ row, busy, act }: { row: CaseView; busy: boolean; act: Act }) {
  const [confirming, setConfirming] = useState(false);
  const target = { caseId: row.id, version: row.version };
  const label = REFUND_LABELS[row.refundStatus];
  return (
    <div className="space-y-2">
      {label && (
        <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <p className="font-bold">
            {label}
            {row.refundAmount != null && `: ${row.refundAmount} ${row.refundCurrency ?? ''}`}
          </p>
          {row.refundError && <p>{row.refundError}</p>}
          {['manual', 'failed', 'unknown'].includes(row.refundStatus) && (
            <button type="button" disabled={busy} onClick={() => setConfirming(true)} className={primary}>
              تم استرجاع المبلغ
            </button>
          )}
        </div>
      )}
      {row.lines
        .filter((line) => line.stockFix === 'failed')
        .map((line) => (
          <div key={line.id} className="space-y-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-950">
            <p className="font-bold">
              اخصم {line.stockFixQuantity} من مخزون سلة: {line.name} {line.size && `· ${line.size}`}
            </p>
            {line.stockFixError && <p>{line.stockFixError}</p>}
            <button type="button" disabled={busy} onClick={() => void act({ action: 'mark_stock', ...target, lineId: line.id })} className={primary}>
              تمت مراجعة المخزون
            </button>
          </div>
        ))}
      <ConfirmationDialog
        open={confirming}
        title="تأكيد استرجاع المبلغ"
        message={`هل استُرجع المبلغ للعميلة فعلاً عن الطلب #${row.orderNumber}؟ هذا تسجيل فقط ولا يرسل أي مبلغ.`}
        confirmLabel="نعم، استُرجع"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          void act({ action: 'mark_refunded', ...target });
        }}
      />
    </div>
  );
}
