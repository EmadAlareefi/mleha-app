'use client';

import ExpenseAutomation from './ExpenseAutomation';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useState } from 'react';
import { AppPageShell } from '@/components/dashboard/app-page-shell';
import { EmptyState, LoadingState } from '@/components/dashboard/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { today } from '@/app/lib/expenses/domain';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

type Expense = {
  id: string;
  title: string;
  description?: string;
  amount: number;
  currency: string;
  category: string;
  expenseDate: string;
  status: string;
  createdBy: string;
  createdAt: string;
  notes?: string;
  senderName?: string | null;
  attachments?: { id: string; name: string; type: string; url: string }[] | null;
};

type ExpenseSummary = {
  category: string;
  currency: string;
  _sum: { amount: number };
  _count: number;
};

type ExpenseFormData = {
  title: string;
  description: string;
  amount: string;
  category: string;
  expenseDate: string;
  notes: string;
  senderName: string;
};

const EXPENSE_CATEGORIES = [
  { value: 'shipping', label: 'شحن' },
  { value: 'packaging', label: 'تغليف' },
  { value: 'marketing', label: 'تسويق' },
  { value: 'operations', label: 'عمليات' },
  { value: 'partner-current', label: 'جاري الشريك' },
  { value: 'salaries', label: 'رواتب' },
  { value: 'utilities', label: 'مرافق' },
  { value: 'rent', label: 'إيجار' },
  { value: 'maintenance', label: 'صيانة' },
  { value: 'other', label: 'أخرى' },
];

const STATUS_OPTIONS = [
  { value: 'pending', label: 'قيد المراجعة' },
  { value: 'approved', label: 'معتمد' },
  { value: 'rejected', label: 'مرفوض' },
];

const TZ = 'Asia/Riyadh';
const PAGE_SIZE = 500;

export default function ExpensesPage() {
  const { data: session } = useSession();
  const [tab, setTab] = useState<'expenses' | 'subscriptions' | 'ads'>('expenses');
  useEffect(() => { if (new URLSearchParams(window.location.search).get('tab') === 'ads') setTab('ads'); }, []);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [summary, setSummary] = useState<ExpenseSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Form state
  const getInitialFormData = (): ExpenseFormData => ({
    title: '',
    description: '',
    amount: '',
    category: 'other',
    expenseDate: today(),
    notes: '',
    senderName: '',
  });
  const [formData, setFormData] = useState<ExpenseFormData>(getInitialFormData);
  const resetForm = () => setFormData(getInitialFormData());

  const handleFormCancel = () => {
    setShowAddForm(false);
    setEditingExpense(null);
    resetForm();
  };

  const toggleFormVisibility = () => {
    if (showAddForm) {
      handleFormCancel();
    } else {
      resetForm();
      setEditingExpense(null);
      setShowAddForm(true);
    }
  };

  const handleEditClick = (expense: Expense) => {
    setEditingExpense(expense);
    setShowAddForm(true);
    setFormData({
      title: expense.title || '',
      description: expense.description || '',
      amount: expense.amount?.toString() || '',
      category: expense.category,
      expenseDate: today(expense.expenseDate ? new Date(expense.expenseDate) : undefined),
      notes: expense.notes || '',
      senderName: expense.senderName || '',
    });
  };

  const fetchExpenses = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (selectedCategory) params.append('category', selectedCategory);
      if (selectedStatus) params.append('status', selectedStatus);
      if (startDate) params.append('from', startDate);
      if (endDate) params.append('to', endDate);

      params.set('limit', String(PAGE_SIZE));

      // The API returns pages; keep going until every expense is loaded.
      const all = new Map<string, Expense>();
      let data;
      let offset = 0;
      do {
        params.set('offset', String(offset));
        const response = await fetch(`/api/expenses?${params.toString()}`);
        if (!response.ok) throw new Error('Failed to fetch expenses');
        data = await response.json();
        for (const expense of data.expenses as Expense[]) all.set(expense.id, expense);
        offset += PAGE_SIZE;
      } while (data.pagination.hasMore);
      setExpenses([...all.values()]);
      setSummary(data.summary || []);
      setTotal(data.total || 0);
    } catch (error) {
      console.error('Error fetching expenses:', error);
      alert('فشل في جلب المصروفات');
    } finally {
      setLoading(false);
    }
  }, [endDate, selectedCategory, selectedStatus, startDate]);

  useEffect(() => {
    fetchExpenses();
  }, [fetchExpenses]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.title || !formData.amount || !formData.category) {
      alert('يرجى ملء جميع الحقول المطلوبة');
      return;
    }

    const parsedAmount = parseFloat(formData.amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      alert('يرجى إدخال مبلغ صالح أكبر من صفر');
      return;
    }

    const payload = {
      title: formData.title,
      description: formData.description || undefined,
      amount: parsedAmount,
      category: formData.category,
      expenseDate: formData.expenseDate,
      notes: formData.notes || undefined,
      // Editing: send null so clearing the field clears it.
      senderName: formData.senderName.trim() || (editingExpense ? null : undefined),
    };

    const endpoint = editingExpense
      ? `/api/expenses/${editingExpense.id}`
      : '/api/expenses';
    const method = editingExpense ? 'PATCH' : 'POST';

    try {
      const response = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(
          error.error ||
            (editingExpense
              ? 'Failed to update expense'
              : 'Failed to create expense')
        );
      }

      alert(
        editingExpense ? 'تم تحديث المصروف بنجاح' : 'تم إضافة المصروف بنجاح'
      );
      handleFormCancel();
      void fetchExpenses();
    } catch (error: any) {
      console.error('Error saving expense:', error);
      alert(error.message || 'فشل في حفظ المصروف');
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('هل أنت متأكد من حذف هذا المصروف؟')) return;

    try {
      const response = await fetch(`/api/expenses/${id}`, {
        method: 'DELETE',
      });

      if (!response.ok) throw new Error('Failed to delete expense');

      alert('تم حذف المصروف بنجاح');
      if (editingExpense?.id === id) {
        handleFormCancel();
      }
      void fetchExpenses();
    } catch (error) {
      console.error('Error deleting expense:', error);
      alert('فشل في حذف المصروف');
    }
  };

  const handleStatusChange = async (id: string, newStatus: string) => {
    try {
      const response = await fetch(`/api/expenses/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });

      if (!response.ok) throw new Error('Failed to update status');

      alert('تم تحديث الحالة بنجاح');
      void fetchExpenses();
    } catch (error) {
      console.error('Error updating status:', error);
      alert('فشل في تحديث الحالة');
    }
  };

  const getCategoryLabel = (value: string) => {
    return EXPENSE_CATEGORIES.find((c) => c.value === value)?.label || value;
  };

  const getStatusLabel = (status: string) => {
    return STATUS_OPTIONS.find((s) => s.value === status)?.label || status;
  };

  const getStatusVariant = (status: string) => {
    if (status === 'approved') return 'default';
    if (status === 'rejected') return 'destructive';
    return 'secondary';
  };

  const handleExport = async () => {
    if (!expenses.length) {
      alert('لا توجد مصروفات لتصديرها');
      return;
    }

    const XLSX = await import('xlsx');
    const rows = expenses.map((expense) => ({
      المعرف: expense.id,
      التاريخ: new Date(expense.expenseDate).toLocaleDateString('ar-SA', { timeZone: TZ }),
      العنوان: expense.title,
      الوصف: expense.description || '',
      الفئة: getCategoryLabel(expense.category),
      المبلغ: Number(expense.amount).toFixed(2),
      العملة: expense.currency,
      الحالة: getStatusLabel(expense.status),
      المرسل: expense.senderName || '',
      'تم الإنشاء بواسطة': expense.createdBy,
      'تاريخ الإنشاء': new Date(expense.createdAt).toLocaleString('ar-SA', { timeZone: TZ }),
      الملاحظات: expense.notes || '',
    }));

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Expenses');
    const timestamp = new Date().toISOString().split('T')[0];
    XLSX.writeFile(workbook, `expenses-${timestamp}.xlsx`);
  };

  const currencyTotals = summary.reduce<Record<string, { amount: number; count: number }>>((totals, row) => {
    const current = totals[row.currency] || { amount: 0, count: 0 };
    totals[row.currency] = { amount: current.amount + Number(row._sum.amount), count: current.count + row._count };
    return totals;
  }, {});
  const userRole = (session?.user as any)?.role;
  const isAdmin = userRole === 'admin';

  return (
    <AppPageShell title="إدارة المصروفات" subtitle="تتبع وإدارة جميع مصروفات المتجر">
      <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label="أقسام المصروفات">
        {([['expenses', 'المصروفات'], ['subscriptions', 'الاشتراكات'], ['ads', 'فواتير الإعلانات']] as const).map(([key, label]) => <Button key={key} role="tab" aria-selected={tab === key} variant={tab === key ? 'default' : 'outline'} onClick={() => setTab(key)}>{label}</Button>)}
      </div>
      {tab !== 'expenses' && <ExpenseAutomation tab={tab} isAdmin={isAdmin} onChange={() => void fetchExpenses()} />}
      <div className={tab === 'expenses' ? 'space-y-8' : 'hidden'}>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <Card>
            <CardContent className="p-6">
              <div className="text-sm text-muted-foreground mb-2">إجمالي المصروفات</div>
              <div className="text-3xl font-bold text-foreground">
              {Object.entries(currencyTotals).map(([code, value]) => <div key={code}>{value.amount.toFixed(2)} {code}</div>)}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-6">
              <div className="text-sm text-muted-foreground mb-2">عدد المصروفات</div>
              <div className="text-3xl font-bold text-foreground">{total}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-6">
              <div className="text-sm text-muted-foreground mb-2">متوسط المصروف</div>
              <div className="text-3xl font-bold text-foreground">
              {Object.entries(currencyTotals).map(([code, value]) => <div key={code}>{(value.count ? value.amount / value.count : 0).toFixed(2)} {code}</div>)}
              </div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardContent className="p-6">
          <div className="flex flex-wrap gap-4 items-end">
            <Field className="flex-1 min-w-[200px]">
              <FieldLabel>الفئة</FieldLabel>
              <NativeSelect
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
              >
                <NativeSelectOption value="">جميع الفئات</NativeSelectOption>
                {EXPENSE_CATEGORIES.map((cat) => (
                  <NativeSelectOption key={cat.value} value={cat.value}>
                    {cat.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>

            <Field className="flex-1 min-w-[200px]">
              <FieldLabel>الحالة</FieldLabel>
              <NativeSelect
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
              >
                <NativeSelectOption value="">جميع الحالات</NativeSelectOption>
                {STATUS_OPTIONS.map((status) => (
                  <NativeSelectOption key={status.value} value={status.value}>
                    {status.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>

            <Field className="flex-1 min-w-[200px]">
              <FieldLabel>من تاريخ</FieldLabel>
              <Input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </Field>

            <Field className="flex-1 min-w-[200px]">
              <FieldLabel>إلى تاريخ</FieldLabel>
              <Input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </Field>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                onClick={handleExport}
              >
                تصدير إلى Excel
              </Button>
              <Button
                type="button"
                onClick={toggleFormVisibility}
                variant={showAddForm ? 'secondary' : 'default'}
              >
                {editingExpense
                  ? 'إلغاء التعديل'
                  : showAddForm
                  ? 'إغلاق النموذج'
                  : 'إضافة مصروف'}
              </Button>
            </div>
          </div>
          </CardContent>
        </Card>

        {showAddForm && (
          <Card>
            <CardHeader>
              <CardTitle>{editingExpense ? 'تعديل المصروف' : 'إضافة مصروف جديد'}</CardTitle>
            </CardHeader>
            <CardContent>
            {editingExpense && (
              <p className="text-sm text-muted-foreground mb-4">
                يتم تعديل المصروف: {editingExpense.title}
              </p>
            )}
            <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field>
                <FieldLabel>العنوان *</FieldLabel>
                <Input
                  value={formData.title}
                  onChange={(e) =>
                    setFormData({ ...formData, title: e.target.value })
                  }
                  required
                />
              </Field>

              <Field>
                <FieldLabel>المبلغ (ر.س) *</FieldLabel>
                <Input
                  type="number"
                  step="0.01"
                  value={formData.amount}
                  onChange={(e) =>
                    setFormData({ ...formData, amount: e.target.value })
                  }
                  required
                />
              </Field>

              <Field>
                <FieldLabel>الفئة *</FieldLabel>
                <NativeSelect
                  value={formData.category}
                  onChange={(e) =>
                    setFormData({ ...formData, category: e.target.value })
                  }
                  required
                >
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <NativeSelectOption key={cat.value} value={cat.value}>
                      {cat.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>

              <Field>
                <FieldLabel>التاريخ *</FieldLabel>
                <Input
                  type="date"
                  value={formData.expenseDate}
                  onChange={(e) =>
                    setFormData({ ...formData, expenseDate: e.target.value })
                  }
                  required
                />
              </Field>

              <Field className="md:col-span-2">
                <FieldLabel>الوصف</FieldLabel>
                <Textarea
                  value={formData.description}
                  onChange={(e) =>
                    setFormData({ ...formData, description: e.target.value })
                  }
                  rows={2}
                />
              </Field>

              <Field>
                <FieldLabel>المرسل</FieldLabel>
                <Input
                  value={formData.senderName}
                  maxLength={200}
                  onChange={(e) =>
                    setFormData({ ...formData, senderName: e.target.value })
                  }
                />
              </Field>

              <Field className="md:col-span-2">
                <FieldLabel>ملاحظات</FieldLabel>
                <Textarea
                  value={formData.notes}
                  onChange={(e) =>
                    setFormData({ ...formData, notes: e.target.value })
                  }
                  rows={2}
                />
              </Field>

              <div className="md:col-span-2 flex gap-2">
                <Button type="submit">
                  {editingExpense ? 'تحديث المصروف' : 'حفظ المصروف'}
                </Button>
                <Button
                  type="button"
                  onClick={handleFormCancel}
                  variant="outline"
                >
                  إلغاء
                </Button>
              </div>
            </form>
            </CardContent>
          </Card>
        )}

        <Card className="overflow-hidden">
          <CardContent className="p-0">
          <div className="overflow-x-auto">
            {loading ? (
              <LoadingState label="جاري التحميل..." />
            ) : expenses.length === 0 ? (
              <EmptyState title="لا توجد مصروفات" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>التاريخ</TableHead>
                    <TableHead>العنوان</TableHead>
                    <TableHead>الفئة</TableHead>
                    <TableHead>المبلغ</TableHead>
                    <TableHead>الحالة</TableHead>
                    <TableHead>المرسل</TableHead>
                    <TableHead>بواسطة</TableHead>
                    <TableHead>إجراءات</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {expenses.map((expense) => (
                    <TableRow key={expense.id}>
                      <TableCell>
                        {new Date(expense.expenseDate).toLocaleDateString('ar-SA', { timeZone: TZ })}
                      </TableCell>
                      <TableCell>
                        <div className="font-medium">{expense.title}</div>
                        {expense.description && (
                          <div className="text-muted-foreground text-xs">
                            {expense.description}
                          </div>
                        )}
                        {!!expense.attachments?.length && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {expense.attachments.map((file) => (
                              <a
                                key={file.id}
                                href={file.url}
                                target="_blank"
                                rel="noreferrer"
                                title={file.name}
                                className="inline-flex items-center rounded-md border text-xs underline"
                              >
                                {file.type.startsWith('image/') ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={file.url} alt={`فاتورة ${expense.title}`} loading="lazy" className="size-12 rounded-md object-cover" />
                                ) : (
                                  <span className="px-2 py-1">فاتورة PDF</span>
                                )}
                              </a>
                            ))}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        {getCategoryLabel(expense.category)}
                      </TableCell>
                      <TableCell className="font-medium">
                        {Number(expense.amount).toFixed(2)} {expense.currency}
                      </TableCell>
                      <TableCell>
                        <Badge variant={getStatusVariant(expense.status)}>
                          {getStatusLabel(expense.status)}
                        </Badge>
                      </TableCell>
                      <TableCell>{expense.senderName || '—'}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {expense.createdBy}
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-2">
                          {(isAdmin || expense.status === 'pending') && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => handleEditClick(expense)}
                            >
                              تعديل
                            </Button>
                          )}
                          {expense.status === 'pending' && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                onClick={() =>
                                  handleStatusChange(expense.id, 'approved')
                                }
                              >
                                اعتماد
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="destructive"
                                onClick={() =>
                                  handleStatusChange(expense.id, 'rejected')
                                }
                              >
                                رفض
                              </Button>
                            </>
                          )}
                          {isAdmin && (
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              onClick={() => handleDelete(expense.id)}
                            >
                              حذف
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
          </CardContent>
        </Card>

        {summary.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>ملخص المصروفات حسب الفئة</CardTitle>
            </CardHeader>
            <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {summary.map((item) => (
                <div
                  key={`${item.category}-${item.currency}`}
                  className="p-4 bg-muted/40 rounded-md border"
                >
                  <div className="text-sm text-muted-foreground">
                    {getCategoryLabel(item.category)}
                  </div>
                  <div className="text-2xl font-bold text-foreground mt-1">
                    {Number(item._sum.amount).toFixed(2)} {item.currency}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">
                    {item._count} مصروف
                  </div>
                </div>
              ))}
            </div>
            </CardContent>
          </Card>
        )}
      </div>
    </AppPageShell>
  );
}
