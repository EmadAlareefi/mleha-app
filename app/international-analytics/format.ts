import type { Better, Format, Kpi } from '@/app/lib/international-analytics/types';

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

export const count = (value: number) => whole.format(value);

export function format(value: number | null | undefined, kind: Format): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  switch (kind) {
    case 'sar':
      return `${whole.format(value)} ر.س`;
    case 'pct':
      return `${value.toFixed(value === 0 || Math.abs(value) >= 99.95 ? 0 : 1)}%`;
    case 'hours':
      return value >= 48 ? `${(value / 24).toFixed(1)} يوم` : value >= 1 ? `${value.toFixed(1)} ساعة` : `${Math.round(value * 60)} دقيقة`;
    case 'dec':
      return value.toFixed(value >= 100 ? 0 : 2);
    case 'kg':
      return `${value >= 100 ? whole.format(value) : value.toFixed(1)} كجم`;
    default:
      return whole.format(value);
  }
}

/** Axis ticks: short, no unit. */
export const tick = (value: number, kind: Format) => (kind === 'hours' ? String(Math.round((value / 24) * 10) / 10) : value >= 10_000 ? compact.format(value) : whole.format(value));

export type Change = { text: string; up: boolean; tone: 'good' | 'bad' | 'flat' };

/** Points for percentages, relative change for the rest. Null when there is nothing fair to compare. */
export function change(value: number | null, previous: number | null, kind: Format, better: Better): Change | null {
  if (value === null || previous === null) return null;
  const diff = value - previous;
  const size = kind === 'pct' ? Math.abs(diff) : previous === 0 ? (value === 0 ? 0 : null) : Math.abs(diff / previous) * 100;
  if (size === null) return null;
  if (size < 0.5) return { text: 'دون تغيير', up: true, tone: 'flat' };
  const up = diff > 0;
  return {
    text: kind === 'pct' ? `${size.toFixed(1)} نقطة` : `${size.toFixed(size < 10 ? 1 : 0)}%`,
    up,
    tone: better === 'none' ? 'flat' : (better === 'up') === up ? 'good' : 'bad',
  };
}

export const kpiChange = (kpi: Kpi) => change(kpi.value, kpi.previous, kpi.format, kpi.better);
