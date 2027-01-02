'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Archive, Check, Download, ListChecks, Plus, Printer, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AppPageShell } from '@/components/dashboard/app-page-shell';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import {
  DEFAULT_ALERT_THRESHOLD,
  customerKeyOf,
  productKeyOf,
  productStats,
  sizeHot,
  tagCounts,
  type ComplaintRecord,
} from '@/app/lib/complaints/rules';
import type { Carrier, ExpectedDays, ShipmentIssueRecord } from '@/app/lib/complaints/shipping-rules';
import { complaintsCsv, downloadCsv, fmtHijriMonth, fmtMonth, groupByCustomer, SEVERITY_WEIGHT, displayPhone } from './shared';
import { AlertsStrip, CategoryRing, complaintAlerts, Kpis, TopProducts, Trend } from './_components/overview';
import { ShippingTab, shipmentsCsv } from './_components/shipping-tab';
import { BulkBar, CustomerList, statusMatch, type StatusFilter } from './_components/customer-list';
import { ProductsTab } from './_components/products-tab';
import { CustomerSheet, ProductSheet, type ResolutionChange } from './_components/drawers';
import { ReviewQueue } from './_components/review-queue';
import { AddComplaint } from './_components/add-complaint';
import { ArchiveDialog } from './_components/archive-dialog';
import { EditComplaint } from './_components/edit-complaint';
import { btnGhost, btnPrimary, muted, Num } from './_components/ui';

type Toast = { msg: string; undo?: () => void } | null;

const ALERT_TEXT: Record<string, string> = {
  sent: 'وصل المنتج حد التنبيه وأُرسل تنبيه واتساب',
  failed: 'وصل المنتج حد التنبيه لكن تعذر إرسال واتساب',
  not_configured: 'وصل المنتج حد التنبيه (رقم التنبيه أو القالب غير مضبوط في الإعدادات)',
};

export default function ComplaintsPage() {
  const { data: session } = useSession();
  const user = session?.user as { role?: string; roles?: string[] } | undefined;
  const isAdmin = user?.role === 'admin' || !!user?.roles?.includes('admin');

  const [complaints, setComplaints] = useState<ComplaintRecord[]>([]);
  const [threshold, setThreshold] = useState(DEFAULT_ALERT_THRESHOLD);
  const [fixes, setFixes] = useState<Record<string, string>>({});
  const [ships, setShips] = useState<ShipmentIssueRecord[]>([]);
  const [shipTotals, setShipTotals] = useState<Record<Carrier, number>>({ smsa: 0, ajex: 0, other: 0 });
  const [expectedDays, setExpectedDays] = useState<ExpectedDays | null>(null);
  const [shipError, setShipError] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [tab, setTab] = useState<'main' | 'prod' | 'ship'>('main');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [tag, setTag] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openCustomer, setOpenCustomer] = useState<string | null>(null);
  const [openProduct, setOpenProduct] = useState<string | null>(null);
  const [queue, setQueue] = useState<ComplaintRecord[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ComplaintRecord | null>(null);
  const [showArchive, setShowArchive] = useState(false);
  const [toast, setToast] = useState<Toast>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chipsRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      // Shipments load on their own so a carrier hiccup never hides the complaints.
      const shipsLoad = fetch('/api/complaints/shipments?days=120', { cache: 'no-store' })
        .then(async (r) => {
          const d = await r.json();
          if (!r.ok) throw new Error(d.error || 'تعذر تحميل مشاكل الشحن');
          setShips(d.issues);
          setShipTotals(d.totals);
          setExpectedDays(d.expectedDays);
          setShipError('');
        })
        .catch((e) => setShipError(e instanceof Error ? e.message : 'تعذر تحميل مشاكل الشحن'));
      const res = await fetch('/api/complaints?days=120', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تحميل الشكاوى');
      setComplaints(data.complaints);
      setThreshold(data.threshold);
      setFixes(data.fixes ?? {});
      setNow(new Date(data.now));
      await shipsLoad;
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'تعذر تحميل الشكاوى');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const showToast = useCallback((t: Toast) => {
    setToast(t);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  }, []);

  /** Applies a review (or its undo) locally after the server accepts it. */
  const postReview = useCallback(async (ids: string[], note: string | null, undo = false) => {
    const res = await fetch('/api/complaints/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, note, undo }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast({ msg: data.error || 'تعذر حفظ المراجعة' });
      return false;
    }
    const at = new Date().toISOString();
    const reviewer = (session?.user as { name?: string } | undefined)?.name ?? null;
    setComplaints((list) =>
      list.map((c) =>
        ids.includes(c.id)
          ? undo
            ? { ...c, status: 'new', reviewedAt: null, reviewedBy: null, reviewNote: null, resolution: null, resolutionGiven: null }
            : c.status === 'new'
              ? { ...c, status: 'reviewed', reviewedAt: at, reviewedBy: reviewer, reviewNote: note, resolution: 'proc', resolutionGiven: null }
              : c
          : c
      )
    );
    return true;
  }, [session, showToast]);

  const review = useCallback(async (ids: string[], note: string | null) => {
    const pending = complaints.filter((c) => ids.includes(c.id) && c.status === 'new').map((c) => c.id);
    if (!pending.length) return false;
    const ok = await postReview(pending, note);
    if (ok) {
      showToast({
        msg: pending.length > 1 ? `تمت مراجعة ${pending.length} شكاوى` : 'تمت المراجعة',
        undo: () => {
          void postReview(pending, null, true);
          setToast(null);
        },
      });
    }
    return ok;
  }, [complaints, postReview, showToast]);

  const setResolution = useCallback(async (c: ComplaintRecord, change: ResolutionChange) => {
    const res = await fetch(`/api/complaints/${c.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(change),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast({ msg: data.error || 'تعذر حفظ الحالة' });
      return;
    }
    setComplaints((list) => list.map((x) => (x.id === c.id ? data.complaint : x)));
  }, [showToast]);

  const setFix = useCallback(async (productKey: string, fixed: boolean) => {
    const res = await fetch('/api/complaints/product-fix', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productKey, fixed }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast({ msg: data.error || 'تعذر الحفظ' });
      return;
    }
    setFixes((f) => {
      const next = { ...f };
      if (data.fixedAt) next[productKey] = data.fixedAt;
      else delete next[productKey];
      return next;
    });
    showToast({ msg: fixed ? 'سُجّل تاريخ الإصلاح' : 'أُلغي تسجيل الإصلاح' });
  }, [showToast]);

  const shipSaved = useCallback((issue: ShipmentIssueRecord, msg: string, undo?: () => void) => {
    setShips((list) => (list.some((x) => x.id === issue.id) ? list.map((x) => (x.id === issue.id ? issue : x)) : [issue, ...list]));
    showToast({ msg, undo: undo ? () => { undo(); setToast(null); } : undefined });
  }, [showToast]);

  const archive = useCallback(async (c: ComplaintRecord, archived: boolean): Promise<boolean> => {
    const res = await fetch(`/api/complaints/${c.id}/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast({ msg: data.error || 'تعذر الحفظ' });
      return false;
    }
    setComplaints((list) => {
      const rest = list.filter((x) => x.id !== c.id);
      return archived ? rest : [data.complaint, ...rest];
    });
    showToast(
      archived
        ? { msg: 'أُرشفت الشكوى', undo: () => { void archive(c, false); } }
        : { msg: 'أُعيدت الشكوى إلى القائمة' }
    );
    return true;
  }, [showToast]);

  // ---------------------------------------------------------------- derived
  const newItems = useMemo(() => complaints.filter((c) => c.status === 'new'), [complaints]);
  const products = useMemo(() => productStats(complaints, now), [complaints, now]);
  const over = products.filter((p) => p.n >= threshold);
  const hotSize = useMemo(() => {
    for (const p of products) {
      const h = sizeHot(p.items);
      if (h) return { product: p, ...h };
    }
    return null;
  }, [products]);
  const tags = useMemo(() => tagCounts(complaints), [complaints]);
  const shipsNew = ships.filter((x) => !x.dismissed && x.claimStatus === 'new').length;
  const allGroups = useMemo(() => groupByCustomer(complaints, now), [complaints, now]);

  const rows = useMemo(() => {
    const q = query.trim();
    const digits = q.replace(/\D/g, '');
    const matches = (c: ComplaintRecord) => {
      if (category !== 'all' && c.category !== category) return false;
      if (tag && !c.tags.includes(tag)) return false;
      if (!q) return true;
      const hay = [c.customerName, c.customerPhone, displayPhone(c.customerPhone), c.orderNumber, c.sku, c.productName, ...c.tags].join(' ').toLowerCase();
      return hay.includes(q.toLowerCase()) || (digits.length >= 4 && (c.customerPhone ?? '').replace(/\D/g, '').includes(digits.replace(/^0/, '')));
    };
    return groupByCustomer(complaints.filter(matches), now)
      .filter((g) => statusMatch(g, status))
      .sort((a, b) => Number(b.newCount > 0) - Number(a.newCount > 0) || b.last.localeCompare(a.last));
  }, [complaints, now, query, category, status, tag]);

  const customer = openCustomer ? allGroups.find((g) => g.key === openCustomer) ?? null : null;
  const product = openProduct ? products.find((p) => p.key === openProduct) ?? null : null;
  const productAll = openProduct ? complaints.filter((c) => productKeyOf(c) === openProduct) : [];
  // A product with no complaints in the last 30 days is still openable from a complaint.
  const productView = product ?? (productAll.length
    ? { key: openProduct!, sku: productAll[0].sku, name: productAll[0].productName || productAll[0].sku || 'منتج', imageUrl: productAll.find((c) => c.productImageUrl)?.productImageUrl ?? null, items: [], n: 0 }
    : null);

  const selectedNewIds = allGroups.filter((g) => selected.has(g.key)).flatMap((g) => g.items.filter((c) => c.status === 'new').map((c) => c.id));

  const startReview = () => {
    const q = [...newItems].sort((a, b) => (SEVERITY_WEIGHT[a.severity] ?? 1) - (SEVERITY_WEIGHT[b.severity] ?? 1) || b.complaintDate.localeCompare(a.complaintDate));
    if (q.length) setQueue(q);
  };

  const exportCsv = () => downloadCsv(complaintsCsv(complaints), `complaints-${now.toISOString().slice(0, 10)}.csv`);
  const exportShipCsv = () => downloadCsv(shipmentsCsv(ships), `shipping-${now.toISOString().slice(0, 10)}.csv`);

  const tabBtn = (k: 'main' | 'prod' | 'ship', label: string, count?: number) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === k}
      onClick={() => setTab(k)}
      className={cn(
        'inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-[9px] px-[18px] py-2.5 font-bold max-md:flex-1 max-md:justify-center max-md:px-1 max-md:text-sm',
        tab === k ? 'bg-white text-[#2B2118] shadow-[0_1px_2px_rgba(60,40,10,.06),0_4px_14px_rgba(60,40,10,.05)]' : muted
      )}
    >
      {label}
      {!!count && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#B3261E] px-1.5 text-xs text-white"><Num>{count}</Num></span>}
    </button>
  );

  return (
    <AppPageShell
      title="الشكاوى"
      subtitle={`${fmtMonth(now)} · ${fmtHijriMonth(now)}`}
      contentClassName="flex flex-1 flex-col bg-[#F4EDE3] p-4 pb-32 md:p-6 md:pb-32 print:bg-white"
    >
      <div dir="rtl" className="text-[15px] leading-normal text-[#2B2118]">
        <div className="mx-auto max-w-[1180px]">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex max-w-full overflow-auto rounded-xl bg-[#F0E6D6] p-1 max-md:flex max-md:w-full" role="tablist">
              {tabBtn('main', 'الشكاوى')}
              {tabBtn('prod', 'المنتجات', over.length)}
              {tabBtn('ship', 'الشحن', shipsNew)}
            </div>
            <div className="flex flex-wrap items-center gap-2 print:hidden max-md:w-full">
              <button type="button" className={cn(btnGhost, 'px-3')} onClick={() => void load()} aria-label="تحديث" title="تحديث" disabled={loading}>
                <RefreshCw className={cn('size-[18px]', loading && 'animate-spin')} />
              </button>
              <DropdownMenu dir="rtl">
                <DropdownMenuTrigger asChild>
                  <button type="button" className={btnGhost}>
                    <Download className="size-[18px]" />
                    تصدير
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={exportCsv}>الشكاوى — Excel (CSV)</DropdownMenuItem>
                  <DropdownMenuItem onSelect={exportShipCsv}>مشاكل الشحن — Excel (CSV)</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => window.print()}>
                    <Printer className="size-4" />
                    طباعة / PDF
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {isAdmin && tab !== 'ship' && (
                <button type="button" className={btnGhost} onClick={() => setShowArchive(true)}>
                  <Archive className="size-[18px]" />
                  الأرشيف
                </button>
              )}
              {tab !== 'ship' && (
                <>
                  <button type="button" className={btnGhost} onClick={() => setAdding(true)}>
                    <Plus className="size-[18px]" />
                    إضافة شكوى
                  </button>
                  <button type="button" className={btnPrimary} onClick={startReview} disabled={!newItems.length}>
                    {newItems.length ? <ListChecks className="size-[18px]" /> : <Check className="size-[18px]" />}
                    {newItems.length ? <>مراجعة الجديدة <Num>{newItems.length}</Num></> : 'لا شكاوى جديدة'}
                  </button>
                </>
              )}
            </div>
          </div>

          {loadError && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#F1BDB9] bg-[#FBE3E1] px-4 py-3 text-[#B3261E]">
              {loadError}
              <button type="button" className="font-bold underline" onClick={() => void load()}>إعادة المحاولة</button>
            </div>
          )}

          {loading && !complaints.length ? (
            <div className={cn('py-24 text-center', muted)}>جارٍ تحميل الشكاوى…</div>
          ) : tab === 'main' ? (
            <section>
              <AlertsStrip items={complaintAlerts({ newItems, over, hotSize, onReview: startReview, onOpenProduct: setOpenProduct })} />
              <Kpis list={complaints} now={now} />
              <div className="mb-4 grid grid-cols-[1.1fr_1fr] gap-3.5 max-[900px]:grid-cols-1">
                <CategoryRing
                  list={complaints}
                  now={now}
                  onPick={(cat) => {
                    setCategory(cat);
                    chipsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }}
                />
                <TopProducts products={products} threshold={threshold} onOpen={setOpenProduct} onAll={() => setTab('prod')} />
              </div>
              <Trend dates={complaints.map((c) => c.complaintDate)} now={now} />
              <div ref={chipsRef}>
                <CustomerList
                  allGroups={allGroups}
                  rows={rows}
                  query={query}
                  onQuery={setQuery}
                  category={category}
                  onCategory={setCategory}
                  status={status}
                  onStatus={setStatus}
                  tags={tags}
                  tag={tag}
                  onTag={setTag}
                  selected={selected}
                  onSelect={(keys, on) =>
                    setSelected((s) => {
                      const next = new Set(s);
                      keys.forEach((k) => (on ? next.add(k) : next.delete(k)));
                      return next;
                    })
                  }
                  onOpen={setOpenCustomer}
                  onReviewGroup={(g) => void review(g.items.filter((c) => c.status === 'new').map((c) => c.id), null)}
                />
              </div>
            </section>
          ) : tab === 'prod' ? (
            <section>
              <ProductsTab products={products} threshold={threshold} fixes={fixes} now={now} onOpen={setOpenProduct} />
            </section>
          ) : (
            <section>
              {shipError && (
                <div className="mb-4 rounded-xl border border-[#F1BDB9] bg-[#FBE3E1] px-4 py-3 text-[#B3261E]">{shipError}</div>
              )}
              <ShippingTab
                issues={ships}
                totals={shipTotals}
                expectedDays={expectedDays}
                complaints={complaints}
                now={now}
                onSaved={shipSaved}
                onError={(msg) => showToast({ msg })}
                onExpectedDays={(cfg) => {
                  setExpectedDays(cfg);
                  showToast({ msg: 'حُفظت المدد — تُطبَّق في الفحص القادم' });
                }}
                onOpenComplaint={(c) => setOpenCustomer(allGroups.find((g) => g.items.some((x) => x.id === c.id))?.key ?? null)}
              />
            </section>
          )}
        </div>

        {tab === 'main' && (
          <BulkBar
            count={selected.size}
            newCount={selectedNewIds.length}
            onReview={() => {
              void review(selectedNewIds, null);
              setSelected(new Set());
            }}
            onClear={() => setSelected(new Set())}
          />
        )}

        <CustomerSheet
          group={customer}
          onClose={() => setOpenCustomer(null)}
          onReview={(ids, note) => void review(ids, note)}
          onResolution={(c, change) => void setResolution(c, change)}
          onOpenProduct={(c) => {
            const key = productKeyOf(c);
            if (!key) return;
            setOpenCustomer(null);
            setOpenProduct(key);
          }}
          onEdit={isAdmin ? setEditing : undefined}
          onArchive={isAdmin ? (c) => void archive(c, true) : undefined}
        />
        {editing && (
          <EditComplaint
            key={editing.id}
            complaint={editing}
            onClose={() => setEditing(null)}
            onSaved={(saved) => {
              setComplaints((list) => list.map((x) => (x.id === saved.id ? saved : x)));
              // A new order can move the complaint to another customer: follow it.
              setOpenCustomer((open) => (open ? customerKeyOf(saved) : open));
              showToast({ msg: 'حُفظ التعديل' });
            }}
          />
        )}
        {showArchive && <ArchiveDialog onClose={() => setShowArchive(false)} onRestore={(c) => archive(c, false)} />}
        <ProductSheet
          product={productView}
          all={productAll}
          threshold={threshold}
          now={now}
          fixedAt={openProduct ? fixes[openProduct] ?? null : null}
          onFix={(fixed) => openProduct && void setFix(openProduct, fixed)}
          onClose={() => setOpenProduct(null)}
          onOpenComplaint={(c) => {
            setOpenProduct(null);
            setOpenCustomer(allGroups.find((g) => g.items.some((x) => x.id === c.id))?.key ?? null);
          }}
        />
        <ReviewQueue queue={queue} onClose={() => setQueue(null)} onReview={(id, note) => postReview([id], note)} />
        <AddComplaint
          open={adding}
          onClose={() => setAdding(false)}
          onCreated={(c, alert, uploadError) => {
            setComplaints((list) => [c, ...list]);
            showToast({ msg: uploadError ? `حُفظت الشكوى — ${uploadError}` : ALERT_TEXT[alert] ? `حُفظت الشكوى — ${ALERT_TEXT[alert]}` : 'حُفظت الشكوى' });
          }}
        />

        {toast && (
          <div className="fixed inset-x-5 bottom-5 z-[60] mx-auto flex max-w-[420px] items-center justify-between gap-3.5 rounded-xl bg-[#2B2118] px-4 py-3 text-white" role="status">
            <span>{toast.msg}</span>
            {toast.undo && (
              <button type="button" className="font-extrabold text-[#F3D9A8]" onClick={toast.undo}>تراجع</button>
            )}
          </div>
        )}
      </div>
    </AppPageShell>
  );
}
