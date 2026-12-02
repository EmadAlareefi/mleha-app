'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Bell, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useNavBadges, type ResolvedNavBadge } from '@/components/hooks/useNavBadges';

const TONE_CLASSES: Record<ResolvedNavBadge['tone'], string> = {
  danger: 'bg-red-600 text-white',
  warning: 'bg-amber-500 text-white',
  info: 'bg-indigo-600 text-white',
};

export function formatBadgeCount(value: number) {
  return value > 99 ? '99+' : String(value);
}

/** Small count pill used on the bell, the home cards and the list rows. */
export function CountPill({
  value,
  tone,
  className = '',
}: {
  value: number;
  tone: ResolvedNavBadge['tone'];
  className?: string;
}) {
  return (
    <span
      className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold leading-5 tabular-nums ${TONE_CLASSES[tone]} ${className}`}
    >
      {formatBadgeCount(value)}
    </span>
  );
}

export default function NavNotificationsBell() {
  const { badges, total, loading, error, refresh, markSeen } = useNavBadges();
  const [open, setOpen] = useState(false);

  // Installed app (PWA): mirror the total on the home-screen icon where supported.
  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (total > 0) nav.setAppBadge?.(total).catch(() => {});
    else nav.clearAppBadge?.().catch(() => {});
  }, [total]);

  const topTone: ResolvedNavBadge['tone'] = badges[0]?.tone ?? 'info';
  const work = badges.filter((badge) => badge.kind === 'work');
  const news = badges.filter((badge) => badge.kind === 'news');

  const renderRow = (badge: ResolvedNavBadge) => (
    <li key={badge.key}>
      <Link
        href={badge.href}
        prefetch={false}
        onClick={() => {
          if (badge.kind === 'news') markSeen([badge.key]);
          setOpen(false);
        }}
        className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-slate-50"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-lg">
          {badge.icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-slate-900">{badge.title}</span>
          <span className="block truncate text-xs text-slate-500">{badge.label}</span>
        </span>
        {badge.kind === 'work' ? (
          <CountPill value={badge.display} tone={badge.tone} />
        ) : (
          <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
            جديد
          </span>
        )}
      </Link>
    </li>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="relative border"
          title="التنبيهات"
          aria-label={total > 0 ? `التنبيهات: ${total}` : 'التنبيهات'}
        >
          <Bell className="h-4 w-4" />
          {total > 0 && (
            <CountPill value={total} tone={topTone} className="absolute -top-2 -end-2 shadow ring-2 ring-background" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-2">
        <div className="flex items-center justify-between px-2 py-1">
          <p className="text-sm font-bold text-slate-900">التنبيهات</p>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => void refresh()}
            title="تحديث"
            aria-label="تحديث"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
        {loading && <p className="px-2 py-4 text-center text-xs text-slate-500">جاري التحميل...</p>}
        {!loading && badges.length === 0 && (
          <p className="px-2 py-4 text-center text-xs text-slate-500">
            {error ? 'تعذر تحميل التنبيهات' : 'لا يوجد شيء بانتظارك الآن 🎉'}
          </p>
        )}
        {work.length > 0 && (
          <>
            <p className="px-2 pt-2 text-[11px] font-semibold text-slate-400">أعمال بانتظارك</p>
            <ul>{work.map(renderRow)}</ul>
          </>
        )}
        {news.length > 0 && (
          <>
            <p className="px-2 pt-2 text-[11px] font-semibold text-slate-400">جديد</p>
            <ul>{news.map(renderRow)}</ul>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
