import { periodDays, previousPeriod, resolvePeriod, type Period } from '@/app/lib/analytics/period';
import { RIYADH_OFFSET_MS } from '@/app/lib/order-prep/riyadh-time';

const DAY_MS = 86_400_000;
const MAX_DAYS = 366;

/** Orders before this mostly lack a delivery country, so they can't be counted. */
export const DATA_START_MS = Date.UTC(2025, 11, 1) - RIYADH_OFFSET_MS;

const day = (value: string | null | undefined): number | null => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) ? ms - RIYADH_OFFSET_MS : null;
};

/** The shared report periods plus 90 days, 12 months and ranges of up to a year. */
export function resolveInternationalPeriod(
  params: { preset?: string | null; from?: string | null; to?: string | null },
  nowMs: number = Date.now(),
): { current: Period; previous: Period | null } {
  const today = resolvePeriod({ preset: 'today' }, nowMs).from.getTime();
  let current: Period;
  const from = day(params.from);
  const until = day(params.to) ?? from;
  if (params.preset === 'custom' && from !== null && until !== null && Math.min(from, until) <= nowMs) {
    const start = Math.min(from, until);
    const end = Math.min(Math.max(from, until) + DAY_MS, start + MAX_DAYS * DAY_MS, nowMs);
    current = { from: new Date(start), to: new Date(end), label: 'فترة مخصصة', key: `custom:${start}:${Math.max(from, until)}` };
  } else if (params.preset === '7d' || params.preset === 'month') {
    current = resolvePeriod({ preset: params.preset }, nowMs);
  } else if (params.preset === '90d') {
    current = { from: new Date(today - 89 * DAY_MS), to: new Date(nowMs), label: 'آخر 90 يوماً', key: '90d' };
  } else if (params.preset === '12m') {
    current = { from: new Date(today - 364 * DAY_MS), to: new Date(nowMs), label: 'آخر 12 شهراً', key: '12m' };
  } else {
    current = resolvePeriod({ preset: '30d' }, nowMs);
  }
  if (current.from.getTime() < DATA_START_MS && current.to.getTime() > DATA_START_MS) {
    current = { ...current, from: new Date(DATA_START_MS) };
  }
  const before = previousPeriod(current);
  // A comparison with months that have no country data would show false growth.
  return { current, previous: before.from.getTime() >= DATA_START_MS ? before : null };
}

export { periodDays };
export type { Period };
