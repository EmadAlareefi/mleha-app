'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Minus, Plus, Search, ShoppingBag, Trash2 } from 'lucide-react';
import { AppPageShell } from '@/components/dashboard/app-page-shell';
import { EmptyState, LoadingState } from '@/components/dashboard/states';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import {
  BalanceAmount,
  ItemLine,
  OrderStatusBadge,
  formatDate,
  formatSar,
  ledgerTypeLabel,
  readJson,
  type LedgerEntry,
  type StaffOrder,
} from './shared';

type SearchVariant = {
  id: string;
  name: string;
  sku: string | null;
  price: number | null;
  availableQuantity: number | null;
};

type SearchProduct = {
  id: number;
  name: string;
  sku: string | null;
  imageUrl: string | null;
  price: number | null;
  availableQuantity: number | null;
  variants: SearchVariant[];
};

type CartLine = {
  key: string;
  productId: number;
  variantId: string | null;
  productName: string;
  variantName: string | null;
  imageUrl: string | null;
  price: number | null;
  available: number | null;
  quantity: number;
};

type MyOrdersResponse = {
  orders: StaffOrder[];
  balance: number;
  transactions: LedgerEntry[];
  canManage: boolean;
  canOrder: boolean;
};

const MAX_QTY = 5;

export default function StaffOrdersPage() {
  const { toast } = useToast();
  const [data, setData] = useState<MyOrdersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<SearchProduct[] | null>(null);

  const [cart, setCart] = useState<CartLine[]>([]);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [cancelId, setCancelId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError('');
      const response = await fetch('/api/staff-orders', { cache: 'no-store' });
      setData(await readJson<MyOrdersResponse>(response));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الطلبات');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    if (q.length < 2) return;
    setSearching(true);
    try {
      const response = await fetch(`/api/staff-orders/products?q=${encodeURIComponent(q)}`);
      const body = await readJson<{ products: SearchProduct[] }>(response);
      setResults(body.products);
    } catch (err) {
      toast({ title: 'تعذر البحث', description: err instanceof Error ? err.message : '', variant: 'destructive' });
    } finally {
      setSearching(false);
    }
  };

  const addToCart = (product: SearchProduct, variant: SearchVariant | null) => {
    const key = `${product.id}:${variant?.id ?? ''}`;
    setCart((previous) => {
      const existing = previous.find((line) => line.key === key);
      if (existing) {
        return previous.map((line) =>
          line.key === key ? { ...line, quantity: Math.min(line.quantity + 1, MAX_QTY, line.available ?? MAX_QTY) } : line
        );
      }
      return [
        ...previous,
        {
          key,
          productId: product.id,
          variantId: variant?.id ?? null,
          productName: product.name,
          variantName: variant?.name ?? null,
          imageUrl: product.imageUrl,
          price: variant?.price ?? product.price,
          available: variant ? variant.availableQuantity : product.availableQuantity,
          quantity: 1,
        },
      ];
    });
    toast({ title: 'تمت الإضافة', description: `${product.name}${variant ? ` - ${variant.name}` : ''}` });
  };

  const changeQty = (key: string, delta: number) =>
    setCart((previous) =>
      previous
        .map((line) =>
          line.key === key
            ? { ...line, quantity: Math.min(line.quantity + delta, MAX_QTY, line.available ?? MAX_QTY) }
            : line
        )
        .filter((line) => line.quantity > 0)
    );

  const cartTotal = useMemo(
    () => cart.reduce((sum, line) => sum + (line.price ?? 0) * line.quantity, 0),
    [cart]
  );

  const submit = async () => {
    if (cart.length === 0) return;
    setSubmitting(true);
    try {
      const response = await fetch('/api/staff-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: cart.map((line) => ({ productId: line.productId, variantId: line.variantId, quantity: line.quantity })),
          note,
        }),
      });
      await readJson(response);
      toast({ title: 'تم إرسال الطلب', description: 'سيتم مراجعته من الإدارة' });
      setCart([]);
      setNote('');
      setResults(null);
      setQuery('');
      await load();
    } catch (err) {
      toast({ title: 'تعذر إرسال الطلب', description: err instanceof Error ? err.message : '', variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  const cancelOrder = async () => {
    if (!cancelId) return;
    const id = cancelId;
    setCancelId(null);
    try {
      const response = await fetch(`/api/staff-orders/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel' }),
      });
      await readJson(response);
      toast({ title: 'تم إلغاء الطلب' });
      await load();
    } catch (err) {
      toast({ title: 'تعذر الإلغاء', description: err instanceof Error ? err.message : '', variant: 'destructive' });
    }
  };

  if (loading) {
    return (
      <AppPageShell title="طلب فساتين للموظفين">
        <LoadingState />
      </AppPageShell>
    );
  }

  return (
    <AppPageShell
      title="طلب فساتين للموظفين"
      subtitle="اطلب فساتين لك، وبعد اعتماد الإدارة تُخصم التكلفة من راتبك"
      contentClassName="space-y-6"
    >
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {data?.canManage ? (
        <div className="flex justify-end">
          <Button asChild variant="outline">
            <Link href="/staff-orders/manage">إدارة طلبات الموظفين</Link>
          </Button>
        </div>
      ) : null}

      {data && !data.canOrder ? (
        <Alert>
          <AlertDescription>هذه الخدمة متاحة لحسابات الموظفين فقط.</AlertDescription>
        </Alert>
      ) : null}

      {data?.canOrder ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardDescription>رصيدي</CardDescription>
              <CardTitle className="text-3xl">
                <BalanceAmount value={data.balance} />
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                {data.balance < 0 ? 'مبلغ مستحق يُخصم من الراتب' : 'لا يوجد مبلغ مستحق'}
              </p>
            </CardHeader>
            <CardContent>
              {data.transactions.length === 0 ? (
                <p className="text-sm text-muted-foreground">لا توجد حركات بعد.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {data.transactions.slice(0, 10).map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-2 py-2">
                      <div className="min-w-0">
                        <div className="font-medium">{ledgerTypeLabel[entry.type]}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          {formatDate(entry.createdAt)}
                          {entry.notes ? ` · ${entry.notes}` : ''}
                        </div>
                      </div>
                      <BalanceAmount value={entry.amount} />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>طلب جديد</CardTitle>
              <CardDescription>ابحث عن الفستان واختر المقاس، ثم أرسل الطلب للمراجعة.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={search} className="flex gap-2">
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="اسم الفستان أو SKU"
                />
                <Button type="submit" disabled={searching || query.trim().length < 2}>
                  <Search />
                  {searching ? 'جاري البحث...' : 'بحث'}
                </Button>
              </form>

              {results !== null ? (
                results.length === 0 ? (
                  <p className="text-sm text-muted-foreground">لا توجد نتائج.</p>
                ) : (
                  <div className="max-h-[28rem] space-y-3 overflow-y-auto">
                    {results.map((product) => (
                      <div key={product.id} className="flex gap-3 rounded-lg border p-3">
                        {product.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={product.imageUrl} alt="" className="h-20 w-20 shrink-0 rounded-md object-cover" />
                        ) : (
                          <div className="h-20 w-20 shrink-0 rounded-md bg-gray-50" />
                        )}
                        <div className="min-w-0 flex-1 space-y-2">
                          <div>
                            <div className="font-medium">{product.name}</div>
                            {product.price !== null ? (
                              <div className="text-xs text-muted-foreground">{formatSar(product.price)}</div>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {product.variants.length > 0 ? (
                              product.variants.map((variant) => {
                                const out = variant.availableQuantity !== null && variant.availableQuantity <= 0;
                                return (
                                  <Button
                                    key={variant.id}
                                    size="sm"
                                    variant="outline"
                                    disabled={out}
                                    onClick={() => addToCart(product, variant)}
                                    title={out ? 'نفدت الكمية' : `المتوفر: ${variant.availableQuantity ?? '—'}`}
                                  >
                                    {variant.name}
                                    {out ? ' (نفد)' : ''}
                                  </Button>
                                );
                              })
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={product.availableQuantity !== null && product.availableQuantity <= 0}
                                onClick={() => addToCart(product, null)}
                              >
                                <Plus />
                                إضافة
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : null}

              <div className="space-y-3 rounded-lg border bg-gray-50/60 p-3">
                <div className="flex items-center gap-2 font-medium">
                  <ShoppingBag className="size-4" />
                  السلة ({cart.reduce((sum, line) => sum + line.quantity, 0)})
                </div>
                {cart.length === 0 ? (
                  <p className="text-sm text-muted-foreground">لم تضف أي فستان بعد.</p>
                ) : (
                  <>
                    <ul className="divide-y">
                      {cart.map((line) => (
                        <li key={line.key} className="flex items-center gap-3 py-2">
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">{line.productName}</div>
                            <div className="text-xs text-muted-foreground">
                              {line.variantName ?? '—'}
                              {line.price !== null ? ` · ${formatSar(line.price)}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <Button size="icon" variant="ghost" onClick={() => changeQty(line.key, 1)} aria-label="زيادة">
                              <Plus />
                            </Button>
                            <span className="w-6 text-center tabular-nums">{line.quantity}</span>
                            <Button size="icon" variant="ghost" onClick={() => changeQty(line.key, -1)} aria-label="إنقاص">
                              {line.quantity === 1 ? <Trash2 /> : <Minus />}
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                    <Textarea
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      placeholder="ملاحظة للإدارة (اختياري)"
                      rows={2}
                    />
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-sm text-muted-foreground">
                        السعر في المتجر: {formatSar(cartTotal)}
                        <div className="text-xs">التكلفة النهائية تحددها الإدارة عند الاعتماد.</div>
                      </div>
                      <Button onClick={submit} disabled={submitting}>
                        {submitting ? 'جاري الإرسال...' : 'إرسال الطلب'}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {data?.canOrder ? (
        <Card>
          <CardHeader>
            <CardTitle>طلباتي</CardTitle>
          </CardHeader>
          <CardContent>
            {data.orders.length === 0 ? (
              <EmptyState title="لا توجد طلبات" description="طلباتك ستظهر هنا بعد إرسالها." />
            ) : (
              <div className="space-y-4">
                {data.orders.map((order) => (
                  <div key={order.id} className="rounded-lg border p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <OrderStatusBadge status={order.status} />
                        <span className="text-sm text-muted-foreground">{formatDate(order.createdAt)}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        {order.status === 'APPROVED' && order.totalCost !== null ? (
                          <span className="text-sm">
                            التكلفة: <span className="font-semibold">{formatSar(order.totalCost)}</span>
                          </span>
                        ) : null}
                        {order.status === 'PENDING' ? (
                          <Button size="sm" variant="outline" onClick={() => setCancelId(order.id)}>
                            إلغاء الطلب
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <div className="mt-2 divide-y">
                      {order.items.map((item) => (
                        <ItemLine key={item.id} item={{ ...item, stockStatus: null }}>
                          {order.status === 'APPROVED' && item.cost !== null ? (
                            <span className="text-sm tabular-nums">{formatSar(item.cost)}</span>
                          ) : null}
                        </ItemLine>
                      ))}
                    </div>
                    {order.status === 'REJECTED' && order.rejectionReason ? (
                      <p className="mt-2 text-sm text-red-600">سبب الرفض: {order.rejectionReason}</p>
                    ) : null}
                    {order.note ? <p className="mt-2 text-sm text-muted-foreground">ملاحظتي: {order.note}</p> : null}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      <ConfirmationDialog
        open={cancelId !== null}
        title="إلغاء الطلب"
        message="هل تريد إلغاء هذا الطلب؟"
        confirmLabel="إلغاء الطلب"
        cancelLabel="رجوع"
        confirmVariant="danger"
        onConfirm={cancelOrder}
        onCancel={() => setCancelId(null)}
      />
    </AppPageShell>
  );
}
