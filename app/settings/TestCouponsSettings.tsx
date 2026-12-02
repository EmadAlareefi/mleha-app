'use client';

import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

type Usage = { code: string; waitingPrep: number; last30Days: number };
type Response = { codes?: string[]; usage?: Usage[]; error?: string };

/**
 * Test coupons: orders placed with one of these codes are test orders (for
 * trying returns, exchanges…) and are kept out of order prep and shipping.
 */
export default function TestCouponsSettings() {
  const [codes, setCodes] = useState<string[]>([]);
  const [usage, setUsage] = useState<Map<string, Usage>>(new Map());
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const apply = (data: Response) => {
    setCodes(data.codes ?? []);
    setUsage(new Map((data.usage ?? []).map((row) => [row.code, row])));
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/settings/test-coupons', { cache: 'no-store' });
      const data = (await response.json()) as Response;
      if (!response.ok) throw new Error(data.error || 'تعذر تحميل كوبونات الاختبار');
      apply(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل كوبونات الاختبار');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (next: string[]) => {
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/settings/test-coupons', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codes: next }),
      });
      const data = (await response.json()) as Response;
      if (!response.ok) throw new Error(data.error || 'فشل حفظ كوبونات الاختبار');
      apply(data);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل حفظ كوبونات الاختبار');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    const code = draft.trim().toLowerCase();
    if (!code) return;
    if (/\s/.test(code)) {
      setError('رمز الكوبون لا يحتوي على مسافات');
      return;
    }
    if (codes.includes(code)) {
      setDraft('');
      return;
    }
    if (await save([...codes, code])) setDraft('');
  };

  const remove = (code: string) => {
    if (!window.confirm(`إزالة الكوبون «${code}»؟ ستعود طلباته الجديدة إلى قائمة التجهيز.`)) return;
    void save(codes.filter((entry) => entry !== code));
  };

  return (
    <Card className="mx-auto w-full max-w-4xl rounded-lg">
      <CardHeader>
        <CardTitle>كوبونات الاختبار</CardTitle>
        <CardDescription>
          الطلبات التي استُخدم فيها أحد هذه الكوبونات تُعامل كطلبات اختبار (لتجربة الإرجاع والاستبدال وغيرها):
          لا تظهر في صفحة التجهيز، ولا تُنشأ لها شحنة ولا تُطبع بوليصتها في صفحة الشحن.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={add} className="flex gap-2">
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="رمز الكوبون كما في سلة، مثل TEST01"
            dir="ltr"
            className="flex-1"
            disabled={loading || saving}
            aria-label="رمز كوبون الاختبار"
          />
          <Button type="submit" disabled={loading || saving || !draft.trim()}>
            {saving ? 'جاري الحفظ...' : 'إضافة'}
          </Button>
        </form>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {loading ? (
          <p className="text-sm text-muted-foreground">جاري التحميل...</p>
        ) : codes.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
            لا توجد كوبونات اختبار. كل الطلبات تدخل التجهيز والشحن كالمعتاد.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {codes.map((code) => {
              const row = usage.get(code);
              return (
                <li key={code} className="flex items-center justify-between gap-3 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold" dir="ltr">
                      {code}
                    </span>
                    <Badge variant="secondary">{row?.last30Days ?? 0} طلب خلال 30 يوماً</Badge>
                    {(row?.waitingPrep ?? 0) > 0 && (
                      <Badge variant="outline">{row?.waitingPrep} بحالة «طلب جديد» مستبعد من التجهيز</Badge>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => remove(code)}
                    disabled={saving}
                    aria-label={`إزالة ${code}`}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}

        <p className="text-xs text-muted-foreground">
          المطابقة لا تفرّق بين الأحرف الكبيرة والصغيرة. الطلب الذي جُهّز أو شُحن قبل إضافة الكوبون لا يتغير، لكن صفحة الشحن
          تمنع طباعة بوليصته.
        </p>
      </CardContent>
    </Card>
  );
}
