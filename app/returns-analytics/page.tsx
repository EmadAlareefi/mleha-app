'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { endOfDay, endOfMonth, startOfDay, startOfMonth } from 'date-fns';
import { arSA } from 'date-fns/locale';
import type { DateRange } from 'react-day-picker';
import { AppPageShell } from '@/components/dashboard/app-page-shell';
import { EmptyState, LoadingState } from '@/components/dashboard/states';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  ArrowDownRight,
  BarChart3,
  CalendarDays,
  Filter,
  RefreshCcw,
  Search,
  TrendingUp,
} from 'lucide-react';
import { STATUS_COLORS, STATUS_LABELS } from '@/app/lib/returns/status';
import { FALLBACK_RETURN_REASON_LABEL, RETURN_REASON_LABELS } from '@/lib/returns/reasons';

interface ReturnItem {
  id: string;
  productName: string;
  productSku?: string | null;
  variantName?: string | null;
  quantity?: number | null;
  price?: number | string | null;
}

interface ReturnRequest {
  id: string;
  orderNumber: string | null;
  type: 'return' | 'exchange';
  status: string;
  reason?: string | null;
  reasonDetails?: string | null;
  adminNotes?: string | null;
  customerName?: string | null;
  createdAt: string;
  totalRefundAmount?: number | string | null;
  /** SAR per one unit of the request's currency (1 for SAR). */
  feeExchangeRate?: number | string | null;
  items: ReturnItem[];
}

interface ReasonStat {
  id: string;
  label: string;
  total: number;
  percentage: number;
  trend: number;
}

interface AggregatedItem {
  sku: string;
  name: string;
  totalQuantity: number;
  totalValue: number;
  reasons: string[];
  salesQuantity: number | null;
  ratePercentage: number | null;
}

interface ReportRow {
  id: string;
  sku: string;
  orderNumber: string;
  type: 'return' | 'exchange';
  reason: string;
  amount: number;
  status: string;
  resolution: string;
  customer: string;
  createdAt: string;
}

const ITEMS_PAGE_SIZE = 10;

const FALLBACK_REASON = FALLBACK_RETURN_REASON_LABEL;
const REASON_LABELS = RETURN_REASON_LABELS;
const numberFormatter = new Intl.NumberFormat('ar-SA-u-nu-latn');
const currencyFormatter = new Intl.NumberFormat('ar-SA-u-nu-latn', {
  style: 'currency',
  currency: 'SAR',
  maximumFractionDigits: 0,
});
const dateFormatter = new Intl.DateTimeFormat('ar-SA-u-nu-latn', {
  calendar: 'gregory',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

const normalizeSku = (value?: string | null): string => {
  const trimmed = value?.trim();
  return trimmed ? trimmed.toUpperCase() : '';
};

const normalizeReason = (value?: string | null): string => {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : FALLBACK_REASON;
};

const getReasonLabel = (value: string): string => {
  const trimmed = value?.trim() || '';
  if (!trimmed) {
    return FALLBACK_REASON;
  }
  const lowered = trimmed.toLowerCase();
  return REASON_LABELS[trimmed] || REASON_LABELS[lowered] || trimmed;
};

const parseAmount = (value: number | string | null | undefined): number => {
  const numeric = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(numeric) ? numeric : 0;
};

const getItemQuantity = (item: ReturnItem): number => {
  const quantity = Number(item.quantity ?? 1);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
};

const getItemValue = (item: ReturnItem): number => {
  return parseAmount(item.price) * getItemQuantity(item);
};

const getSarRate = (request: ReturnRequest): number => parseAmount(request.feeExchangeRate) || 1;

/** Refund value in SAR; the stored amounts are in the order's currency. */
const getRequestRefundValue = (request: ReturnRequest): number => {
  if (request.type !== 'return') {
    return 0;
  }
  const directRefund = parseAmount(request.totalRefundAmount);
  if (directRefund > 0) {
    return directRefund * getSarRate(request);
  }
  return request.items.reduce((total, item) => total + getItemValue(item), 0) * getSarRate(request);
};

const computeTrend = (current: number, previous: number): number => {
  if (previous === 0) {
    return current > 0 ? 100 : 0;
  }
  return Math.round(((current - previous) / previous) * 100);
};

const formatCurrency = (value: number) => currencyFormatter.format(Math.round(value));
const formatNumber = (value: number) => numberFormatter.format(Math.round(value));
const formatDate = (value: string) => dateFormatter.format(new Date(value));

export default function ReturnsAnalyticsPage() {
  const [dateRange, setDateRange] = useState<DateRange>(() => {
    const today = new Date();
    return { from: startOfMonth(today), to: endOfMonth(today) };
  });
  const [selectedReasons, setSelectedReasons] = useState<string[]>([]);
  const [searchSku, setSearchSku] = useState('');
  const [refundedItemsPage, setRefundedItemsPage] = useState(1);
  const [exchangedItemsPage, setExchangedItemsPage] = useState(1);
  const [returnRequests, setReturnRequests] = useState<ReturnRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [salesBySku, setSalesBySku] = useState<Record<string, number>>({});
  const [salesLoading, setSalesLoading] = useState(true);
  const [salesError, setSalesError] = useState('');
  const [salesMissingCount, setSalesMissingCount] = useState(0);

  const loadRequests = useCallback(
    async (options?: { silent?: boolean }) => {
      setError('');
      if (options?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const response = await fetch('/api/returns/list?limit=500');
        const data = await response.json();
        if (!response.ok || !data.success) {
          throw new Error(data.error || 'تعذر جلب البيانات');
        }
        setReturnRequests(data.data || []);
      } catch (err) {
        console.error('Failed to load return analytics data', err);
        setError('تعذر جلب بيانات المرتجعات. حاول مجدداً.');
      } finally {
        if (options?.silent) {
          setRefreshing(false);
        } else {
          setLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const dateRangeMeta = useMemo(() => {
    const from = dateRange.from || new Date();
    const to = dateRange.to || from;
    const startDate = startOfDay(from <= to ? from : to);
    const endDate = endOfDay(from <= to ? to : from);
    const durationMs = endDate.getTime() - startDate.getTime() + 1;
    const previousEndMs = startDate.getTime() - 1;
    return {
      startDate,
      endDate,
      startMs: startDate.getTime(),
      endMs: endDate.getTime(),
      previousStartMs: previousEndMs - durationMs + 1,
      previousEndMs,
    };
  }, [dateRange]);

  useEffect(() => {
    let cancelled = false;
    const loadSales = async () => {
      setSalesError('');
      setSalesLoading(true);
      try {
        const params = new URLSearchParams({
          from: dateRangeMeta.startDate.toISOString(),
          to: dateRangeMeta.endDate.toISOString(),
        });
        const response = await fetch(`/api/returns/sales-by-sku?${params.toString()}`);
        const data = await response.json();
        if (!response.ok || !data.success) {
          throw new Error(data.error || 'تعذر جلب بيانات المبيعات');
        }
        if (!cancelled) {
          setSalesBySku(data.data?.bySku || {});
          setSalesMissingCount(Number(data.data?.ordersStillMissing) || 0);
        }
      } catch (err) {
        console.error('Failed to load sales-by-sku data', err);
        if (!cancelled) {
          setSalesError('تعذر جلب عدد المبيعات لكل SKU. سيتم عرض المرتجعات بدون نسبة المبيعات.');
          setSalesBySku({});
        }
      } finally {
        if (!cancelled) {
          setSalesLoading(false);
        }
      }
    };
    loadSales();
    return () => {
      cancelled = true;
    };
  }, [dateRangeMeta]);

  const dateRangeLabel = useMemo(() => {
    if (dateRangeMeta.startDate.toDateString() === dateRangeMeta.endDate.toDateString()) {
      return formatDate(dateRangeMeta.startDate.toISOString());
    }
    return `${formatDate(dateRangeMeta.startDate.toISOString())} – ${formatDate(
      dateRangeMeta.endDate.toISOString()
    )}`;
  }, [dateRangeMeta]);

  const timeframeRequests = useMemo(() => {
    return returnRequests.filter((request) => {
      const createdAt = new Date(request.createdAt).getTime();
      if (Number.isNaN(createdAt)) {
        return false;
      }
      return createdAt >= dateRangeMeta.startMs && createdAt <= dateRangeMeta.endMs;
    });
  }, [returnRequests, dateRangeMeta]);

  const previousRequests = useMemo(() => {
    return returnRequests.filter((request) => {
      const createdAt = new Date(request.createdAt).getTime();
      if (Number.isNaN(createdAt)) {
        return false;
      }
      return (
        createdAt >= dateRangeMeta.previousStartMs &&
        createdAt <= dateRangeMeta.previousEndMs
      );
    });
  }, [returnRequests, dateRangeMeta]);

  const reasonStats = useMemo<ReasonStat[]>(() => {
    const currentCounts = new Map<string, number>();
    const previousCounts = new Map<string, number>();

    timeframeRequests.forEach((request) => {
      const reason = normalizeReason(request.reason);
      currentCounts.set(reason, (currentCounts.get(reason) || 0) + 1);
    });

    previousRequests.forEach((request) => {
      const reason = normalizeReason(request.reason);
      previousCounts.set(reason, (previousCounts.get(reason) || 0) + 1);
    });

    const total = timeframeRequests.length || 1;

    return Array.from(currentCounts.entries())
      .map(([reason, count]) => {
        const prevCount = previousCounts.get(reason) || 0;
        return {
          id: reason,
          label: getReasonLabel(reason),
          total: count,
          percentage: Math.round((count / total) * 100),
          trend: computeTrend(count, prevCount),
        };
      })
      .sort((a, b) => b.total - a.total);
  }, [timeframeRequests, previousRequests]);

  const reasonLabelMap = useMemo(() => {
    return reasonStats.reduce((acc, stat) => {
      acc[stat.id] = stat.label;
      return acc;
    }, {} as Record<string, string>);
  }, [reasonStats]);

  useEffect(() => {
    setSelectedReasons((previousSelection) => {
      const validReasons = previousSelection.filter((reason) => reasonLabelMap[reason]);
      return validReasons.length === previousSelection.length ? previousSelection : validReasons;
    });
  }, [reasonLabelMap]);

  const filteredRequests = useMemo(() => {
    return timeframeRequests.filter((request) => {
      if (!selectedReasons.length) {
        return true;
      }
      const reason = normalizeReason(request.reason);
      return selectedReasons.includes(reason);
    });
  }, [timeframeRequests, selectedReasons]);

  const previousFilteredRequests = useMemo(() => {
    return previousRequests.filter((request) => {
      if (!selectedReasons.length) {
        return true;
      }
      const reason = normalizeReason(request.reason);
      return selectedReasons.includes(reason);
    });
  }, [previousRequests, selectedReasons]);

  const summaryMetrics = useMemo(() => {
    const returnsCount = filteredRequests.filter((request) => request.type === 'return').length;
    const exchangesCount = filteredRequests.filter((request) => request.type === 'exchange').length;
    const refundValue = filteredRequests.reduce(
      (total, request) => total + getRequestRefundValue(request),
      0
    );

    const previousReturns = previousFilteredRequests.filter(
      (request) => request.type === 'return'
    ).length;
    const previousExchanges = previousFilteredRequests.filter(
      (request) => request.type === 'exchange'
    ).length;
    const previousRefundValue = previousFilteredRequests.reduce(
      (total, request) => total + getRequestRefundValue(request),
      0
    );

    return {
      returnsCount,
      exchangesCount,
      refundValue,
      trends: {
        returns: computeTrend(returnsCount, previousReturns),
        exchanges: computeTrend(exchangesCount, previousExchanges),
        refund: computeTrend(refundValue, previousRefundValue),
      },
    };
  }, [filteredRequests, previousFilteredRequests]);

  const aggregateItems = useCallback(
    (type: 'return' | 'exchange'): AggregatedItem[] => {
      const map = new Map<
        string,
        { sku: string; name: string; totalQuantity: number; totalValue: number; reasons: Map<string, number> }
      >();

      filteredRequests
        .filter((request) => request.type === type)
        .forEach((request) => {
          const reason = normalizeReason(request.reason);
          request.items.forEach((item) => {
            const name = (item.productName || item.variantName || 'منتج غير معروف').trim();
            const sku = item.productSku?.trim() || '';
            const key = sku || `${type}:${name}`;
            const quantity = getItemQuantity(item);
            const value = getItemValue(item);
            if (quantity <= 0 && value <= 0) {
              return;
            }
            const entry =
              map.get(key) ||
              {
                sku: sku || 'غير متوفر',
                name,
                totalQuantity: 0,
                totalValue: 0,
                reasons: new Map<string, number>(),
              };
            entry.totalQuantity += quantity;
            entry.totalValue += value;
            entry.reasons.set(reason, (entry.reasons.get(reason) || 0) + quantity);
            map.set(key, entry);
          });
        });

      return Array.from(map.values())
        .sort((a, b) => b.totalQuantity - a.totalQuantity)
        .map((entry) => {
          const normalizedSku = entry.sku !== 'غير متوفر' ? normalizeSku(entry.sku) : '';
          const salesQuantity = normalizedSku ? salesBySku[normalizedSku] ?? 0 : null;
          const ratePercentage =
            salesQuantity && salesQuantity > 0
              ? Math.round((entry.totalQuantity / salesQuantity) * 100)
              : null;
          return {
            sku: entry.sku,
            name: entry.name,
            totalQuantity: entry.totalQuantity,
            totalValue: entry.totalValue,
            reasons: Array.from(entry.reasons.entries())
              .sort((a, b) => b[1] - a[1])
              .map(([reasonLabel]) => reasonLabel)
              .slice(0, 3),
            salesQuantity,
            ratePercentage,
          };
        });
    },
    [filteredRequests, salesBySku]
  );

  const mostRefundedItems = useMemo(() => aggregateItems('return'), [aggregateItems]);
  const mostExchangedItems = useMemo(() => aggregateItems('exchange'), [aggregateItems]);

  const refundedItemsTotalPages = Math.max(
    1,
    Math.ceil(mostRefundedItems.length / ITEMS_PAGE_SIZE)
  );
  const exchangedItemsTotalPages = Math.max(
    1,
    Math.ceil(mostExchangedItems.length / ITEMS_PAGE_SIZE)
  );

  useEffect(() => {
    setRefundedItemsPage((prev) => Math.min(prev, refundedItemsTotalPages));
  }, [refundedItemsTotalPages]);

  useEffect(() => {
    setExchangedItemsPage((prev) => Math.min(prev, exchangedItemsTotalPages));
  }, [exchangedItemsTotalPages]);

  const paginatedRefundedItems = useMemo(
    () =>
      mostRefundedItems.slice(
        (refundedItemsPage - 1) * ITEMS_PAGE_SIZE,
        refundedItemsPage * ITEMS_PAGE_SIZE
      ),
    [mostRefundedItems, refundedItemsPage]
  );

  const paginatedExchangedItems = useMemo(
    () =>
      mostExchangedItems.slice(
        (exchangedItemsPage - 1) * ITEMS_PAGE_SIZE,
        exchangedItemsPage * ITEMS_PAGE_SIZE
      ),
    [mostExchangedItems, exchangedItemsPage]
  );

  const reportRows = useMemo<ReportRow[]>(() => {
    return filteredRequests.flatMap((request) => {
      const reason = normalizeReason(request.reason);
      return request.items.map((item) => {
        const id = `${request.id}-${item.id}`;
        const sku = item.productSku?.trim() || 'غير متوفر';
        const amount = getItemValue(item) * getSarRate(request);
        const resolution =
          request.adminNotes?.trim() ||
          request.reasonDetails?.trim() ||
          (request.type === 'exchange'
            ? 'بانتظار اكتمال الاستبدال'
            : 'بانتظار معالجة الاسترداد');

        return {
          id,
          sku,
          orderNumber: request.orderNumber || 'غير متوفر',
          type: request.type,
          reason,
          amount,
          status: request.status || 'pending_review',
          resolution,
          customer: request.customerName || 'عميل غير معروف',
          createdAt: request.createdAt,
        };
      });
    });
  }, [filteredRequests]);

  const filteredReports = useMemo(() => {
    const normalizedQuery = searchSku.trim().toLowerCase();
    return [...reportRows]
      .sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
      .filter((row) => {
        if (!normalizedQuery) {
          return true;
        }
        return row.sku.toLowerCase().includes(normalizedQuery);
      });
  }, [reportRows, searchSku]);

  const reasonSummaryText = selectedReasons.length
    ? `يتم عرض البيانات بناءً على (${selectedReasons
        .map((reason) => reasonLabelMap[reason] || reason)
        .join('، ')})`
    : 'يتم عرض جميع أسباب الإرجاع والاستبدال';

  const toggleReason = (reason: string) => {
    setSelectedReasons((prev) =>
      prev.includes(reason) ? prev.filter((value) => value !== reason) : [...prev, reason]
    );
  };

  const clearReasons = () => setSelectedReasons([]);

  return (
    <AppPageShell
        title="تحليل المرتجعات"
        subtitle="فلترة الأسباب، مراقبة المنتجات الحرجة، والبحث بالـ SKU اعتماداً على بيانات ReturnRequest"
        contentClassName="flex flex-1 flex-col gap-6 p-4 md:p-6"
      >
        <section className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-xs uppercase tracking-[0.35em] text-slate-400">تقرير الملخص</p>
              <h1 className="text-2xl font-semibold text-slate-900">لوحة تحليل المرتجعات</h1>
              <p className="mt-1 text-sm text-slate-500">
                {`تعرض هذه الصفحة أداء المرتجعات والاستبدالات للفترة ${dateRangeLabel}. ${reasonSummaryText}.`}
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="text-sm text-slate-500">
                <p className="font-medium text-slate-700">الفترة الزمنية</p>
                <p>{dateRangeLabel}</p>
              </div>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full justify-start font-normal sm:w-auto"
                  >
                    <CalendarDays className="h-4 w-4" />
                    {dateRangeLabel}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-auto p-0">
                  <Calendar
                    mode="range"
                    selected={dateRange}
                    onSelect={(range) => {
                      if (range?.from) {
                        setDateRange(range);
                      }
                    }}
                    defaultMonth={dateRange.from}
                    numberOfMonths={2}
                    locale={arSA}
                  />
                </PopoverContent>
              </Popover>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || refreshing}
                onClick={() => loadRequests({ silent: true })}
              >
                <RefreshCcw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                تحديث البيانات
              </Button>
            </div>
          </div>
          {(loading || error || salesError || salesMissingCount > 0) && (
            <div className="mt-4 flex flex-col gap-2">
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              {salesError && (
                <Alert variant="destructive">
                  <AlertDescription>{salesError}</AlertDescription>
                </Alert>
              )}
              {salesMissingCount > 0 && (
                <Alert>
                  <AlertDescription>
                    تعذر جلب بيانات المبيعات لـ {formatNumber(salesMissingCount)} طلب ضمن هذه الفترة، وقد تكون نسبة الإرجاع/الاستبدال تقريبية.
                  </AlertDescription>
                </Alert>
              )}
              {loading && <LoadingState label="جاري تحميل بيانات المرتجعات..." />}
            </div>
          )}
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            <Card className="border-indigo-100 bg-indigo-50/60 text-indigo-900">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">طلبات الإرجاع</CardTitle>
                <BarChart3 className="h-5 w-5 text-indigo-500" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold">
                  {formatNumber(summaryMetrics.returnsCount)}
                </div>
                <p
                  className={`mt-1 flex items-center text-xs ${
                    summaryMetrics.trends.returns >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  <TrendingUp className="ms-1 h-4 w-4" />
                  {summaryMetrics.trends.returns >= 0 ? '+' : ''}
                  {summaryMetrics.trends.returns}‎% مقارنة بالفترة السابقة
                </p>
              </CardContent>
            </Card>
            <Card className="border-sky-100 bg-sky-50/60 text-sky-900">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">طلبات الاستبدال</CardTitle>
                <TrendingUp className="h-5 w-5 text-sky-500" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold">
                  {formatNumber(summaryMetrics.exchangesCount)}
                </div>
                <p
                  className={`mt-1 text-xs ${
                    summaryMetrics.trends.exchanges >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {summaryMetrics.trends.exchanges >= 0 ? '+' : ''}
                  {summaryMetrics.trends.exchanges}‎% مقارنة بالفترة السابقة
                </p>
              </CardContent>
            </Card>
            <Card className="border-emerald-100 bg-emerald-50/60 text-emerald-900">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">القيمة المستردة</CardTitle>
                <ArrowDownRight className="h-5 w-5 text-emerald-500" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold">{formatCurrency(summaryMetrics.refundValue)}</div>
                <p
                  className={`mt-1 text-xs ${
                    summaryMetrics.trends.refund >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {summaryMetrics.trends.refund >= 0 ? '+' : ''}
                  {summaryMetrics.trends.refund}‎% مقارنة بالفترة السابقة
                </p>
              </CardContent>
            </Card>
          </div>
        </section>

        <Card className="border-slate-100">
          <CardHeader className="flex flex-col gap-4 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Filter className="h-5 w-5 text-indigo-500" />
                فلاتر أسباب الإرجاع والاستبدال
              </CardTitle>
              <CardDescription>
                حدد الأسباب لمتابعة تأثيرها على المنتجات والتقارير في الأسفل
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {selectedReasons.length > 0 && (
                <p className="text-sm text-slate-500">
                  تم تفعيل {formatNumber(selectedReasons.length)} أسباب
                </p>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={clearReasons}
                disabled={selectedReasons.length === 0}
                className="rounded-full border border-slate-200 px-3 text-slate-600 hover:text-slate-900 disabled:opacity-50"
              >
                <RefreshCcw className="h-4 w-4" />
                إعادة التعيين
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            {reasonStats.length === 0 ? (
              <EmptyState
                title="لا توجد أسباب مسجلة"
                description="جرّب اختيار فترة زمنية أطول أو تحديث البيانات."
              />
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {reasonStats.map((reason) => {
                  const isSelected = selectedReasons.includes(reason.id);
                  const trendColor =
                    reason.trend > 0
                      ? 'text-emerald-600'
                      : reason.trend < 0
                        ? 'text-rose-600'
                        : 'text-slate-500';
                  return (
                    <Button
                      key={reason.id}
                      type="button"
                      variant="outline"
                      aria-pressed={isSelected}
                      onClick={() => toggleReason(reason.id)}
                      className={`!h-auto w-full flex flex-col items-start justify-start rounded-2xl border-2 px-4 py-3 text-right ${
                        isSelected
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-900 shadow-sm'
                          : 'border-slate-200 bg-white text-slate-900'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold">{reason.label}</p>
                          <p className="text-xs text-slate-500">
                            {formatNumber(reason.total)} حالة • {reason.percentage}‎%
                          </p>
                        </div>
                        <span className={`text-xs font-medium ${trendColor}`}>
                          {reason.trend >= 0 ? '+' : ''}
                          {reason.trend}‎%
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-slate-500">
                        اضغط لضم أو استبعاد هذا السبب من الجداول أدناه
                      </p>
                    </Button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Card className="border-slate-100">
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-lg">أكثر المنتجات إرجاعاً</CardTitle>
                <CardDescription>يتم ترتيب المنتجات بناءً على عدد وحدات الإرجاع المسجلة</CardDescription>
              </div>
              {mostRefundedItems.length > 0 && (
                <p className="text-sm text-slate-500">
                  {formatNumber(mostRefundedItems.length)} SKU
                </p>
              )}
            </CardHeader>
            <CardContent className="pt-0">
              {mostRefundedItems.length === 0 ? (
                <p className="text-sm text-slate-500">
                  لا توجد منتجات بارزة ضمن الفترة الحالية بعد تطبيق الفلاتر.
                </p>
              ) : (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>المنتج</TableHead>
                        <TableHead>SKU</TableHead>
                        <TableHead>وحدات الإرجاع</TableHead>
                        <TableHead>المبيعات</TableHead>
                        <TableHead>نسبة الإرجاع</TableHead>
                        <TableHead>القيمة المستردة</TableHead>
                        <TableHead>أبرز الأسباب</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedRefundedItems.map((item) => (
                        <TableRow key={`refund-${item.sku}-${item.name}`}>
                          <TableCell>
                            <p className="font-medium text-slate-900">{item.name}</p>
                          </TableCell>
                          <TableCell className="font-mono text-sm text-slate-600">{item.sku}</TableCell>
                          <TableCell className="font-semibold text-slate-900">
                            {formatNumber(item.totalQuantity)}
                          </TableCell>
                          <TableCell className="text-sm text-slate-600">
                            {salesLoading ? (
                              <span className="text-slate-400">...</span>
                            ) : item.salesQuantity !== null ? (
                              formatNumber(item.salesQuantity)
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </TableCell>
                          <TableCell>
                            {salesLoading ? (
                              <span className="text-xs text-slate-400">...</span>
                            ) : item.ratePercentage !== null ? (
                              <Badge
                                className={
                                  item.ratePercentage >= 20
                                    ? 'border border-rose-100 bg-rose-50 text-rose-700'
                                    : item.ratePercentage >= 10
                                      ? 'border border-amber-100 bg-amber-50 text-amber-700'
                                      : 'border border-emerald-100 bg-emerald-50 text-emerald-700'
                                }
                              >
                                {item.ratePercentage}‎%
                              </Badge>
                            ) : (
                              <span className="text-xs text-slate-400">لا تتوفر بيانات مبيعات</span>
                            )}
                          </TableCell>
                          <TableCell className="text-sm text-slate-600">
                            {formatCurrency(item.totalValue)}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-2">
                              {item.reasons.map((reason) => {
                                const displayReason = reasonLabelMap[reason] || getReasonLabel(reason);
                                return (
                                  <Badge
                                    key={`refund-reason-${item.sku}-${reason}`}
                                    variant="outline"
                                  >
                                    {displayReason}
                                  </Badge>
                                );
                              })}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {refundedItemsTotalPages > 1 && (
                    <div className="mt-4 flex items-center justify-between gap-3">
                      <p className="text-xs text-slate-500">
                        صفحة {formatNumber(refundedItemsPage)} من {formatNumber(refundedItemsTotalPages)}
                      </p>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setRefundedItemsPage((prev) => Math.max(1, prev - 1))}
                          disabled={refundedItemsPage === 1}
                        >
                          السابق
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setRefundedItemsPage((prev) => Math.min(refundedItemsTotalPages, prev + 1))
                          }
                          disabled={refundedItemsPage === refundedItemsTotalPages}
                        >
                          التالي
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          <Card className="border-slate-100">
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-lg">أكثر المنتجات استبدالاً</CardTitle>
                <CardDescription>
                  ساعد فرق المخزون على تجهيز المقاسات أو الألوان المطلوبة بناءً على سجل الاستبدالات
                </CardDescription>
              </div>
              {mostExchangedItems.length > 0 && (
                <p className="text-sm text-slate-500">
                  {formatNumber(mostExchangedItems.length)} SKU
                </p>
              )}
            </CardHeader>
            <CardContent className="pt-0">
              {mostExchangedItems.length === 0 ? (
                <p className="text-sm text-slate-500">
                  لا توجد منتجات استبدال بارزة ضمن الفترة الحالية بعد تطبيق الفلاتر.
                </p>
              ) : (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>المنتج</TableHead>
                        <TableHead>SKU</TableHead>
                        <TableHead>وحدات الاستبدال</TableHead>
                        <TableHead>المبيعات</TableHead>
                        <TableHead>نسبة الاستبدال</TableHead>
                        <TableHead>القيمة</TableHead>
                        <TableHead>أبرز الأسباب</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedExchangedItems.map((item) => (
                        <TableRow key={`exchange-${item.sku}-${item.name}`}>
                          <TableCell>
                            <p className="font-medium text-slate-900">{item.name}</p>
                          </TableCell>
                          <TableCell className="font-mono text-sm text-slate-600">{item.sku}</TableCell>
                          <TableCell className="font-semibold text-slate-900">
                            {formatNumber(item.totalQuantity)}
                          </TableCell>
                          <TableCell className="text-sm text-slate-600">
                            {salesLoading ? (
                              <span className="text-slate-400">...</span>
                            ) : item.salesQuantity !== null ? (
                              formatNumber(item.salesQuantity)
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </TableCell>
                          <TableCell>
                            {salesLoading ? (
                              <span className="text-xs text-slate-400">...</span>
                            ) : item.ratePercentage !== null ? (
                              <Badge
                                className={
                                  item.ratePercentage >= 20
                                    ? 'border border-rose-100 bg-rose-50 text-rose-700'
                                    : item.ratePercentage >= 10
                                      ? 'border border-amber-100 bg-amber-50 text-amber-700'
                                      : 'border border-emerald-100 bg-emerald-50 text-emerald-700'
                                }
                              >
                                {item.ratePercentage}‎%
                              </Badge>
                            ) : (
                              <span className="text-xs text-slate-400">لا تتوفر بيانات مبيعات</span>
                            )}
                          </TableCell>
                          <TableCell className="text-sm text-slate-600">
                            {formatCurrency(item.totalValue)}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-2">
                              {item.reasons.map((reason) => {
                                const displayReason = reasonLabelMap[reason] || getReasonLabel(reason);
                                return (
                                  <Badge
                                    key={`exchange-reason-${item.sku}-${reason}`}
                                    variant="outline"
                                  >
                                    {displayReason}
                                  </Badge>
                                );
                              })}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {exchangedItemsTotalPages > 1 && (
                    <div className="mt-4 flex items-center justify-between gap-3">
                      <p className="text-xs text-slate-500">
                        صفحة {formatNumber(exchangedItemsPage)} من {formatNumber(exchangedItemsTotalPages)}
                      </p>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setExchangedItemsPage((prev) => Math.max(1, prev - 1))}
                          disabled={exchangedItemsPage === 1}
                        >
                          السابق
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setExchangedItemsPage((prev) => Math.min(exchangedItemsTotalPages, prev + 1))
                          }
                          disabled={exchangedItemsPage === exchangedItemsTotalPages}
                        >
                          التالي
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="border-slate-100">
          <CardHeader className="border-b border-slate-100 pb-4">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Search className="h-5 w-5 text-slate-500" />
                  تقرير البحث بالـ SKU
                </CardTitle>
                <CardDescription>
                  ابحث عن أي طلب إرجاع أو استبدال لمعرفة الحالة الحالية والمسار المالي
                </CardDescription>
              </div>
              <p className="text-sm text-slate-500">
                النتائج متأثرة بالفترة الزمنية الحالية وفلاتر الأسباب المختارة
              </p>
            </div>
            <div className="mt-4 flex flex-col gap-3 md:flex-row md:items-center">
              <div className="flex-1">
                <label className="mb-2 block text-sm font-medium text-slate-700">
                  ابحث باستخدام رمز SKU
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute inset-y-0 right-3 my-auto h-4 w-4 text-slate-400" />
                  <Input
                    value={searchSku}
                    onChange={(event) => setSearchSku(event.target.value)}
                    placeholder="مثال: DRS-4821"
                    className="rounded-2xl border-slate-200 pe-4 ps-10"
                  />
                </div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                <p className="font-medium text-slate-700">الحالة</p>
                <p>
                  {filteredReports.length > 0
                    ? `${formatNumber(filteredReports.length)} نتائج مطابقة`
                    : loading
                      ? 'جاري تحميل النتائج...'
                      : 'لا يوجد نتائج للمعايير الحالية'}
                </p>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            {filteredReports.length === 0 ? (
              loading ? (
                <LoadingState label="نقوم بتحميل بيانات المرتجعات، يرجى الانتظار لحظات." />
              ) : (
                <EmptyState
                  title="لا توجد نتائج"
                  description="لا توجد طلبات تطابق SKU أو أسباب التصفية الحالية. جرّب رمزاً آخر أو أزل بعض الفلاتر."
                />
              )
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>SKU</TableHead>
                    <TableHead>الطلب</TableHead>
                    <TableHead>النوع</TableHead>
                    <TableHead>السبب</TableHead>
                    <TableHead>المبلغ</TableHead>
                    <TableHead>الحالة</TableHead>
                    <TableHead>التاريخ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredReports.map((row) => {
                    const statusLabel = STATUS_LABELS[row.status] || row.status;
                    const statusClass =
                      STATUS_COLORS[row.status] || 'border border-slate-200 bg-slate-50 text-slate-600';
                    return (
                      <TableRow key={row.id}>
                        <TableCell className="font-mono text-sm text-slate-600">{row.sku}</TableCell>
                        <TableCell>
                          <p className="font-medium text-slate-900">{row.orderNumber}</p>
                          <p className="text-xs text-slate-500">{row.customer}</p>
                          <p className="text-xs text-slate-500">{row.resolution}</p>
                        </TableCell>
                        <TableCell>
                          <Badge
                            className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                              row.type === 'return'
                                ? 'border border-rose-100 bg-rose-50 text-rose-700'
                                : 'border border-sky-100 bg-sky-50 text-sky-700'
                            }`}
                          >
                            {row.type === 'return' ? 'إرجاع' : 'استبدال'}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">
                            {reasonLabelMap[row.reason] || getReasonLabel(row.reason)}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-medium text-slate-900">
                          {formatCurrency(row.amount)}
                        </TableCell>
                        <TableCell>
                          <Badge className={statusClass}>
                            {statusLabel}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm text-slate-600">{formatDate(row.createdAt)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
    </AppPageShell>
  );
}
