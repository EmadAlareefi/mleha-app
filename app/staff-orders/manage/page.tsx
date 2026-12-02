'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { AppPageShell } from '@/components/dashboard/app-page-shell';
import { EmptyState, LoadingState } from '@/components/dashboard/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import {
  BalanceAmount,
  ItemLine,
  OrderStatusBadge,
  StockSyncBadge,
  formatDate,
  formatSar,
  ledgerTypeLabel,
  readJson,
  type LedgerEntry,
  type StaffOrder,
} from '../shared';

type BalanceRow = {
  user: { id: string; name: string; username: string; isActive: boolean };
  salaryAmount: number | null;
  balance: number;
};

const defaultCost = (price: number | null, quantity: number) =>
  price === null ? '' : String(Math.round(price * quantity * 100) / 100);

async function patchOrder(id: string, body: Record<string, unknown>) {
  const response = await fetch(`/api/staff-orders/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return readJson<{ order: StaffOrder | null }>(response);
}

export default function StaffOrdersManagePage() {
  const [tab, setTab] = useState('pending');
  return (
    <AppPageShell
      title="إدارة طلبات الموظفين"
      subtitle="اعتماد طلبات الفساتين بتكلفة مخصصة، وخصم المخزون من سلة، وتسجيل الخصم من الرواتب"
    >
      <Tabs value={tab} onValueChange={setTab} dir="rtl">
        <TabsList>
          <TabsTrigger value="pending">قيد المراجعة</TabsTrigger>
          <TabsTrigger value="history">السجل</TabsTrigger>
          <TabsTrigger value="balances">أرصدة الموظفين</TabsTrigger>
        </TabsList>
        <TabsContent value="pending" className="mt-4">
          {tab === 'pending' ? <PendingTab /> : null}
        </TabsContent>
        <TabsContent value="history" className="mt-4">
          {tab === 'history' ? <HistoryTab /> : null}
        </TabsContent>
        <TabsContent value="balances" className="mt-4">
          {tab === 'balances' ? <BalancesTab /> : null}
        </TabsContent>
      </Tabs>
    </AppPageShell>
  );
}

function useOrders(view: 'pending' | 'history') {
  const { toast } = useToast();
  const [orders, setOrders] = useState<StaffOrder[] | null>(null);
  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/staff-orders/manage?view=${view}`, { cache: 'no-store' });
      setOrders((await readJson<{ orders: StaffOrder[] }>(response)).orders);
    } catch (err) {
      toast({ title: 'تعذر التحميل', description: err instanceof Error ? err.message : '', variant: 'destructive' });
      setOrders([]);
    }
  }, [view, toast]);
  useEffect(() => {
    load();
  }, [load]);
  return { orders, load };
}

function PendingTab() {
  const { orders, load } = useOrders('pending');
  if (orders === null) return <LoadingState />;
  if (orders.length === 0) return <EmptyState title="لا توجد طلبات قيد المراجعة" />;
  return (
    <div className="space-y-4">
      {orders.map((order) => (
        <PendingOrderCard key={order.id} order={order} onDone={load} />
      ))}
    </div>
  );
}

function PendingOrderCard({ order, onDone }: { order: StaffOrder; onDone: () => void }) {
  const { toast } = useToast();
  const [costs, setCosts] = useState<Record<string, string>>(() =>
    Object.fromEntries(order.items.map((item) => [item.id, defaultCost(item.sallaPrice, item.quantity)]))
  );
  const [stock, setStock] = useState<Record<string, number | null> | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    let active = true;
    fetch(`/api/staff-orders/manage?stockFor=${order.id}`, { cache: 'no-store' })
      .then((response) => readJson<{ stock: Record<string, number | null> }>(response))
      .then((body) => active && setStock(body.stock))
      .catch(() => active && setStock({}));
    return () => {
      active = false;
    };
  }, [order.id]);

  const total = useMemo(
    () => Object.values(costs).reduce((sum, value) => sum + (Number.parseFloat(value) || 0), 0),
    [costs]
  );
  const costsValid = order.items.every((item) => {
    const value = Number.parseFloat(costs[item.id] ?? '');
    return costs[item.id] !== '' && Number.isFinite(value) && value >= 0;
  });
  const shortStock = order.items.some((item) => {
    const available = stock?.[item.id];
    return typeof available === 'number' && available < item.quantity;
  });

  const act = async (body: Record<string, unknown>, success: string) => {
    setBusy(true);
    try {
      const result = await patchOrder(order.id, body);
      const sync = result.order?.stockSyncStatus;
      toast({
        title: success,
        description:
          body.action === 'approve' && sync && sync !== 'success'
            ? 'لم يكتمل خصم المخزون من سلة، أعد المحاولة من تبويب السجل'
            : undefined,
        variant: body.action === 'approve' && sync && sync !== 'success' ? 'destructive' : 'default',
      });
      onDone();
    } catch (err) {
      toast({ title: 'تعذر تنفيذ الإجراء', description: err instanceof Error ? err.message : '', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="text-base">{order.user.name}</CardTitle>
          <div className="text-xs text-muted-foreground">
            <span dir="ltr">@{order.user.username}</span> · {formatDate(order.createdAt)}
          </div>
        </div>
        <OrderStatusBadge status={order.status} />
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="divide-y">
          {order.items.map((item) => {
            const available = stock?.[item.id];
            const short = typeof available === 'number' && available < item.quantity;
            return (
              <ItemLine key={item.id} item={item}>
                <div className="flex flex-col items-end gap-1">
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-muted-foreground" htmlFor={`cost-${item.id}`}>
                      التكلفة
                    </label>
                    <Input
                      id={`cost-${item.id}`}
                      className="h-8 w-28"
                      inputMode="decimal"
                      dir="ltr"
                      value={costs[item.id] ?? ''}
                      onChange={(event) => setCosts((prev) => ({ ...prev, [item.id]: event.target.value }))}
                    />
                  </div>
                  <div className={`text-xs ${short ? 'text-red-600' : 'text-muted-foreground'}`}>
                    {item.sallaPrice !== null ? `سعر سلة ${formatSar(item.sallaPrice)} · ` : ''}
                    المخزون: {stock === null ? '...' : available ?? '—'}
                  </div>
                </div>
              </ItemLine>
            );
          })}
        </div>
        {order.note ? <p className="text-sm text-muted-foreground">ملاحظة الموظف: {order.note}</p> : null}
        {shortStock ? (
          <p className="text-sm text-red-600">المخزون الحالي في سلة أقل من الكمية المطلوبة لبعض الأصناف.</p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <div className="text-sm">
            الإجمالي المخصوم من الموظف: <span className="font-semibold">{formatSar(total)}</span>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setRejecting(true)}>
              رفض
            </Button>
            <Button disabled={busy || !costsValid} onClick={() => setConfirmApprove(true)}>
              {busy ? 'جاري التنفيذ...' : 'اعتماد'}
            </Button>
          </div>
        </div>
      </CardContent>

      <ConfirmationDialog
        open={confirmApprove}
        title="اعتماد الطلب"
        message={`سيتم خصم ${order.items.reduce((s, i) => s + i.quantity, 0)} قطعة من مخزون سلة، وتسجيل ${formatSar(total)} على ${order.user.name} لخصمها من الراتب.`}
        confirmLabel="اعتماد"
        onConfirm={() => {
          setConfirmApprove(false);
          act({ action: 'approve', costs }, 'تم اعتماد الطلب');
        }}
        onCancel={() => setConfirmApprove(false)}
      />
      <ConfirmationDialog
        open={rejecting}
        title="رفض الطلب"
        confirmLabel="رفض"
        confirmVariant="danger"
        content={
          <Textarea
            className="mt-3"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="سبب الرفض (يظهر للموظف)"
            rows={3}
          />
        }
        onConfirm={() => {
          setRejecting(false);
          act({ action: 'reject', reason }, 'تم رفض الطلب');
        }}
        onCancel={() => setRejecting(false)}
      />
    </Card>
  );
}

function HistoryTab() {
  const { toast } = useToast();
  const { orders, load } = useOrders('history');
  const [retrying, setRetrying] = useState<string | null>(null);

  const retry = async (id: string) => {
    setRetrying(id);
    try {
      const result = await patchOrder(id, { action: 'retry-stock' });
      const ok = result.order?.stockSyncStatus === 'success';
      toast({
        title: ok ? 'تم خصم المخزون من سلة' : 'لم يكتمل خصم المخزون',
        variant: ok ? 'default' : 'destructive',
      });
      await load();
    } catch (err) {
      toast({ title: 'تعذرت إعادة المحاولة', description: err instanceof Error ? err.message : '', variant: 'destructive' });
    } finally {
      setRetrying(null);
    }
  };

  if (orders === null) return <LoadingState />;
  if (orders.length === 0) return <EmptyState title="لا يوجد سجل بعد" />;
  return (
    <div className="space-y-3">
      {orders.map((order) => (
        <Card key={order.id}>
          <CardContent className="space-y-2 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{order.user.name}</span>
                <OrderStatusBadge status={order.status} />
                {order.status === 'APPROVED' ? <StockSyncBadge status={order.stockSyncStatus} /> : null}
              </div>
              <div className="flex items-center gap-3 text-sm">
                {order.totalCost !== null ? <span className="font-semibold">{formatSar(order.totalCost)}</span> : null}
                {order.status === 'APPROVED' && order.stockSyncStatus !== 'success' ? (
                  <Button size="sm" variant="outline" disabled={retrying === order.id} onClick={() => retry(order.id)}>
                    <RefreshCw />
                    إعادة خصم المخزون
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="text-xs text-muted-foreground">
              طُلب {formatDate(order.createdAt)}
              {order.decidedAt
                ? ` · ${order.status === 'CANCELLED' ? 'أُلغي' : 'بواسطة ' + (order.decidedByName ?? '—')} ${formatDate(order.decidedAt)}`
                : ''}
            </div>
            <div className="divide-y">
              {order.items.map((item) => (
                <ItemLine key={item.id} item={item}>
                  {item.cost !== null ? <span className="text-sm tabular-nums">{formatSar(item.cost)}</span> : null}
                </ItemLine>
              ))}
            </div>
            {order.rejectionReason ? <p className="text-sm text-red-600">سبب الرفض: {order.rejectionReason}</p> : null}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function BalancesTab() {
  const { toast } = useToast();
  const [rows, setRows] = useState<BalanceRow[] | null>(null);
  const [selected, setSelected] = useState<BalanceRow | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null);
  const [entry, setEntry] = useState({ type: 'SALARY_DEDUCTION', direction: 'credit', amount: '', notes: '' });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/staff-orders/manage?view=balances', { cache: 'no-store' });
      setRows((await readJson<{ balances: BalanceRow[] }>(response)).balances);
    } catch (err) {
      toast({ title: 'تعذر التحميل', description: err instanceof Error ? err.message : '', variant: 'destructive' });
      setRows([]);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const open = async (row: BalanceRow) => {
    setSelected(row);
    setLedger(null);
    setEntry({
      type: 'SALARY_DEDUCTION',
      direction: 'credit',
      amount: row.balance < 0 ? String(Math.abs(row.balance)) : '',
      notes: '',
    });
    try {
      const response = await fetch(`/api/staff-orders/manage?ledger=${row.user.id}`, { cache: 'no-store' });
      setLedger((await readJson<{ transactions: LedgerEntry[] }>(response)).transactions);
    } catch {
      setLedger([]);
    }
  };

  const save = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const response = await fetch('/api/staff-orders/manage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: selected.user.id, ...entry }),
      });
      await readJson(response);
      toast({ title: 'تم تسجيل الحركة' });
      setSelected(null);
      await load();
    } catch (err) {
      toast({ title: 'تعذر الحفظ', description: err instanceof Error ? err.message : '', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  if (rows === null) return <LoadingState />;
  if (rows.length === 0) return <EmptyState title="لا توجد أرصدة بعد" />;

  const outstanding = rows.reduce((sum, row) => sum + Math.min(row.balance, 0), 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          إجمالي المستحق على الموظفين: <BalanceAmount value={outstanding} />
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-right">الموظف</TableHead>
              <TableHead className="text-right">الراتب</TableHead>
              <TableHead className="text-right">الرصيد</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.user.id}>
                <TableCell>
                  <div className="font-medium">{row.user.name}</div>
                  <div className="text-xs text-muted-foreground" dir="ltr">
                    @{row.user.username}
                    {row.user.isActive ? '' : ' (inactive)'}
                  </div>
                </TableCell>
                <TableCell>{row.salaryAmount !== null ? formatSar(row.salaryAmount) : '—'}</TableCell>
                <TableCell>
                  <BalanceAmount value={row.balance} />
                </TableCell>
                <TableCell className="text-left">
                  <Button size="sm" variant="outline" onClick={() => open(row)}>
                    السجل / تسجيل خصم
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog open={selected !== null} onOpenChange={(next) => !next && setSelected(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogTitle>{selected?.user.name}</DialogTitle>
          <DialogDescription>
            الرصيد الحالي: {selected ? <BalanceAmount value={selected.balance} /> : null}
          </DialogDescription>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <NativeSelect
                value={entry.type}
                onChange={(event) => setEntry((prev) => ({ ...prev, type: event.target.value }))}
              >
                <NativeSelectOption value="SALARY_DEDUCTION">خصم من الراتب (يسدد المستحق)</NativeSelectOption>
                <NativeSelectOption value="ADJUSTMENT">تسوية يدوية</NativeSelectOption>
              </NativeSelect>
              {entry.type === 'ADJUSTMENT' ? (
                <NativeSelect
                  value={entry.direction}
                  onChange={(event) => setEntry((prev) => ({ ...prev, direction: event.target.value }))}
                >
                  <NativeSelectOption value="credit">تخفيض المستحق</NativeSelectOption>
                  <NativeSelectOption value="charge">زيادة المستحق</NativeSelectOption>
                </NativeSelect>
              ) : (
                <div />
              )}
            </div>
            <Input
              inputMode="decimal"
              dir="ltr"
              placeholder="المبلغ"
              value={entry.amount}
              onChange={(event) => setEntry((prev) => ({ ...prev, amount: event.target.value }))}
            />
            <Input
              placeholder="ملاحظة (مثال: راتب شهر ديسمبر)"
              value={entry.notes}
              onChange={(event) => setEntry((prev) => ({ ...prev, notes: event.target.value }))}
            />
            <div className="flex justify-end">
              <Button onClick={save} disabled={saving || !(Number.parseFloat(entry.amount) > 0)}>
                {saving ? 'جاري الحفظ...' : 'تسجيل'}
              </Button>
            </div>

            <div className="max-h-64 overflow-y-auto border-t pt-2">
              {ledger === null ? (
                <LoadingState />
              ) : ledger.length === 0 ? (
                <p className="text-sm text-muted-foreground">لا توجد حركات.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {ledger.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-2 py-2">
                      <div className="min-w-0">
                        <div className="font-medium">{ledgerTypeLabel[item.type]}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          {formatDate(item.createdAt)}
                          {item.createdByName ? ` · ${item.createdByName}` : ''}
                          {item.notes ? ` · ${item.notes}` : ''}
                        </div>
                      </div>
                      <BalanceAmount value={item.amount} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
