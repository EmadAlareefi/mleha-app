/** Shapes shared by the international analytics server code and page. */

export type Format = 'int' | 'sar' | 'pct' | 'hours' | 'dec' | 'kg';
export type Better = 'up' | 'down' | 'none';

export type Kpi = {
  key: string;
  label: string;
  hint?: string;
  format: Format;
  better: Better;
  value: number | null;
  previous: number | null;
};

export type KpiGroup = 'headline' | 'sales' | 'markets' | 'customers' | 'marketing' | 'products' | 'delivery' | 'quality' | 'returns';

/** One line of a breakdown (country, courier, source...). Money in SAR. */
export type BreakdownRow = {
  key: string;
  label: string;
  orders: number;
  previousOrders: number | null;
  revenue: number;
  previousRevenue: number | null;
  /** Share of the breakdown's revenue, 0–100. */
  share: number;
  aov: number | null;
  shippingPerOrder: number | null;
  newCustomerPct: number | null;
  cancelPct: number | null;
  returnPct: number | null;
  deliveredPct: number | null;
  deliveryMedianHours: number | null;
  transitMedianHours: number | null;
  transitP90Hours: number | null;
  missingInfoPct: number | null;
};

export type ProductRow = { key: string; sku: string; name: string; units: number; orders: number; revenue: number; countries: number; topCountry: string };
export type CountRow = { key: string; label: string; count: number };
export type TrendPoint = { label: string; orders: number; revenue: number; aov: number | null; deliveryHours: number | null };
export type StageRow = { key: string; label: string; count: number; medianHours: number | null; p90Hours: number | null };
export type AttentionRow = { orderId: string; orderNumber: string; country: string; courier: string; status: string; reason: string; days: number; value: number };

export type InternationalReport = {
  generatedAt: string;
  period: { label: string; from: string; to: string; days: number };
  previous: { label: string; from: string; to: string } | null;
  granularity: 'day' | 'week' | 'month';
  filters: { countries: Array<{ key: string; label: string }>; couriers: Array<{ key: string; label: string }> };
  kpis: Record<KpiGroup, Kpi[]>;
  insights: Array<{ tone: 'good' | 'warn' | 'info'; text: string }>;
  trend: TrendPoint[];
  funnel: CountRow[];
  stages: StageRow[];
  countries: BreakdownRow[];
  cities: BreakdownRow[];
  currencies: BreakdownRow[];
  couriers: BreakdownRow[];
  sources: BreakdownRow[];
  campaigns: BreakdownRow[];
  payments: BreakdownRow[];
  devices: BreakdownRow[];
  statuses: CountRow[];
  products: ProductRow[];
  sizes: CountRow[];
  valueBuckets: CountRow[];
  deliveryBuckets: CountRow[];
  returnReasons: CountRow[];
  /** [weekday 0=Sunday][hour] in Riyadh time. */
  heatmap: number[][];
  attention: { total: number; rows: AttentionRow[] };
};

/** One international order, already stripped of names, phones and addresses. Money in SAR; times in epoch ms. */
export type Fact = {
  orderId: string;
  orderNumber: string;
  placedAt: number;
  country: string;
  city: string;
  status: string;
  statusName: string;
  pendingPayment: boolean;
  currency: string;
  total: number;
  shipping: number;
  tax: number;
  discount: number;
  refunded: number;
  payment: string;
  source: string;
  campaign: string;
  device: string;
  courier: string;
  weightKg: number | null;
  customer: string | null;
  returning: boolean;
  missing: string[];
  items: Array<{ key: string; sku: string; name: string; qty: number; revenue: number }>;
  sizes: Array<{ size: string; qty: number }>;
  packedAt: number | null;
  labelAt: number | null;
  shippedAt: number | null;
  deliveredAt: number | null;
  returns: Array<{ type: string; status: string; reason: string }>;
  infoRequest: { sentAt: number | null; submittedAt: number | null; status: string; holdActive: boolean } | null;
  approvedAsIs: boolean;
  doNotShip: boolean;
  shippingProblem: boolean;
  complaints: number;
  carrierIssues: number;
};

/** The whole store (Saudi + international) over the same period, for shares and comparisons. */
export type StoreTotals = { orders: number; revenue: number; canceled: number; placed: number };
