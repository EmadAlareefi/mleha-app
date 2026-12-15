'use client';

import { useState, useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import AdCredentialsSettings from './AdCredentialsSettings';
import TestCouponsSettings from './TestCouponsSettings';
import ComplaintsAlertSettings from './ComplaintsAlertSettings';
import Link from 'next/link';
import { AppPageShell } from '@/components/dashboard/app-page-shell';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Input } from '@/components/ui/input';

type ReleaseTrigger = 'inspection' | 'arrival' | 'pickup';

const toReleaseTrigger = (value: unknown): ReleaseTrigger =>
  value === 'pickup' || value === 'arrival' ? value : 'inspection';

const RELEASE_TRIGGER_OPTIONS: { value: ReleaseTrigger; label: string; description: string }[] = [
  {
    value: 'inspection',
    label: 'بعد فحص القطعة المرتجعة في المستودع (الافتراضي)',
    description: 'يبقى الطلب البديل محجوزاً حتى تصل القطعة المرتجعة للمستودع وتُفحص بحالة جيدة.',
  },
  {
    value: 'arrival',
    label: 'عند وصول الشحنة المرتجعة للمستودع',
    description:
      'يبقى الطلب البديل محجوزاً حتى تصل الشحنة المرتجعة للمستودع (سلّمتها شركة الشحن أو استلمها الفريق)، ثم يتحول إلى «طلب جديد» خلال 15 دقيقة دون انتظار الفحص. يبقى محجوزاً إن فُحصت القطعة المستبدلة ووُجدت غير سليمة.',
  },
  {
    value: 'pickup',
    label: 'عند استلام شركة الشحن للقطعة المرتجعة',
    description:
      'يتحول الطلب البديل إلى «طلب جديد» خلال 15 دقيقة من استلام شركة الشحن للقطعة من العميل، قبل فحصها. يبقى محجوزاً إن فُحصت القطعة المستبدلة ووُجدت غير سليمة.',
  },
];

export default function SettingsPage() {
  const { data: session } = useSession();
  const user = session?.user as { role?: string; roles?: string[] } | undefined;
  const isAdmin = user?.role === 'admin' || user?.roles?.includes('admin') === true;
  const [allowMultipleRequests, setAllowMultipleRequests] = useState(false);
  const [zokoWebhookProcessingEnabled, setZokoWebhookProcessingEnabled] = useState(true);
  const [exchangeOrdersEnabled, setExchangeOrdersEnabled] = useState(true);
  const [releaseTrigger, setReleaseTrigger] = useState<ReleaseTrigger>('inspection');
  // Hours a paid replacement may stay held before it is cancelled; '' or 0 = never.
  const [holdMaxHours, setHoldMaxHours] = useState('0');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      const [multipleResponse, zokoResponse, exchangeOrdersResponse, releaseTriggerResponse, holdMaxHoursResponse] = await Promise.all([
        fetch('/api/settings?key=allow_multiple_return_requests'),
        fetch('/api/settings?key=zoko_webhook_processing_enabled'),
        fetch('/api/settings?key=returns_exchange_orders_enabled'),
        fetch('/api/settings?key=returns_exchange_release_trigger'),
        fetch('/api/settings?key=returns_exchange_hold_max_hours'),
      ]);

      if (holdMaxHoursResponse.ok) {
        const holdMaxHoursData = await holdMaxHoursResponse.json();
        setHoldMaxHours(holdMaxHoursData.setting?.value || '0');
      }

      // Not saved yet = after inspection (the default).
      if (releaseTriggerResponse.ok) {
        const releaseTriggerData = await releaseTriggerResponse.json();
        setReleaseTrigger(toReleaseTrigger(releaseTriggerData.setting?.value));
      }

      if (multipleResponse.ok) {
        const multipleData = await multipleResponse.json();
        if (multipleData.setting) {
          setAllowMultipleRequests(multipleData.setting.value === 'true');
        }
      }

      // Not saved yet = on (the default).
      if (exchangeOrdersResponse.ok) {
        const exchangeOrdersData = await exchangeOrdersResponse.json();
        if (exchangeOrdersData.setting) {
          setExchangeOrdersEnabled(exchangeOrdersData.setting.value !== 'false');
        }
      }

      if (zokoResponse.ok) {
        const zokoData = await zokoResponse.json();
        if (zokoData.setting) {
          setZokoWebhookProcessingEnabled(zokoData.setting.value !== 'false');
        }
      }
    } catch (err) {
      console.error('Failed to load settings:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (isAdmin) void loadSettings(); }, [isAdmin, loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const hours = holdMaxHours.trim() === '' ? 0 : Number(holdMaxHours);
    if (!Number.isInteger(hours) || hours < 0 || hours > 1440) {
      setError('مدة حجز الطلب البديل يجب أن تكون عدد ساعات صحيحاً بين 0 و1440 (0 = بدون إلغاء).');
      return;
    }
    setSaving(true);

    try {
      const requests = [
        {
          key: 'returns_exchange_hold_max_hours',
          value: String(hours),
          description: 'عدد الساعات التي يبقى فيها الطلب البديل المدفوع على «تحت المراجعة حجز قطع» قبل إلغائه إذا لم تستلم شركة الشحن القطعة المرتجعة (0 = بدون إلغاء)',
          errorMessage: 'فشل حفظ مدة حجز الطلب البديل',
        },
        {
          key: 'allow_multiple_return_requests',
          value: allowMultipleRequests.toString(),
          description: 'السماح بإنشاء عدة طلبات إرجاع لنفس الطلب',
          errorMessage: 'فشل حفظ إعدادات الطلبات المتعددة',
        },
        {
          key: 'returns_exchange_orders_enabled',
          value: exchangeOrdersEnabled.toString(),
          description: 'الاستبدال بطلب بديل في سلة؛ عند التعطيل يكون الاستبدال بكوبون فقط',
          errorMessage: 'فشل حفظ إعدادات الطلبات البديلة',
        },
        {
          key: 'returns_exchange_release_trigger',
          value: releaseTrigger,
          description: 'متى يتحول الطلب البديل المدفوع من «تحت المراجعة حجز قطع» إلى «طلب جديد»: inspection = بعد الفحص في المستودع، pickup = عند استلام شركة الشحن',
          errorMessage: 'فشل حفظ توقيت إرسال الطلب البديل',
        },
        {
          key: 'zoko_webhook_processing_enabled',
          value: zokoWebhookProcessingEnabled.toString(),
          description: 'معالجة رسائل وأحداث Zoko الواردة من الويب هوك',
          errorMessage: 'فشل حفظ إعدادات Zoko',
        },
      ];

      for (const setting of requests) {
        const response = await fetch('/api/settings', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            key: setting.key,
            value: setting.value,
            description: setting.description,
          }),
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || setting.errorMessage);
        }
      }

      setSuccess('تم حفظ الإعدادات بنجاح');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ غير متوقع');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppPageShell title="الإعدادات" subtitle="إدارة إعدادات النظام">
      {isAdmin && <form onSubmit={handleSave} className="mx-auto w-full max-w-4xl space-y-6">
        {/* Return Settings */}
        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle>إعدادات الإرجاع</CardTitle>
            <CardDescription>تحكم بقواعد طلبات الإرجاع والاستبدال.</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field orientation="horizontal" className="justify-between rounded-lg border p-4">
                <div>
                  <FieldLabel htmlFor="allowMultiple">السماح بطلبات إرجاع متعددة لنفس الطلب</FieldLabel>
                  <FieldDescription>
                    عند التفعيل، يمكن للعملاء إنشاء أكثر من طلب إرجاع لنفس رقم الطلب
                  </FieldDescription>
                </div>
                <Switch
                  id="allowMultiple"
                  checked={allowMultipleRequests}
                  onCheckedChange={setAllowMultipleRequests}
                  disabled={loading || saving}
                />
              </Field>
              <Field orientation="horizontal" className="justify-between rounded-lg border p-4">
                <div>
                  <FieldLabel htmlFor="exchangeOrders">الاستبدال بطلب بديل</FieldLabel>
                  <FieldDescription>
                    عند التفعيل، يختار العميل البدائل في نموذج الاستبدال ويُنشأ له طلب بديل في سلة، ويستطيع الموظفون إنشاء طلب بديل من إدارة المرتجعات.
                    عند التعطيل، يكون الاستبدال بكوبون فقط كما كان سابقاً. الطلبات البديلة الموجودة تكمل مسارها كما هي.
                  </FieldDescription>
                </div>
                <Switch
                  id="exchangeOrders"
                  checked={exchangeOrdersEnabled}
                  onCheckedChange={setExchangeOrdersEnabled}
                  disabled={loading || saving}
                />
              </Field>
              <Field className="rounded-lg border p-4">
                <div>
                  <FieldLabel>متى يُرسل الطلب البديل للتجهيز</FieldLabel>
                  <FieldDescription>
                    بعد دفع الفرق يبقى الطلب البديل على «تحت المراجعة حجز قطع»، ثم يتحول إلى «طلب جديد» ليجهّزه المستودع عند:
                  </FieldDescription>
                </div>
                <RadioGroup
                  value={releaseTrigger}
                  onValueChange={(value) => setReleaseTrigger(toReleaseTrigger(value))}
                  disabled={loading || saving}
                  className="mt-2"
                >
                  {RELEASE_TRIGGER_OPTIONS.map((option) => (
                    <label
                      key={option.value}
                      htmlFor={`releaseTrigger-${option.value}`}
                      className="flex cursor-pointer items-start gap-3 rounded-md border p-3 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
                    >
                      <RadioGroupItem id={`releaseTrigger-${option.value}`} value={option.value} className="mt-1" />
                      <span className="space-y-1">
                        <span className="block text-sm font-medium">{option.label}</span>
                        <span className="block text-sm text-muted-foreground">{option.description}</span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              </Field>
              <Field className="rounded-lg border p-4">
                <div>
                  <FieldLabel htmlFor="holdMaxHours">مدة حجز الطلب البديل قبل إلغائه (بالساعات)</FieldLabel>
                  <FieldDescription>
                    إذا بقي الطلب البديل المدفوع على «تحت المراجعة حجز قطع» هذه المدة ولم تستلم شركة الشحن القطعة المرتجعة من العميل،
                    يُلغى في سلة (يعود المخزون)، ويتحول الاستبدال إلى كوبون، ويظهر الطلب في «يحتاج تدخل» لاسترجاع ما دفعه العميل.
                    قبل الإلغاء بـ24 ساعة يظهر الطلب في «يحتاج تدخل» للتواصل مع العميل. يتوقف العد عند استلام شركة الشحن للقطعة. 0 = بدون إلغاء.
                  </FieldDescription>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <Input
                    id="holdMaxHours"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={1440}
                    step={1}
                    dir="ltr"
                    className="w-32"
                    value={holdMaxHours}
                    onChange={(event) => setHoldMaxHours(event.target.value)}
                    disabled={loading || saving}
                  />
                  <span className="text-sm text-muted-foreground">ساعة</span>
                </div>
              </Field>
            </FieldGroup>

            {/* Info Box */}
            <div className="mt-8 pt-6 border-t">
              <h3 className="font-semibold mb-2">معلومات إضافية:</h3>
              <ul className="list-disc list-inside space-y-1 text-sm text-muted-foreground">
                <li>رسوم المعالجة ثابتة: 60 ر.س للإرجاع و40 ر.س للاستبدال، وتظهر للعميل قبل تأكيد الطلب</li>
                <li>تكلفة الشحن الأصلية غير قابلة للاسترداد بشكل افتراضي</li>
                <li>سيتم عرض جميع التفاصيل المالية للعميل قبل تأكيد طلب الإرجاع</li>
                <li>عند تعطيل الطلبات المتعددة، سيُسمح بطلب واحد فقط لكل رقم طلب</li>
                <li>يمكن تعديل هذه الإعدادات في أي وقت</li>
              </ul>
            </div>
          </CardContent>
        </Card>

        {/* Zoko Settings */}
        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle>إعدادات Zoko</CardTitle>
            <CardDescription>تحكم بمعالجة رسائل وأحداث Zoko الواردة.</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field orientation="horizontal" className="justify-between rounded-lg border p-4">
                <div>
                  <FieldLabel htmlFor="zokoWebhookProcessing">معالجة رسائل Zoko من الويب هوك</FieldLabel>
                  <FieldDescription>
                    عند التعطيل، سيستقبل النظام طلبات Zoko بنجاح لكنه لن يحفظ الرسائل أو أحداث المحادثات الجديدة
                  </FieldDescription>
                </div>
                <Switch
                  id="zokoWebhookProcessing"
                  checked={zokoWebhookProcessingEnabled}
                  onCheckedChange={setZokoWebhookProcessingEnabled}
                  disabled={loading || saving}
                />
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {success && (
          <Alert>
            <AlertDescription>{success}</AlertDescription>
          </Alert>
        )}

        <div className="flex gap-4">
          <Button
            type="submit"
            disabled={loading || saving}
            className="flex-1 py-6 text-lg"
          >
            {saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={loadSettings}
            disabled={loading || saving}
            className="py-6"
          >
            إعادة تحميل
          </Button>
        </div>

        {/* Back to Home */}
        <div className="text-center mt-6">
          <Link href="/" className="text-sm text-primary underline-offset-4 hover:underline">
            ← العودة للصفحة الرئيسية
          </Link>
        </div>
      </form>}
      {isAdmin && <div className="mt-6"><TestCouponsSettings /></div>}
      {isAdmin && <div className="mt-6"><ComplaintsAlertSettings /></div>}
      <AdCredentialsSettings />
    </AppPageShell>
  );
}
