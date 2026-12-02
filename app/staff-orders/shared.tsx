'use client';

import { Badge } from '@/components/ui/badge';

export type StaffOrderItem = {
  id: string;
  productId: number;
  variantId: string | null;
  sku: string | null;
  productName: string;
  variantName: string | null;
  imageUrl: string | null;
  quantity: number;
  sallaPrice: number | null;
  cost: number | null;
  stockStatus: string | null;
  stockError: string | null;
};

export type StaffOrder = {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  note: string | null;
  totalCost: number | null;
  decidedByName: string | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  stockSyncStatus: string | null;
  createdAt: string;
  user: { id: string; name: string; username: string };
  items: StaffOrderItem[];
};

export type LedgerEntry = {
  id: string;
  type: 'ORDER_CHARGE' | 'SALARY_DEDUCTION' | 'ADJUSTMENT';
  amount: number;
  notes: string | null;
  createdAt: string;
  createdByName: string | null;
};

export const formatSar = (value: number) =>
  new Intl.NumberFormat('ar-SA', { style: 'currency', currency: 'SAR' }).format(value);

export const formatDate = (value: string) =>
  new Intl.DateTimeFormat('ar-SA', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Riyadh',
  }).format(new Date(value));

const statusMeta: Record<StaffOrder['status'], { label: string; className: string }> = {
  PENDING: { label: 'قيد المراجعة', className: 'bg-amber-100 text-amber-800' },
  APPROVED: { label: 'معتمد', className: 'bg-emerald-100 text-emerald-800' },
  REJECTED: { label: 'مرفوض', className: 'bg-red-100 text-red-800' },
  CANCELLED: { label: 'ملغي', className: 'bg-gray-100 text-gray-700' },
};

export function OrderStatusBadge({ status }: { status: StaffOrder['status'] }) {
  const meta = statusMeta[status];
  return <Badge className={meta.className}>{meta.label}</Badge>;
}

const stockMeta: Record<string, { label: string; className: string }> = {
  success: { label: 'تم خصم المخزون من سلة', className: 'bg-emerald-50 text-emerald-700' },
  partial: { label: 'خصم المخزون جزئياً', className: 'bg-amber-100 text-amber-800' },
  failed: { label: 'فشل خصم المخزون', className: 'bg-red-100 text-red-800' },
  pending: { label: 'جاري خصم المخزون', className: 'bg-sky-100 text-sky-800' },
};

export function StockSyncBadge({ status }: { status: string | null }) {
  if (!status) return null;
  const meta = stockMeta[status] ?? stockMeta.pending;
  return <Badge className={meta.className}>{meta.label}</Badge>;
}

export const ledgerTypeLabel: Record<LedgerEntry['type'], string> = {
  ORDER_CHARGE: 'طلب فساتين',
  SALARY_DEDUCTION: 'خصم من الراتب',
  ADJUSTMENT: 'تسوية',
};

export function BalanceAmount({ value, className = '' }: { value: number; className?: string }) {
  const color = value < 0 ? 'text-red-600' : value > 0 ? 'text-emerald-600' : 'text-gray-700';
  return (
    <span className={`${color} font-semibold tabular-nums ${className}`} dir="ltr">
      {formatSar(value)}
    </span>
  );
}

export function ItemLine({ item, children }: { item: StaffOrderItem; children?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-2">
      {item.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.imageUrl} alt="" className="h-14 w-14 shrink-0 rounded-md border object-cover" />
      ) : (
        <div className="h-14 w-14 shrink-0 rounded-md border bg-gray-50" />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{item.productName}</div>
        <div className="text-xs text-muted-foreground">
          {item.variantName ? `${item.variantName} · ` : ''}الكمية {item.quantity}
          {item.sku ? <span dir="ltr"> · {item.sku}</span> : null}
        </div>
        {item.stockStatus === 'failed' && item.stockError ? (
          <div className="text-xs text-red-600">{item.stockError}</div>
        ) : null}
      </div>
      {children}
    </div>
  );
}

export async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error((data as any)?.error || 'حدث خطأ غير متوقع');
  }
  return data as T;
}
