'use client';

import { useEffect, useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { RequestActions } from './use-request-actions';

type Carrier = 'smsa' | 'ajex';
type SimulatorEvent = { code: string; label: string };

const CARRIER_NAMES: Record<Carrier, string> = { smsa: 'سمسا', ajex: 'أجكس' };

function describeResult(data: any): string {
  const parts = ['تم تسجيل حالة الشحن التجريبية.'];
  if (data.received) parts.push('المرتجع «وصل المستودع».');
  if (data.release?.released) parts.push('تم تحويل الطلب البديل إلى «طلب جديد».');
  else if (data.release?.message) parts.push(`الطلب البديل ما زال محجوزاً: ${data.release.message}`);
  return parts.join(' ');
}

/**
 * Test tool (off in Production): plays a carrier tracking event for this
 * return through the real webhook code, then checks the replacement hold.
 */
export function CarrierSimulatorPanel({
  requestId,
  carrier,
  hasTracking,
  actions,
}: {
  requestId: string;
  carrier: string;
  hasTracking: boolean;
  actions: RequestActions;
}) {
  const [events, setEvents] = useState<Record<Carrier, SimulatorEvent[]> | null>(null);
  const [picked, setPicked] = useState<Carrier>(carrier === 'ajex' ? 'ajex' : 'smsa');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/returns/carrier-simulator', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!cancelled && data?.enabled) setEvents(data.events);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => setPicked(carrier === 'ajex' ? 'ajex' : 'smsa'), [carrier]);

  if (!events) return null;

  const play = (event: SimulatorEvent) =>
    actions.askConfirm({
      title: 'محاكاة تحديث شركة الشحن',
      message: `سيتم تسجيل «${event.label}» (${event.code}) من ${CARRIER_NAMES[picked]} على شحنة المرتجع كأنها وصلت من شركة الشحن. هذا يغيّر بيانات حقيقية وقد يحوّل الطلب البديل في سلة إلى «طلب جديد». استخدميها على طلبات الاختبار فقط.`,
      confirmLabel: 'تسجيل الحالة',
      action: () =>
        actions.run(
          `simulate:${event.code}`,
          '/api/returns/carrier-simulator',
          { returnRequestId: requestId, carrier: picked, code: event.code },
          describeResult,
        ),
    });

  return (
    <div className="space-y-2 rounded-md border border-dashed border-amber-400 bg-amber-50/60 p-2">
      <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-amber-900">
        <FlaskConical className="h-4 w-4" />
        <span>محاكاة شركة الشحن (للاختبار)</span>
        <div className="ms-auto flex gap-1">
          {(Object.keys(CARRIER_NAMES) as Carrier[]).map((id) => (
            <Button
              key={id}
              size="sm"
              variant={picked === id ? 'default' : 'outline'}
              className="h-9 px-3 sm:h-7"
              onClick={() => setPicked(id)}
            >
              {CARRIER_NAMES[id]}
            </Button>
          ))}
        </div>
      </div>
      {hasTracking ? (
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          {events[picked].map((event) => (
            <Button
              key={event.code}
              size="sm"
              variant="outline"
              className="h-11 bg-white sm:h-8"
              disabled={actions.busy !== null}
              onClick={() => play(event)}
            >
              {event.label}
              <span dir="ltr" className="ms-1 text-[10px] text-muted-foreground">
                {event.code}
              </span>
            </Button>
          ))}
        </div>
      ) : (
        <p className="text-xs text-amber-900">لا يوجد رقم تتبع؛ حدّثي البوليصة من سلة أولاً.</p>
      )}
    </div>
  );
}
