'use client';

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useSession } from 'next-auth/react';
import type { NavBadge, NavBadgesResponse } from '@/app/lib/nav-badges';
import type { ServiceKey } from '@/app/lib/service-definitions';

const POLL_MS = 60_000;
const SEEN_EVENT = 'nav-badges:seen';

export type ResolvedNavBadge = NavBadge & {
  /** Number shown on the badge: the queue size, or unseen news events. */
  display: number;
};

// One fetch and one poll timer for the whole page, however many components
// read the badges (navbar bell, home cards).
type Store = { data: NavBadgesResponse | null; error: boolean };
let store: Store = { data: null, error: false };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let inflight: Promise<void> | null = null;
let subscribers = 0;

function emit() {
  listeners.forEach((listener) => listener());
}

async function load() {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch('/api/nav-badges', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      store = { data: (await res.json()) as NavBadgesResponse, error: false };
    } catch {
      store = { ...store, error: true };
    }
    emit();
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

function onVisibility() {
  if (document.visibilityState === 'visible') void load();
}

function start() {
  subscribers += 1;
  if (subscribers > 1) return;
  void load();
  timer = setInterval(() => {
    if (document.visibilityState === 'visible') void load();
  }, POLL_MS);
  document.addEventListener('visibilitychange', onVisibility);
}

function stop() {
  subscribers -= 1;
  if (subscribers > 0) return;
  if (timer) clearInterval(timer);
  timer = null;
  document.removeEventListener('visibilitychange', onVisibility);
}

/* ---------- "seen" times, per user, in localStorage ---------- */

type SeenMap = Partial<Record<ServiceKey, string>>;

function seenStorageKey(userId: string) {
  return `nav-badges:seen:${userId}`;
}

function readSeen(userId: string | null): SeenMap {
  if (!userId || typeof window === 'undefined') return {};
  try {
    return JSON.parse(window.localStorage.getItem(seenStorageKey(userId)) || '{}') as SeenMap;
  } catch {
    return {};
  }
}

/** Marks a page's news as read (called when the user opens it). */
export function markNavBadgesSeen(userId: string | null | undefined, keys: ServiceKey[]) {
  if (!userId || keys.length === 0 || typeof window === 'undefined') return;
  const seen = readSeen(userId);
  const now = new Date().toISOString();
  keys.forEach((key) => {
    seen[key] = now;
  });
  try {
    window.localStorage.setItem(seenStorageKey(userId), JSON.stringify(seen));
  } catch {
    // storage full or blocked: badges simply stay until the next visit
  }
  window.dispatchEvent(new Event(SEEN_EVENT));
}

let seenVersion = 0;
function subscribeSeen(callback: () => void) {
  const handler = () => {
    seenVersion += 1;
    callback();
  };
  window.addEventListener(SEEN_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(SEEN_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

/* ---------- hook ---------- */

export function useNavBadges() {
  const { data: session, status } = useSession();
  const userId = ((session?.user as any)?.id as string | undefined) ?? null;
  const enabled = status === 'authenticated';

  const subscribe = useCallback((callback: () => void) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  }, []);
  const snapshot = useSyncExternalStore(
    subscribe,
    () => store,
    () => store,
  );
  const seenTick = useSyncExternalStore(
    subscribeSeen,
    () => seenVersion,
    () => 0,
  );

  useEffect(() => {
    if (!enabled) return;
    start();
    return stop;
  }, [enabled]);

  const badges = useMemo<ResolvedNavBadge[]>(() => {
    void seenTick;
    const raw = snapshot.data?.badges ?? [];
    const seen = readSeen(userId);
    // Several entries can share a key (a new page that also has news): merge.
    const merged = new Map<ServiceKey, ResolvedNavBadge>();
    for (const badge of raw) {
      let display = badge.count;
      if (badge.kind === 'news') {
        const seenAt = seen[badge.key] ? Date.parse(seen[badge.key]!) : 0;
        display = (badge.events ?? []).filter((at) => Date.parse(at) > seenAt).length;
      }
      if (display <= 0) continue;
      const existing = merged.get(badge.key);
      if (!existing) {
        merged.set(badge.key, { ...badge, display });
      } else if (existing.kind === 'news' && badge.kind === 'work') {
        // The queue count says more than "new page"; show the work badge.
        merged.set(badge.key, { ...badge, display });
      } else if (existing.kind === badge.kind) {
        existing.display += display;
      }
    }
    const toneRank = { danger: 0, warning: 1, info: 2 } as const;
    return Array.from(merged.values()).sort(
      (a, b) => toneRank[a.tone] - toneRank[b.tone] || b.display - a.display,
    );
  }, [snapshot.data, seenTick, userId]);

  const byKey = useMemo(() => new Map(badges.map((badge) => [badge.key, badge])), [badges]);
  const total = badges.reduce((sum, badge) => sum + badge.display, 0);
  const newsCount = badges.filter((badge) => badge.kind === 'news').length;

  return {
    badges,
    byKey,
    total,
    newsCount,
    loading: enabled && !snapshot.data && !snapshot.error,
    error: snapshot.error,
    refresh: load,
    markSeen: (keys: ServiceKey[]) => markNavBadgesSeen(userId, keys),
  };
}
