'use client';

import { useEffect, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const KEYS = {
  threshold: 'complaints_alert_threshold',
  phone: 'complaints_alert_phone',
  template: 'complaints_alert_template',
} as const;
type Field = keyof typeof KEYS;

async function readSetting(key: string): Promise<string | null> {
  const res = await fetch(`/api/settings?key=${key}`, { cache: 'no-store' });
  if (res.status === 404) return null;
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'تعذر تحميل الإعداد');
  return data.setting?.value ?? null;
}

/** WhatsApp alert to the reviewer when one product reaches the complaint limit (/complaints). */
export default function ComplaintsAlertSettings() {
  const [values, setValues] = useState<Record<Field, string>>({ threshold: '5', phone: '', template: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [threshold, phone, template] = await Promise.all([readSetting(KEYS.threshold), readSetting(KEYS.phone), readSetting(KEYS.template)]);
        setValues({ threshold: threshold ?? '5', phone: phone ?? '', template: template ?? '' });
      } catch (err) {
        setMessage({ ok: false, text: err instanceof Error ? err.message : 'تعذر تحميل الإعدادات' });
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const save = async () => {
    const threshold = parseInt(values.threshold, 10);
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > 100) {
      setMessage({ ok: false, text: 'حد التنبيه رقم بين 1 و100' });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      for (const field of Object.keys(KEYS) as Field[]) {
        const value = field === 'threshold' ? String(threshold) : values[field].trim();
        const res = await fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: KEYS[field], value }),
        });
        if (!res.ok) throw new Error((await res.json()).error || 'فشل الحفظ');
      }
      setMessage({ ok: true, text: 'تم الحفظ' });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'فشل الحفظ' });
    } finally {
      setSaving(false);
    }
  };

  const set = (field: Field) => (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [field]: e.target.value }));

  return (
    <Card className="rounded-lg">
      <CardHeader>
        <CardTitle>تنبيه الشكاوى</CardTitle>
        <CardDescription>
          رسالة واتساب عبر Zoko عندما يصل منتج واحد إلى حد الشكاوى خلال 30 يومًا (مرة واحدة كل 30 يومًا لكل منتج). متغيرات القالب بالترتيب: اسم
          المنتج، رمز SKU، عدد الشكاوى، عدد الأيام.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="grid gap-2">
            <Label htmlFor="cmp-threshold">حد التنبيه</Label>
            <Input id="cmp-threshold" type="number" min={1} max={100} value={values.threshold} onChange={set('threshold')} disabled={loading} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cmp-phone">رقم الواتساب</Label>
            <Input id="cmp-phone" dir="ltr" placeholder="05XXXXXXXX" value={values.phone} onChange={set('phone')} disabled={loading} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cmp-template">قالب Zoko</Label>
            <Input id="cmp-template" dir="ltr" placeholder="template id" value={values.template} onChange={set('template')} disabled={loading} />
          </div>
        </div>
        <p className="text-sm text-muted-foreground">اترك الرقم أو القالب فارغًا لإيقاف الرسالة؛ تبقى الشارة الحمراء في صفحة الشكاوى.</p>
        {message && (
          <Alert variant={message.ok ? 'default' : 'destructive'}>
            <AlertDescription>{message.text}</AlertDescription>
          </Alert>
        )}
        <div>
          <Button type="button" onClick={save} disabled={loading || saving}>
            {saving ? 'جارٍ الحفظ…' : 'حفظ'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
