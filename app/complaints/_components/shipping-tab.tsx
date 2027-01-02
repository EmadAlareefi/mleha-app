'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, Plus, Search, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { categoryOf, type ComplaintRecord, type EditRecord } from '@/app/lib/complaints/rules';
import {
  CARRIERS,
  CLAIM_STATUSES,
  DETECTION_RULES,
  SHIP_TYPES,
  claimGroup,
  claimName,
  isClaimOpen,
  isLateReply,
  shipTypeOf,
  type Carrier,
  type ExpectedDays,
  type ShipmentIssueRecord,
} from '@/app/lib/complaints/shipping-rules';
import { displayPhone, fmtGregorian, fmtHijri, toCsv } from '../shared';
import { AlertsStrip, Trend, type AlertItem } from './overview';
import { Shell, creatorLabel } from './drawers';
import { EditLog } from './edit-history';
import { Attachments, Badge, btnGhost, btnPrimary, card, Chip, Dot, EmptyBox, inputCls, muted, Num, proCard, SeverityBadge, StatusBadge } from './ui';

const DAY_MS = 24 * 60 * 60 * 1000;
const sar = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const problemsText = (n: number) => (n === 0 ? 'لا مشاكل' : n === 1 ? 'مشكلة واحدة' : n === 2 ? 'مشكلتان' : n <= 10 ? `${n} مشاكل` : `${n} مشكلة`);

const CLAIM_TONE: Record<string, Parameters<typeof Badge>[0]['tone']> = {
  new: 'new', filed: 'proc', waiting: 'waiting', replied: 'observed', paid: 'solved', rejected: 'low',
};

function ClaimBadge({ s }: { s: string }) {
  return <Badge tone={CLAIM_TONE[s] ?? 'low'}>{claimName(s)}</Badge>;
}

function OriginBadge({ s }: { s: ShipmentIssueRecord }) {
  if (s.reports.length && s.autoDetected) return <Badge tone="confirmed">مرصودة · مؤكدة ببلاغ</Badge>;
  if (s.reports.length) return <Badge tone="confirmed">بلاغ {s.sources.includes('مليحة') ? 'مليحة' : 'موظفة'}</Badge>;
  return <Badge tone="observed">مرصودة آليًا</Badge>;
}

function TypePill({ type }: { type: string }) {
  const t = shipTypeOf(type);
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
      <Dot color={t.color} />
      {t.name}
    </span>
  );
}

const replyDays = (s: ShipmentIssueRecord) =>
  s.claimFiledAt && s.claimRepliedAt ? (Date.parse(s.claimRepliedAt) - Date.parse(s.claimFiledAt)) / DAY_MS : null;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

type Props = {
  issues: ShipmentIssueRecord[];
  totals: Record<Carrier, number>;
  expectedDays: ExpectedDays | null;
  complaints: ComplaintRecord[];
  now: Date;
  onSaved: (issue: ShipmentIssueRecord, msg: string, undo?: () => void) => void;
  onError: (msg: string) => void;
  onExpectedDays: (cfg: ExpectedDays) => void;
  onOpenComplaint: (c: ComplaintRecord) => void;
};

export function shipmentsCsv(issues: ShipmentIssueRecord[]) {
  const header = ['رقم الشحنة', 'الشركة', 'رقم الطلب', 'العميلة', 'الجوال', 'المدينة', 'نوع المشكلة', 'القاعدة', 'تاريخ الرصد', 'المصدر', 'مؤكدة ببلاغ', 'حالة المطالبة', 'رقم البلاغ', 'المطالبة', 'التعويض', 'ردّ الشركة', 'ملاحظة'];
  return toCsv([
    header,
    ...issues.filter((s) => !s.dismissed).map((s) => [
      s.trackingNumber, CARRIERS[s.carrier].name, s.orderNumber, s.customerName, displayPhone(s.customerPhone), s.destinationCity,
      shipTypeOf(s.type).name, s.rule, s.detectedAt.slice(0, 10), s.sources.join(' | '), s.reports.length ? 'نعم' : 'لا',
      claimName(s.claimStatus), s.claimTicket, s.claimAmount, s.claimCompensation, s.claimReply, s.claimNote,
    ]),
  ]);
}

export function ShippingTab(props: Props) {
  const { issues, now } = props;
  const [view, setView] = useState<'list' | 'co'>('list');
  const [query, setQuery] = useState('');
  const [carrier, setCarrier] = useState('all');
  const [type, setType] = useState('all');
  const [stage, setStage] = useState<'all' | 'new' | 'open' | 'closed'>('all');
  const [source, setSource] = useState<'all' | 'auto' | 'cfm'>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);

  const live = useMemo(() => issues.filter((s) => !s.dismissed), [issues]);
  const open = openId ? issues.find((s) => s.id === openId) ?? null : null;

  return (
    <>
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          <Chip dark on={view === 'list'} onClick={() => setView('list')}>الشحنات</Chip>
          <Chip dark on={view === 'co'} onClick={() => setView('co')}>الشركات</Chip>
        </div>
        <button type="button" className={btnGhost} onClick={() => setReporting(true)}>
          <Plus className="size-[18px]" />
          بلاغ عن شحنة
        </button>
      </div>
      {view === 'list' ? (
        <ShipList
          live={live}
          now={now}
          query={query} onQuery={setQuery}
          carrier={carrier} onCarrier={setCarrier}
          type={type} onType={setType}
          stage={stage} onStage={setStage}
          source={source} onSource={setSource}
          onOpen={setOpenId}
        />
      ) : (
        <Carriers live={live} totals={props.totals} now={now} expectedDays={props.expectedDays} onExpectedDays={props.onExpectedDays} onError={props.onError} />
      )}
      <ShipmentSheet
        issue={open}
        now={now}
        related={open?.orderNumber ? props.complaints.filter((c) => c.orderNumber === open.orderNumber) : []}
        onClose={() => setOpenId(null)}
        onSaved={props.onSaved}
        onError={props.onError}
        onOpenComplaint={(c) => {
          setOpenId(null);
          props.onOpenComplaint(c);
        }}
      />
      <ReportShipment
        open={reporting}
        onClose={() => setReporting(false)}
        onError={props.onError}
        onSaved={(issue) => {
          setReporting(false);
          props.onSaved(issue, 'سُجّل البلاغ');
          setOpenId(issue.id);
        }}
      />
    </>
  );
}

// ---------------------------------------------------------------- list

function ShipList(p: {
  live: ShipmentIssueRecord[];
  now: Date;
  query: string; onQuery: (v: string) => void;
  carrier: string; onCarrier: (v: string) => void;
  type: string; onType: (v: string) => void;
  stage: 'all' | 'new' | 'open' | 'closed'; onStage: (v: 'all' | 'new' | 'open' | 'closed') => void;
  source: 'all' | 'auto' | 'cfm'; onSource: (v: 'all' | 'auto' | 'cfm') => void;
  onOpen: (id: string) => void;
}) {
  const { live, now } = p;
  const fresh = live.filter((s) => s.claimStatus === 'new');
  const confirmed = fresh.filter((s) => s.reports.length).length;
  const late = live.filter((s) => isLateReply(s, now));
  const openClaims = live.filter(isClaimOpen);
  const openAmount = openClaims.reduce((a, s) => a + (s.claimAmount ?? 0), 0);
  const replies = live.map(replyDays).filter((d): d is number => d !== null);
  const avgReply = avg(replies);
  const finished = live.filter((s) => s.claimStatus === 'paid' || s.claimStatus === 'rejected');
  const finAmount = finished.reduce((a, s) => a + (s.claimAmount ?? 0), 0);
  const finComp = finished.reduce((a, s) => a + (s.claimCompensation ?? 0), 0);

  const alerts: AlertItem[] = [];
  if (fresh.length) {
    alerts.push({
      key: 'new', tone: 'warn', title: 'بانتظار قرارك', action: 'عرض', onClick: () => p.onStage('new'),
      body: <><Num>{fresh.length}</Num> شحنات{confirmed > 0 && <> · منها <Num>{confirmed}</Num> مؤكدة ببلاغ</>}</>,
    });
  }
  if (late.length) {
    alerts.push({
      key: 'late', tone: 'bad', title: 'ردّ متأخر', action: 'عرض', onClick: () => p.onStage('open'),
      body: <><Num>{late.length}</Num> مطالبات مرّ على رفعها 7 أيام أو أكثر دون رد</>,
    });
  }

  const q = p.query.trim().toLowerCase();
  const pool = live.filter(
    (s) =>
      (p.carrier === 'all' || s.carrier === p.carrier) &&
      (p.type === 'all' || s.type === p.type) &&
      (!q || [s.trackingNumber, s.orderNumber, s.customerName, s.customerPhone, displayPhone(s.customerPhone), s.destinationCity].join(' ').toLowerCase().includes(q))
  );
  const counts = { all: pool.length, new: 0, open: 0, closed: 0 };
  pool.forEach((s) => counts[claimGroup(s.claimStatus)]++);
  const rows = pool
    .filter((s) => (p.stage === 'all' || claimGroup(s.claimStatus) === p.stage) && (p.source === 'all' || (p.source === 'cfm') === s.reports.length > 0))
    .sort(
      (a, b) =>
        Number(b.claimStatus === 'new') - Number(a.claimStatus === 'new') ||
        Number(isLateReply(b, now)) - Number(isLateReply(a, now)) ||
        b.detectedAt.localeCompare(a.detectedAt)
    );

  const kpi = (label: string, value: React.ReactNode, hint: React.ReactNode, unit?: string) => (
    <div className={cn(card, 'p-[18px]')}>
      <small className={cn('text-[13px] font-bold', muted)}>{label}</small>
      <div className="mt-1 text-[30px] font-extrabold leading-tight max-md:text-[24px]">
        {value}
        {unit && <i className={cn('ms-1 text-sm font-bold not-italic', muted)}>{unit}</i>}
      </div>
      <span className={cn('mt-1 block text-[13px]', muted)}>{hint}</span>
    </div>
  );
  const grid = 'grid grid-cols-[110px_minmax(170px,1.2fr)_90px_minmax(170px,1fr)_150px_150px_22px] items-center gap-3.5 px-[18px] py-3';

  return (
    <>
      <AlertsStrip items={alerts} />
      <div className="mb-4 grid grid-cols-4 gap-3.5 max-[900px]:grid-cols-2">
        {kpi('مطالبات مفتوحة', <Num>{openClaims.length}</Num>, <><Num>{fresh.length}</Num> جديدة · <Num>{openClaims.length - fresh.length}</Num> قيد المتابعة</>)}
        {kpi('مبالغ مطالبات بلا تعويض', <Num>{sar(openAmount)}</Num>, 'في المطالبات المفتوحة', 'ر.س')}
        {kpi('متوسط أيام ردّ الشركة', avgReply === null ? '—' : <Num>{avgReply.toFixed(1)}</Num>, <><Num>{replies.length}</Num> مطالبات ردّت عليها الشركة</>, 'يوم')}
        {kpi('نسبة التعويض', finAmount ? <Num>{Math.round((finComp / finAmount) * 100)}%</Num> : '—', <><Num>{sar(finComp)}</Num> من <Num>{sar(finAmount)}</Num> ر.س في المطالبات المنتهية</>)}
      </div>
      <Trend
        dates={live.map((s) => s.detectedAt)}
        now={now}
        title="اتجاه المشاكل المرصودة"
        unit={(n) => (n === 1 ? 'مشكلة' : 'مشاكل')}
        count={problemsText}
      />
      <div className="mb-3 flex flex-wrap gap-2.5">
        <label className="relative min-w-[240px] flex-1">
          <Search className={cn('pointer-events-none absolute start-3 top-1/2 size-[18px] -translate-y-1/2', muted)} />
          <input className={cn(inputCls, 'ps-10')} value={p.query} onChange={(e) => p.onQuery(e.target.value)} placeholder="ابحث برقم الشحنة أو الطلب أو اسم العميلة…" aria-label="بحث" />
        </label>
        <select className={cn(inputCls, 'w-auto min-w-[150px]')} value={p.carrier} onChange={(e) => p.onCarrier(e.target.value)} aria-label="الشركة">
          <option value="all">كل الشركات</option>
          <option value="smsa">{CARRIERS.smsa.name}</option>
          <option value="ajex">{CARRIERS.ajex.name}</option>
        </select>
        <select className={cn(inputCls, 'w-auto min-w-[190px]')} value={p.type} onChange={(e) => p.onType(e.target.value)} aria-label="نوع المشكلة">
          <option value="all">كل الأنواع</option>
          {SHIP_TYPES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>
      <div className="-mx-3 mb-3 flex gap-2 overflow-x-auto px-3 pb-1.5 pt-0.5 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:p-0">
        {([['all', 'الكل'], ['new', 'جديدة'], ['open', 'قيد المتابعة'], ['closed', 'منتهية']] as const).map(([k, label]) => (
          <Chip key={k} dark on={p.stage === k} onClick={() => p.onStage(k)}>
            {label} <b className="text-xs font-bold opacity-70"><Num>{counts[k]}</Num></b>
          </Chip>
        ))}
        <span className={cn('mx-1.5 flex-none self-center text-[13px]', muted)}>المصدر:</span>
        {([['all', 'الكل'], ['auto', 'مرصودة آليًا'], ['cfm', 'مؤكدة ببلاغ']] as const).map(([k, label]) => (
          <Chip key={k} on={p.source === k} onClick={() => p.onSource(k)}>{label}</Chip>
        ))}
      </div>
      <div className={cn(card, 'overflow-hidden p-0')}>
        <div className={cn(grid, 'border-b border-[#E7DCCB] bg-[#FBF7F0] text-[13px] font-bold max-[1080px]:hidden', muted)}>
          <span>تاريخ الرصد</span>
          <span>الشحنة</span>
          <span>الشركة</span>
          <span>نوع المشكلة</span>
          <span>المصدر</span>
          <span>المطالبة</span>
          <span />
        </div>
        {rows.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => p.onOpen(s.id)}
            className={cn(grid, 'w-full border-b border-[#E7DCCB] text-start last:border-0 hover:bg-[#FDFAF5]', 'max-[1080px]:flex max-[1080px]:flex-wrap max-[1080px]:gap-2 max-[1080px]:p-3.5')}
          >
            <span className="text-sm max-[1080px]:order-5 max-[1080px]:w-full">
              <span className="block">{fmtGregorian(s.detectedAt)}</span>
              <small className={cn('text-xs', muted)}>{fmtHijri(s.detectedAt)}</small>
            </span>
            <span className="min-w-0 max-[1080px]:w-full">
              <b className="block font-bold" dir="ltr" style={{ textAlign: 'right' }}><Num>{s.trackingNumber}</Num></b>
              <small className={cn('block truncate text-[12.5px]', muted)}>
                {s.customerName || '—'}
                {s.orderNumber && <> · طلب <Num>{s.orderNumber}</Num></>}
              </small>
            </span>
            <span className="inline-flex items-center gap-1.5 text-sm">
              <Dot color={CARRIERS[s.carrier].color} />
              {CARRIERS[s.carrier].name}
            </span>
            <span>
              <TypePill type={s.type} />
              {s.destinationCity && <small className={cn('mt-0.5 block text-xs', muted)}>جدة ← {s.destinationCity}</small>}
            </span>
            <span><OriginBadge s={s} /></span>
            <span className="flex flex-wrap gap-1">
              <ClaimBadge s={s.claimStatus} />
              {isLateReply(s, now) && <Badge tone="new">ردّ متأخر</Badge>}
            </span>
            <ChevronLeft className={cn('size-5 max-[1080px]:hidden', muted)} />
          </button>
        ))}
        {!rows.length && <EmptyBox title={live.length ? 'لا نتائج مطابقة' : 'لا مشاكل شحن مرصودة'} hint={live.length ? 'جرّب تغيير البحث أو التصفية' : 'يفحص التطبيق شحنات سمسا وإيجكس كل ساعة'} />}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- carriers

function Carriers(p: {
  live: ShipmentIssueRecord[];
  totals: Record<Carrier, number>;
  now: Date;
  expectedDays: ExpectedDays | null;
  onExpectedDays: (cfg: ExpectedDays) => void;
  onError: (msg: string) => void;
}) {
  const box = (k: 'smsa' | 'ajex') => {
    const c = CARRIERS[k];
    const all = p.live.filter((s) => s.carrier === k);
    const month = all.filter((s) => p.now.getTime() - Date.parse(s.detectedAt) < 30 * DAY_MS);
    const avgReply = avg(all.map(replyDays).filter((d): d is number => d !== null));
    const claimed = all.reduce((a, s) => a + (s.claimAmount ?? 0), 0);
    const comp = all.reduce((a, s) => a + (s.claimCompensation ?? 0), 0);
    const byType = new Map<string, number>();
    month.forEach((s) => byType.set(s.type, (byType.get(s.type) ?? 0) + 1));
    const types = [...byType.entries()].sort((a, b) => b[1] - a[1]);
    const mx = Math.max(1, ...types.map((t) => t[1]));
    const total = p.totals[k];
    const mini = (v: React.ReactNode, label: string) => (
      <div className="rounded-xl bg-[#FBF7F0] p-2.5 text-center">
        <b className="block text-lg font-extrabold">{v}</b>
        <small className={cn('text-xs', muted)}>{label}</small>
      </div>
    );
    return (
      <div className={cn(proCard, 'grid content-start gap-3')}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-lg font-extrabold"><Dot color={c.color} />{c.name}</h3>
          <Badge tone="solved">اكتشاف آلي</Badge>
        </div>
        <p className={cn('-mt-2 text-[13px]', muted)}>المصدر: {k === 'smsa' ? 'ويب هوك مسحات سمسا' : 'ويب هوك تتبّع إيجكس'}</p>
        <div className="grid grid-cols-3 gap-2">
          {mini(<Num>{month.length}</Num>, 'مشاكل · 30 يومًا')}
          {mini(total ? <Num>{((month.length / total) * 100).toFixed(1)}%</Num> : '—', `من ${total.toLocaleString('en-US')} شحنة`)}
          {mini(<Num>{all.filter(isClaimOpen).length}</Num>, 'مطالبات مفتوحة')}
          {mini(avgReply === null ? '—' : <Num>{avgReply.toFixed(1)}</Num>, 'أيام الرد')}
          {mini(<Num>{sar(claimed)}</Num>, 'ر.س مطالَب بها')}
          {mini(<Num>{sar(comp)}</Num>, 'ر.س معوَّض')}
        </div>
        <div className="text-sm font-extrabold">أنواع المشاكل</div>
        <div className="grid gap-2.5">
          {types.map(([id, v]) => {
            const t = shipTypeOf(id);
            return (
              <div key={id} className="grid grid-cols-[minmax(0,170px)_1fr_28px] items-center gap-2.5 text-sm">
                <span className="inline-flex items-center gap-1.5 truncate"><Dot color={t.color} />{t.name}</span>
                <span className="h-2 overflow-hidden rounded-full bg-[#F1EBE0]"><i className="block h-full rounded-full" style={{ width: `${(v / mx) * 100}%`, background: t.color }} /></span>
                <b className="text-end"><Num>{v}</Num></b>
              </div>
            );
          })}
          {!types.length && <span className={cn('text-sm', muted)}>لا مشاكل خلال 30 يومًا</span>}
        </div>
      </div>
    );
  };

  return (
    <>
      <div className={cn(proCard, 'mb-4')}>
        <div className="text-[19px] font-extrabold">مقارنة شركات الشحن</div>
        <div className={cn('mt-0.5 text-[13.5px]', muted)}>أعداد الشحنات من شحنات سلة خلال آخر 30 يومًا، والمشاكل من مسحات الشركتين</div>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3.5 max-[900px]:grid-cols-1">
        {box('smsa')}
        {box('ajex')}
      </div>
      <div className="grid grid-cols-[1.3fr_1fr] gap-3.5 max-[900px]:grid-cols-1">
        <div className={proCard}>
          <div className="text-[17px] font-extrabold">قواعد الاكتشاف التلقائي</div>
          <div className={cn('mb-3 text-[13px]', muted)}>يفحص التطبيق كل ساعة شحنات آخر 30 يومًا ويحفظ المشاكل هنا</div>
          <ul className="grid gap-2.5">
            {DETECTION_RULES.map(([a, b, c]) => (
              <li key={a} className="grid grid-cols-[110px_1fr] gap-2.5 border-b border-dashed border-[#E7DCCB] pb-2.5 text-sm last:border-0">
                <b>{a}</b>
                <span>{b} <span className={muted}>· {c}</span></span>
              </li>
            ))}
          </ul>
        </div>
        <ExpectedDaysEditor value={p.expectedDays} onSaved={p.onExpectedDays} onError={p.onError} />
      </div>
    </>
  );
}

function ExpectedDaysEditor({ value, onSaved, onError }: { value: ExpectedDays | null; onSaved: (cfg: ExpectedDays) => void; onError: (msg: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<{ cities: string; days: string }[]>([]);
  const [other, setOther] = useState('');
  const [saving, setSaving] = useState(false);

  const start = () => {
    if (!value) return;
    setDraft(value.rows.map((r) => ({ cities: r.cities.join('، '), days: String(r.days) })));
    setOther(String(value.otherDays));
    setEditing(true);
  };
  const save = async () => {
    setSaving(true);
    try {
      const body = {
        rows: draft
          .map((r) => ({ cities: r.cities.split(/[،,]/).map((c) => c.trim()).filter(Boolean), days: Number(r.days) }))
          .filter((r) => r.cities.length),
        otherDays: Number(other),
      };
      const res = await fetch('/api/complaints/shipments/expected-days', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر الحفظ');
      onSaved(data.expectedDays);
      setEditing(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'تعذر الحفظ');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={proCard}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[17px] font-extrabold">المدة المتوقعة للوصول</div>
          <div className={cn('mb-3 text-[13px]', muted)}>من جدة بالأيام · تأخر = المدة + يومان</div>
        </div>
        {!editing && value && <button type="button" className={cn(btnGhost, 'min-h-9 px-3 text-sm')} onClick={start}>تعديل</button>}
      </div>
      {!value ? (
        <p className={cn('text-sm', muted)}>…</p>
      ) : !editing ? (
        <ul className="grid gap-2.5">
          {value.rows.map((r, i) => (
            <li key={i} className="grid grid-cols-[1fr_auto] gap-2.5 border-b border-dashed border-[#E7DCCB] pb-2.5 text-sm">
              <b>{r.cities.filter((c) => /[؀-ۿ]/.test(c)).join('، ') || r.cities.join('، ')}</b>
              <span><Num>{r.days}</Num> {r.days === 1 ? 'يوم' : r.days === 2 ? 'يومان' : 'أيام'}</span>
            </li>
          ))}
          <li className="grid grid-cols-[1fr_auto] gap-2.5 text-sm">
            <b>باقي المدن</b>
            <span><Num>{value.otherDays}</Num> أيام</span>
          </li>
        </ul>
      ) : (
        <div className="grid gap-2">
          {draft.map((r, i) => (
            <div key={i} className="grid grid-cols-[1fr_70px_36px] gap-2">
              <input className={inputCls} value={r.cities} onChange={(e) => setDraft((d) => d.map((x, j) => (j === i ? { ...x, cities: e.target.value } : x)))} aria-label="المدن، مفصولة بفاصلة" placeholder="المدن، مفصولة بفاصلة" />
              <input className={inputCls} type="number" min={1} max={30} dir="ltr" value={r.days} onChange={(e) => setDraft((d) => d.map((x, j) => (j === i ? { ...x, days: e.target.value } : x)))} aria-label="الأيام" />
              <button type="button" className={cn('grid place-items-center rounded-lg', muted)} onClick={() => setDraft((d) => d.filter((_, j) => j !== i))} aria-label="حذف الصف">
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          <button type="button" className={cn('justify-self-start text-sm font-bold text-[#8A6D47]')} onClick={() => setDraft((d) => [...d, { cities: '', days: '3' }])}>+ صف</button>
          <label className="grid grid-cols-[1fr_70px_36px] items-center gap-2 text-sm font-bold">
            باقي المدن
            <input className={inputCls} type="number" min={1} max={30} dir="ltr" value={other} onChange={(e) => setOther(e.target.value)} />
          </label>
          <div className="mt-1 flex gap-2">
            <button type="button" className={btnPrimary} onClick={() => void save()} disabled={saving}>{saving ? 'جارٍ الحفظ…' : 'حفظ'}</button>
            <button type="button" className={btnGhost} onClick={() => setEditing(false)}>إلغاء</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- drawer

type Movement = { code: string | null; label: string | null; description: string | null; city: string | null; at: string | null };

function ShipmentSheet({ issue, now, related, onClose, onSaved, onError, onOpenComplaint }: {
  issue: ShipmentIssueRecord | null;
  now: Date;
  related: ComplaintRecord[];
  onClose: () => void;
  onSaved: Props['onSaved'];
  onError: (msg: string) => void;
  onOpenComplaint: (c: ComplaintRecord) => void;
}) {
  const [moves, setMoves] = useState<Movement[] | null>(null);
  const [edits, setEdits] = useState<EditRecord[]>([]);
  const [form, setForm] = useState({ claimStatus: 'new', claimTicket: '', claimAmount: '', claimCompensation: '', claimReply: '', claimNote: '' });
  const [saving, setSaving] = useState(false);
  const id = issue?.id;

  useEffect(() => {
    if (!id) return;
    let alive = true;
    setMoves(null);
    setEdits([]);
    fetch(`/api/complaints/shipments/${id}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        setMoves(Array.isArray(d.movements) ? d.movements : []);
        setEdits(Array.isArray(d.edits) ? d.edits : []);
      })
      .catch(() => alive && setMoves([]));
    return () => {
      alive = false;
    };
  }, [id]);

  useEffect(() => {
    if (!issue) return;
    setForm({
      claimStatus: issue.claimStatus,
      claimTicket: issue.claimTicket ?? '',
      claimAmount: issue.claimAmount?.toString() ?? '',
      claimCompensation: issue.claimCompensation?.toString() ?? '',
      claimReply: issue.claimReply ?? '',
      claimNote: issue.claimNote ?? '',
    });
    // Reset only when another issue opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const patch = async (body: Record<string, unknown>) => {
    const res = await fetch(`/api/complaints/shipments/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'تعذر الحفظ');
    return data.issue as ShipmentIssueRecord;
  };

  const claimBody = (s: ShipmentIssueRecord) => ({
    claimStatus: s.claimStatus, claimTicket: s.claimTicket, claimAmount: s.claimAmount,
    claimCompensation: s.claimCompensation, claimReply: s.claimReply, claimNote: s.claimNote,
  });

  const save = async () => {
    if (!issue) return;
    setSaving(true);
    const before = claimBody(issue);
    try {
      const updated = await patch({ ...form, claimAmount: form.claimAmount || null, claimCompensation: form.claimCompensation || null });
      onClose();
      onSaved(updated, 'حُفظت متابعة المطالبة', () => {
        // Dates come back as they were only if the status returns to before.
        void patch(before).then((u) => onSaved(u, 'أُعيدت المطالبة كما كانت')).catch((e) => onError(e.message));
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'تعذر الحفظ');
    } finally {
      setSaving(false);
    }
  };

  const dismiss = async () => {
    try {
      const updated = await patch({ dismissed: true });
      onClose();
      onSaved(updated, 'أُخرجت من القائمة — ليست مشكلة', () => {
        void patch({ dismissed: false }).then((u) => onSaved(u, 'أُعيدت إلى القائمة')).catch((e) => onError(e.message));
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'تعذر الحفظ');
    }
  };

  if (!issue) return <Shell open={false} onClose={onClose} title="" footer={null}>{null}</Shell>;
  const s = issue;
  const c = CARRIERS[s.carrier];
  const replied = ['replied', 'paid', 'rejected'].includes(form.claimStatus);
  const deliveredScan = s.type === 'notrecv' && moves?.find((m) => /DL|604|deliver|سُلّم|تم التسليم/i.test(`${m.code} ${m.label}`));
  const kv = (k: string, v: React.ReactNode) => (
    <>
      <span className={cn('text-[13px]', muted)}>{k}</span>
      <b className="font-semibold">{v}</b>
    </>
  );

  return (
    <Shell
      open
      onClose={onClose}
      title={<span dir="ltr"><Num>{s.trackingNumber}</Num></span>}
      description={<>{c.name} · جدة ← {s.destinationCity || '—'}</>}
      footer={
        <>
          <button type="button" className={btnPrimary} onClick={() => void save()} disabled={saving}>{saving ? 'جارٍ الحفظ…' : 'حفظ'}</button>
          {!s.reports.length && <button type="button" className={btnGhost} onClick={() => void dismiss()}>ليست مشكلة</button>}
          <button type="button" className={btnGhost} onClick={onClose}>إغلاق</button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <OriginBadge s={s} />
        <TypePill type={s.type} />
        <ClaimBadge s={s.claimStatus} />
        {isLateReply(s, now) && <Badge tone="new">ردّ متأخر</Badge>}
      </div>
      <div className={cn(card, 'grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 p-4')}>
        {kv('الشركة', c.name)}
        {kv('رقم الشحنة', <span dir="ltr"><Num>{s.trackingNumber}</Num></span>)}
        {kv('رقم الطلب', s.orderNumber ? <Num>{s.orderNumber}</Num> : '—')}
        {kv('المستلمة', <>{s.customerName || '—'}{s.customerPhone && <> · <Num>{displayPhone(s.customerPhone)}</Num></>}</>)}
        {kv('المسار', <>جدة ← {s.destinationCity || '—'}</>)}
        {kv('أُرسلت', s.sentAt ? fmtGregorian(s.sentAt) : '—')}
        {kv('المصدر', s.sources.join(' · ') || '—')}
      </div>
      {deliveredScan && deliveredScan.at && (
        <div className="rounded-xl border border-[#F0D49A] bg-[#FCEBCB] px-3.5 py-2 text-sm">
          <b className="me-1.5 text-[#9A5B00]">دليل للمطالبة</b>
          مسح «تم التسليم» مسجَّل لدى {c.name} بتاريخ {fmtGregorian(deliveredScan.at)}
        </div>
      )}

      <div className="-mb-1 mt-1 text-sm font-extrabold">ما رصده التطبيق</div>
      <div className={cn(card, 'p-4')}>
        {s.rule ? (
          <p className="mb-2.5">
            <b>{s.rule}</b>
            <br />
            <span className={cn('text-[13px]', muted)}>رُصدت {fmtGregorian(s.detectedAt)}</span>
          </p>
        ) : (
          <p className={cn('mb-2.5 text-[13px]', muted)}>لم تُرصد آليًا؛ سُجّلت من بلاغ.</p>
        )}
        {moves === null ? (
          <p className={cn('text-[13px]', muted)}>جارٍ تحميل المسحات…</p>
        ) : !moves.length ? (
          <p className={cn('text-[13px]', muted)}>لا مسحات لهذه الشحنة.</p>
        ) : (
          <ul className="grid gap-0 border-s-2 border-[#E7DCCB] ps-3.5">
            {moves.map((m, i) => (
              <li key={i} className={cn('relative py-1.5 text-sm before:absolute before:-start-[19px] before:top-3 before:size-2 before:rounded-full before:bg-[#C9B89E]', i === 0 && 'before:bg-[#8A6D47]')}>
                <b className="font-semibold">{m.label || m.description || m.code}</b> <span className={cn('text-xs', muted)} dir="ltr">{m.code}</span>
                {m.description && m.label && m.description !== m.label && <span className={cn('block text-[13px]', muted)}>{m.description}</span>}
                <small className={cn('block text-xs', muted)}>{[m.city, m.at && fmtGregorian(m.at), m.at && new Date(m.at).toLocaleTimeString('ar-SA-u-nu-latn', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' })].filter(Boolean).join(' · ')}</small>
              </li>
            ))}
          </ul>
        )}
      </div>

      {s.reports.length > 0 && (
        <>
          <div className="-mb-1 mt-1 text-sm font-extrabold">إفادات البلاغات</div>
          {s.reports.map((r) => (
            <div key={r.id} className="rounded-xl border-s-4 border-[#C9B89E] bg-white p-3.5 text-sm">
              {r.text}
              <div className={cn('mt-1.5 text-[13px]', muted)}>
                {[r.reportedBy, r.createdBy === 'maleha' ? 'مليحة' : r.createdBy].filter(Boolean).join(' · ')} · {fmtGregorian(r.createdAt)}
              </div>
              <Attachments items={r.attachments} />
            </div>
          ))}
          <EditLog edits={edits} />
        </>
      )}

      <div className="-mb-1 mt-1 text-sm font-extrabold">متابعة المطالبة</div>
      <div className={cn(card, 'grid gap-3 p-4')}>
        <div className="flex flex-wrap gap-2">
          {CLAIM_STATUSES.map((st) => (
            <Chip key={st.id} on={form.claimStatus === st.id} onClick={() => setForm((f) => ({ ...f, claimStatus: st.id }))}>{st.name}</Chip>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <label className="grid gap-1 text-[13px] font-bold">
            رقم البلاغ لدى الشركة
            <input className={inputCls} dir="ltr" value={form.claimTicket} onChange={(e) => setForm((f) => ({ ...f, claimTicket: e.target.value }))} />
          </label>
          <label className="grid gap-1 text-[13px] font-bold">
            قيمة المطالبة (ر.س)
            <input className={inputCls} dir="ltr" type="number" min={0} value={form.claimAmount} onChange={(e) => setForm((f) => ({ ...f, claimAmount: e.target.value }))} />
          </label>
          {form.claimStatus === 'paid' && (
            <label className="grid gap-1 text-[13px] font-bold">
              قيمة التعويض المستلم (ر.س)
              <input className={inputCls} dir="ltr" type="number" min={0} value={form.claimCompensation} onChange={(e) => setForm((f) => ({ ...f, claimCompensation: e.target.value }))} />
            </label>
          )}
          {replied && (
            <label className="col-span-full grid gap-1 text-[13px] font-bold">
              ردّ الشركة
              <textarea className={cn(inputCls, 'min-h-20')} value={form.claimReply} onChange={(e) => setForm((f) => ({ ...f, claimReply: e.target.value }))} />
            </label>
          )}
          <label className="col-span-full grid gap-1 text-[13px] font-bold">
            ملاحظة داخلية
            <textarea className={cn(inputCls, 'min-h-20')} value={form.claimNote} onChange={(e) => setForm((f) => ({ ...f, claimNote: e.target.value }))} />
          </label>
        </div>
        {s.claimFiledAt && (
          <p className={cn('text-[13px]', muted)}>
            رُفعت {fmtGregorian(s.claimFiledAt)}
            {s.claimRepliedAt && <> · رُدّت {fmtGregorian(s.claimRepliedAt)}</>}
          </p>
        )}
      </div>

      {related.length > 0 && (
        <>
          <div className="-mb-1 mt-1 text-sm font-extrabold">شكاوى العميلة على هذا الطلب</div>
          {related.map((r) => (
            <button key={r.id} type="button" className={cn(card, 'flex items-center gap-2.5 p-3 text-start hover:bg-[#FDFAF5]')} onClick={() => onOpenComplaint(r)}>
              <span className="min-w-0 flex-1">
                <b className="block">{categoryOf(r.category).name}</b>
                <small className={cn('text-xs', muted)}>{fmtGregorian(r.complaintDate)} · {creatorLabel(r)}</small>
              </span>
              <SeverityBadge severity={r.severity} />
              <StatusBadge c={r} />
            </button>
          ))}
        </>
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------- staff report

function ReportShipment({ open, onClose, onSaved, onError }: {
  open: boolean;
  onClose: () => void;
  onSaved: (issue: ShipmentIssueRecord) => void;
  onError: (msg: string) => void;
}) {
  const empty = { ref: '', type: '', description: '', reportedBy: '' };
  const [f, setF] = useState(empty);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    try {
      const ref = f.ref.trim();
      // Waybills have letters or 10+ digits; order numbers are shorter.
      const isAwb = /[A-Za-z]/.test(ref) || ref.replace(/\D/g, '').length >= 10;
      const res = await fetch('/api/complaints/shipments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isAwb ? { trackingNumber: ref } : { orderNumber: ref }),
          type: f.type || undefined,
          description: f.description,
          reportedBy: f.reportedBy || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ البلاغ');
      setF(empty);
      onSaved(data.issue);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'تعذر حفظ البلاغ');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-w-[520px] bg-[#F4EDE3]">
        <DialogTitle className="text-[19px] font-bold">بلاغ عن شحنة</DialogTitle>
        <div className="grid gap-3">
          <label className="grid gap-1 text-[13px] font-bold">
            رقم الشحنة أو رقم الطلب
            <input className={inputCls} dir="ltr" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} />
          </label>
          <label className="grid gap-1 text-[13px] font-bold">
            نوع المشكلة
            <select className={inputCls} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              <option value="">— حسب الرصد —</option>
              {SHIP_TYPES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-[13px] font-bold">
            ماذا حدث؟
            <textarea className={cn(inputCls, 'min-h-24')} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          </label>
          <label className="grid gap-1 text-[13px] font-bold">
            الموظفة
            <input className={inputCls} value={f.reportedBy} onChange={(e) => setF({ ...f, reportedBy: e.target.value })} />
          </label>
          <div className="flex gap-2">
            <button type="button" className={btnPrimary} disabled={saving || !f.ref.trim() || !f.description.trim()} onClick={() => void submit()}>
              {saving ? 'جارٍ الحفظ…' : 'حفظ البلاغ'}
            </button>
            <button type="button" className={btnGhost} onClick={onClose}>إلغاء</button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
