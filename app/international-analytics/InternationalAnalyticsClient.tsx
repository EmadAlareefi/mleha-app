'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, Download, Info, RefreshCcw, TrendingUp, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { InternationalReport } from '@/app/lib/international-analytics/types';
import { Bars, Breakdown, countBars, Empty, Funnel, Headline, Heatmap, Histogram, KpiList, orderBars, Panel, revenueBars, Stages, Trend } from './charts';
import { count, format } from './format';

const PRESETS = [
  ['7d', '7 أيام'],
  ['30d', '30 يوماً'],
  ['month', 'هذا الشهر'],
  ['90d', '90 يوماً'],
  ['12m', '12 شهراً'],
  ['custom', 'فترة مخصصة'],
] as const;

const TABS = [
  ['overview', 'نظرة عامة'],
  ['sales', 'المبيعات'],
  ['markets', 'الدول والمدن'],
  ['customers', 'العميلات والتسويق'],
  ['products', 'المنتجات'],
  ['delivery', 'الشحن والتوصيل'],
  ['returns', 'الإلغاء والمرتجعات'],
] as const;
type Tab = (typeof TABS)[number][0];

type Filters = { preset: string; from: string; to: string; country: string; courier: string };

const dateLabel = (iso: string) => new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(new Date(iso));
const timeLabel = (iso: string) => new Intl.DateTimeFormat('ar-SA-u-nu-latn', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh' }).format(new Date(iso));
/** The period's end is exclusive: midnight belongs to the day before. */
const lastDay = (iso: string) => dateLabel(new Date(Date.parse(iso) - 1).toISOString());

function queryOf(filters: Filters) {
  const params = new URLSearchParams({ preset: filters.preset });
  if (filters.preset === 'custom') {
    params.set('from', filters.from);
    params.set('to', filters.to);
  }
  if (filters.country) params.set('country', filters.country);
  if (filters.courier) params.set('courier', filters.courier);
  return params;
}

const INSIGHT_ICON = { good: TrendingUp, warn: AlertTriangle, info: Info };

export default function InternationalAnalyticsClient() {
  const initial = useSearchParams();
  const [filters, setFilters] = useState<Filters>(() => ({
    preset: PRESETS.some(([key]) => key === initial.get('preset')) ? initial.get('preset')! : '30d',
    from: initial.get('from') ?? '',
    to: initial.get('to') ?? '',
    country: initial.get('country') ?? '',
    courier: initial.get('courier') ?? '',
  }));
  const [tab, setTab] = useState<Tab>(() => TABS.find(([key]) => key === initial.get('tab'))?.[0] ?? 'overview');
  const [report, setReport] = useState<InternationalReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  const ready = filters.preset !== 'custom' || Boolean(filters.from && filters.to);

  const load = useCallback(async (fresh = false) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError(null);
    try {
      const params = queryOf(filters);
      if (fresh) params.set('fresh', '1');
      const response = await fetch(`/api/international-analytics?${params}`, { cache: 'no-store', signal: controller.signal });
      const data = await response.json();
      if (!data.success) throw new Error(data.error || 'تعذر التحميل');
      setReport(data.report);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : 'تعذر التحميل');
    }
    if (request.current === controller) setLoading(false);
  }, [filters]);

  useEffect(() => {
    if (ready) load();
    return () => request.current?.abort();
  }, [load, ready]);

  useEffect(() => {
    const params = queryOf(filters);
    if (tab !== 'overview') params.set('tab', tab);
    window.history.replaceState(null, '', `?${params}`);
  }, [filters, tab]);

  const set = (patch: Partial<Filters>) => setFilters((current) => ({ ...current, ...patch }));
  const pickCountry = (country: string) => set({ country });

  return (
    <div className="space-y-5" dir="rtl">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1 rounded-lg border bg-card p-1" role="group" aria-label="الفترة">
            {PRESETS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filters.preset === key}
                onClick={() => set({ preset: key })}
                className={cn('rounded-md px-3 py-1.5 text-sm font-semibold', filters.preset === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}
              >
                {label}
              </button>
            ))}
          </div>
          {filters.preset === 'custom' && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Input type="date" aria-label="من تاريخ" value={filters.from} onChange={(event) => set({ from: event.target.value })} className="w-36 bg-card" />
              إلى
              <Input type="date" aria-label="إلى تاريخ" value={filters.to} onChange={(event) => set({ to: event.target.value })} className="w-36 bg-card" />
            </div>
          )}
          <NativeSelect aria-label="الدولة" value={filters.country} onChange={(event) => set({ country: event.target.value })} className="bg-card">
            <option value="">كل الدول</option>
            {report?.filters.countries.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
            {filters.country && !report?.filters.countries.some((option) => option.key === filters.country) && <option value={filters.country}>{filters.country}</option>}
          </NativeSelect>
          <NativeSelect aria-label="شركة الشحن" value={filters.courier} onChange={(event) => set({ courier: event.target.value })} className="bg-card">
            <option value="">كل شركات الشحن</option>
            {report?.filters.couriers.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
            {filters.courier && !report?.filters.couriers.some((option) => option.key === filters.courier) && <option value={filters.courier}>{filters.courier}</option>}
          </NativeSelect>
          {(filters.country || filters.courier) && (
            <Button type="button" variant="ghost" size="sm" onClick={() => set({ country: '', courier: '' })}>
              <X className="size-4" /> إزالة التصفية
            </Button>
          )}
          <div className="mr-auto flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => load(true)} disabled={loading || !ready}>
              <RefreshCcw className={cn('size-4', loading && 'animate-spin')} /> تحديث
            </Button>
            {ready && (
              <Button asChild variant="outline" size="sm">
                <a href={`/api/international-analytics?${queryOf(filters)}&format=csv`} download>
                  <Download className="size-4" /> تصدير Excel
                </a>
              </Button>
            )}
          </div>
        </div>
        {report && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {dateLabel(report.period.from)} إلى {lastDay(report.period.to)}
            {report.previous
              ? `، مقارنة بالفترة ${dateLabel(report.previous.from)} إلى ${lastDay(report.previous.to)}`
              : '، بلا مقارنة لأن دولة التوصيل غير مسجلة على الطلبات قبل ديسمبر 2025'}
            . آخر تحديث {timeLabel(report.generatedAt)}.
          </p>
        )}
      </div>

      <nav className="flex gap-1 overflow-x-auto border-b" aria-label="أقسام التحليلات">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-current={tab === key ? 'page' : undefined}
            onClick={() => setTab(key)}
            className={cn('whitespace-nowrap px-3 py-2.5 text-sm font-semibold', tab === key ? 'text-foreground shadow-[inset_0_-3px_0_var(--primary)]' : 'text-muted-foreground hover:text-foreground')}
          >
            {label}
          </button>
        ))}
      </nav>

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
          <Button type="button" variant="outline" size="sm" onClick={() => load()}>إعادة المحاولة</Button>
        </div>
      )}
      {!ready && <Empty text="اختر تاريخ البداية والنهاية" />}
      {ready && !report && loading && (
        <div className="space-y-4" aria-label="جارٍ التحميل">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-32 rounded-xl bg-card/70" />)}</div>
          <Skeleton className="h-72 rounded-xl bg-card/70" />
        </div>
      )}
      {ready && report && (
        <div className={cn('space-y-5 transition-opacity', loading && 'opacity-50')} aria-busy={loading}>
          <Body tab={tab} report={report} pickCountry={pickCountry} />
        </div>
      )}
    </div>
  );
}

function Body({ tab, report, pickCountry }: { tab: Tab; report: InternationalReport; pickCountry: (country: string) => void }) {
  const { kpis } = report;
  const orders = kpis.headline.find((kpi) => kpi.key === 'orders')?.value ?? 0;

  switch (tab) {
    case 'overview':
      return (
        <>
          <Headline kpis={kpis.headline} />
          {report.insights.length > 0 && (
            <Panel title="أبرز ما في الفترة">
              <ul className="space-y-2.5">
                {report.insights.map((insight) => {
                  const Icon = INSIGHT_ICON[insight.tone];
                  return (
                    <li key={insight.text} className="flex items-start gap-2 text-sm leading-relaxed text-foreground">
                      <Icon className={cn('mt-1 size-4 shrink-0', insight.tone === 'good' ? 'text-emerald-700' : insight.tone === 'warn' ? 'text-amber-700' : 'text-sky-700')} aria-hidden />
                      {insight.text}
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}
          <Trend points={report.trend} granularity={report.granularity} />
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="المبيعات حسب الدولة"><Bars rows={revenueBars(report.countries)} kind="sar" limit={7} /></Panel>
            <Panel title="رحلة الطلب" note="كم طلباً وصل إلى كل مرحلة حتى الآن. الطلبات الحديثة ما زالت في الطريق."><Funnel rows={report.funnel} /></Panel>
          </div>
        </>
      );
    case 'sales':
      return (
        <>
          <Trend points={report.trend} granularity={report.granularity} />
          <Panel title="مؤشرات المبيعات"><KpiList kpis={kpis.sales} /></Panel>
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="توزيع قيمة الطلب" note="عدد الطلبات حسب قيمتها بالريال"><Histogram rows={report.valueBuckets} /></Panel>
            <Panel title="طريقة الدفع" note="عدد الطلبات"><Bars rows={orderBars(report.payments)} total={orders} limit={7} /></Panel>
          </div>
          <Panel title="العملات" note="المبالغ محوّلة إلى الريال"><Breakdown rows={report.currencies} name="العملة" columns={['orders', 'revenue', 'share', 'aov', 'cancel']} /></Panel>
          <Panel title="متى تطلب العميلات" note="بتوقيت الرياض. الأغمق أكثر طلبات."><Heatmap grid={report.heatmap} /></Panel>
        </>
      );
    case 'markets':
      return (
        <>
          <Panel title="مقارنة الدول" note="اضغط اسم الدولة لتصفية الصفحة عليها، أو عنوان العمود للترتيب">
            <Breakdown rows={report.countries} name="الدولة" columns={['orders', 'revenue', 'share', 'aov', 'shipping', 'fresh', 'delivery', 'cancel', 'returned', 'missing']} onPick={pickCountry} />
          </Panel>
          <Panel title="مؤشرات الأسواق"><KpiList kpis={kpis.markets} /></Panel>
          <Panel title="أعلى 20 مدينة"><Breakdown rows={report.cities} name="المدينة" columns={['orders', 'revenue', 'share', 'aov', 'delivery']} limit={10} /></Panel>
        </>
      );
    case 'customers':
      return (
        <>
          <Panel title="العميلات"><KpiList kpis={kpis.customers} /></Panel>
          <Panel title="التسويق"><KpiList kpis={kpis.marketing} /></Panel>
          <Panel title="مصدر الطلب"><Breakdown rows={report.sources} name="المصدر" columns={['orders', 'revenue', 'share', 'aov', 'fresh', 'cancel', 'returned']} /></Panel>
          <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
            <Panel title="التسويق بالعمولة" note="حسب رمز المسوّقة"><Breakdown rows={report.campaigns} name="الرمز" columns={['orders', 'revenue', 'aov', 'fresh']} /></Panel>
            <Panel title="الجهاز" note="عدد الطلبات"><Bars rows={orderBars(report.devices)} total={orders} /></Panel>
          </div>
        </>
      );
    case 'products':
      return (
        <>
          <Panel title="مؤشرات المنتجات"><KpiList kpis={kpis.products} /></Panel>
          <Panel title="الأكثر مبيعاً خارج السعودية" note="أعلى 25 منتجاً بعدد القطع">
            {report.products.length === 0 ? <Empty /> : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr className="border-b">
                      {['المنتج', 'القطع', 'الطلبات', 'القيمة', 'الدول', 'أكثر دولة'].map((title) => <th key={title} className="whitespace-nowrap py-2 pl-4 font-medium">{title}</th>)}
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {report.products.map((product) => (
                      <tr key={product.key} className="border-b last:border-0">
                        <td className="min-w-52 py-2.5 pl-4">
                          <span className="font-semibold text-foreground">{product.name}</span>
                          {product.sku && <span className="block text-xs text-muted-foreground" dir="ltr" style={{ textAlign: 'right' }}>{product.sku}</span>}
                        </td>
                        <td className="py-2.5 pl-4 font-bold">{count(product.units)}</td>
                        <td className="py-2.5 pl-4">{count(product.orders)}</td>
                        <td className="whitespace-nowrap py-2.5 pl-4">{format(product.revenue, 'sar')}</td>
                        <td className="py-2.5 pl-4">{count(product.countries)}</td>
                        <td className="whitespace-nowrap py-2.5 pl-4">{product.topCountry}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
          <Panel title="المقاسات الأكثر طلباً" note="عدد القطع"><Bars rows={countBars(report.sizes)} limit={12} /></Panel>
        </>
      );
    case 'delivery':
      return (
        <>
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="أين يذهب الوقت"><Stages rows={report.stages} /></Panel>
            <Panel title="كم يوماً حتى التسليم" note="عدد الطلبات المسلّمة حسب الأيام من تاريخ الطلب"><Histogram rows={report.deliveryBuckets} /></Panel>
          </div>
          <Panel title="مقارنة شركات الشحن" note="«سُلّم» للطلبات التي مضى عليها 14 يوماً أو أكثر. لكل شركة دول مختلفة، فقارنها بعد تصفية دولة واحدة.">
            <Breakdown rows={report.couriers} name="الشركة" columns={['orders', 'revenue', 'transit', 'transit90', 'delivery', 'delivered', 'returned', 'shipping']} />
          </Panel>
          <Panel title="طلبات تحتاج متابعة" note="لم تُشحن بعد 4 أيام، أو في الطريق منذ أكثر من 14 يوماً">
            {report.attention.total === 0 ? <Empty text="لا توجد طلبات متأخرة" /> : (
              <>
                <div className="max-h-[28rem] overflow-auto">
                  <table className="w-full text-right text-sm">
                    <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
                      <tr className="border-b">
                        {['الطلب', 'السبب', 'منذ', 'الدولة', 'الشحن', 'حالة سلة', 'القيمة'].map((title) => <th key={title} className="whitespace-nowrap py-2 pl-4 font-medium">{title}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {report.attention.rows.map((row) => (
                        <tr key={row.orderId} className="border-b last:border-0">
                          <td className="py-2.5 pl-4 font-semibold tabular-nums">{row.orderNumber}</td>
                          <td className="min-w-40 py-2.5 pl-4">{row.reason}</td>
                          <td className="whitespace-nowrap py-2.5 pl-4 tabular-nums">{row.days} يوم</td>
                          <td className="whitespace-nowrap py-2.5 pl-4">{row.country}</td>
                          <td className="whitespace-nowrap py-2.5 pl-4">{row.courier}</td>
                          <td className="whitespace-nowrap py-2.5 pl-4">{row.status}</td>
                          <td className="whitespace-nowrap py-2.5 pl-4 tabular-nums">{format(row.value, 'sar')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {report.attention.total > report.attention.rows.length && <p className="mt-2 text-xs text-muted-foreground">المعروض أقدم {report.attention.rows.length} من {report.attention.total}.</p>}
              </>
            )}
          </Panel>
          <Panel title="مؤشرات الشحن"><KpiList kpis={kpis.delivery} /></Panel>
          <Panel title="اكتمال بيانات العنوان"><KpiList kpis={kpis.quality} /></Panel>
        </>
      );
    case 'returns':
      return (
        <>
          <Panel title="مؤشرات الإلغاء والمرتجعات"><KpiList kpis={[...kpis.headline.filter((kpi) => kpi.key === 'cancelPct' || kpi.key === 'returnPct'), ...kpis.returns]} /></Panel>
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="أسباب الإرجاع والاستبدال" note="من طلبات الإرجاع في النظام"><Bars rows={countBars(report.returnReasons)} /></Panel>
            <Panel title="حالات الطلبات الآن"><Bars rows={countBars(report.statuses)} total={report.funnel[0]?.count} /></Panel>
          </div>
          <Panel title="حسب الدولة"><Breakdown rows={report.countries} name="الدولة" columns={['orders', 'cancel', 'returned', 'revenue']} onPick={pickCountry} /></Panel>
        </>
      );
  }
}
