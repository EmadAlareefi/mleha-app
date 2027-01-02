import { prisma } from '@/lib/prisma';
import { hasServiceAccess } from '@/app/lib/service-access';
import { serviceDefinitions, type ServiceKey } from '@/app/lib/service-definitions';
import { getQueueStats, MERCHANT_ID } from '@/app/lib/order-prep/queue';
import { getCompanyBacklog } from '@/app/lib/shipping/board';
import { loadShortageCounts } from '@/app/lib/shortages/view';
import { log } from '@/app/lib/logger';

/**
 * Navbar notification badges.
 *
 * - `work`: a count of things waiting for someone with this service (always
 *   shown while it is above zero).
 * - `news`: timestamps of things that happened to this user (a new reward,
 *   a decided staff order, a newly added page). The browser compares them with
 *   when the user last opened the page, so only unseen ones count.
 */
export type NavBadgeKind = 'work' | 'news';

export type NavBadge = {
  key: ServiceKey;
  kind: NavBadgeKind;
  title: string;
  href: string;
  icon: string;
  /** Short Arabic description of what the count means. */
  label: string;
  /** work: the pending count. news: unused (0). */
  count: number;
  /** news: ISO timestamps of recent events, newest first. */
  events?: string[];
  /** Red for things that are going wrong, amber for normal queues. */
  tone: 'danger' | 'warning' | 'info';
};

export type NavBadgesResponse = {
  badges: NavBadge[];
  generatedAt: string;
};

/** Pages added recently: shown as "جديد" until the user opens them. */
const NEW_SERVICES: Partial<Record<ServiceKey, string>> = {
  'staff-orders': '2026-12-02T00:00:00Z',
  'staff-orders-manage': '2026-12-02T00:00:00Z',
  'international-orders': '2026-12-02T00:00:00Z',
  complaints: '2026-12-15T00:00:00Z',
  'international-analytics': '2026-12-22T00:00:00Z',
  'shortage-sourcing': '2026-12-29T00:00:00Z',
  'shortage-decisions': '2026-12-29T00:00:00Z',
};
const NEW_SERVICE_DAYS = 21;
const NEWS_WINDOW_DAYS = 30;
const NEWS_LIMIT = 30;

// Shared queue counts are the same for everyone; keep them briefly so many
// open tabs polling at once cost one query per counter.
const SHARED_TTL_MS = 20_000;
const sharedCache = new Map<string, { at: number; value: Promise<unknown> }>();

function sharedValue<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = sharedCache.get(key);
  if (hit && Date.now() - hit.at < SHARED_TTL_MS) return hit.value as Promise<T>;
  const value = load().catch((error) => {
    sharedCache.delete(key);
    throw error;
  });
  sharedCache.set(key, { at: Date.now(), value });
  return value;
}

const shared = (key: string, load: () => Promise<number>) => sharedValue(key, load);

type WorkSpec = {
  key: ServiceKey;
  label: string;
  tone: NavBadge['tone'];
  /** Per-user counts skip the shared cache. */
  perUser?: boolean;
  /** Extra guard beyond service access (e.g. needs a user id). */
  enabled?: (ctx: Ctx) => boolean;
  count: (ctx: Ctx) => Promise<number>;
};

type Ctx = { userId: string | null; roles: string[]; isAdmin: boolean; isEmployee: boolean };

/** Same backlog the live dashboard shows (ignores stale tasks shipped elsewhere). */
function shippingBacklog() {
  return sharedValue('shipping-backlog', async () => {
    const rows = await getCompanyBacklog(new Date());
    return {
      labelReady: rows.reduce((sum, row) => sum + row.labelReady, 0),
      problem: rows.reduce((sum, row) => sum + row.problem, 0),
    };
  });
}

const shortageCounts = () => sharedValue('shortage-counts', loadShortageCounts);

const ACTIVE_DELIVERY_STATUSES = ['assigned', 'picked_up', 'in_transit'];

const WORK: WorkSpec[] = [
  {
    key: 'order-prep',
    label: 'طلبات بانتظار التحضير',
    tone: 'warning',
    count: async () => (await getQueueStats()).waiting,
  },
  {
    key: 'order-shipping',
    label: 'بوالص جاهزة للطباعة',
    tone: 'warning',
    count: async () => (await shippingBacklog()).labelReady,
  },
  {
    key: 'admin-order-prep',
    label: 'شحنات متعثرة وتصعيدات مفتوحة',
    tone: 'danger',
    count: async () => {
      const [backlog, escalations] = await Promise.all([
        shippingBacklog(),
        prisma.orderPrepEscalation.count({ where: { merchantId: MERCHANT_ID, resolvedAt: null } }),
      ]);
      return backlog.problem + escalations;
    },
  },
  {
    key: 'order-shortages',
    label: 'نواقص لم تُحل',
    tone: 'danger',
    count: () => prisma.orderPrepUnavailableItem.count({ where: { resolvedAt: null } }),
  },
  {
    key: 'shortage-sourcing',
    label: 'قطع ناقصة تحتاج موعد توفر',
    tone: 'danger',
    count: async () => (await shortageCounts()).toSource,
  },
  {
    key: 'shortage-decisions',
    label: 'طلبات غير مكتملة تحتاج قراراً أو إجراء',
    tone: 'danger',
    count: async () => {
      const counts = await shortageCounts();
      return counts.toDecide + counts.staff;
    },
  },
  {
    key: 'international-orders',
    label: 'طلبات دولية موقوفة بانتظار البيانات',
    tone: 'warning',
    count: () =>
      prisma.shippingInfoRequest.count({
        where: {
          OR: [
            { holdActive: true, status: { in: ['pending', 'failed'] } },
            { status: { in: ['needs_address', 'fee_dropped'] } },
          ],
        },
      }),
  },
  {
    key: 'returns-management',
    label: 'مرتجعات وصلت المستودع أو تحتاج تدخل',
    tone: 'warning',
    // pending_review is the customer's side (the piece is still on its way back),
    // so it isn't counted: staff work starts once the return arrives.
    count: () =>
      prisma.returnRequest.count({
        where: {
          OR: [
            { status: 'delivered' },
            {
              processingStatus: 'needs_attention',
              status: { notIn: ['completed', 'cancelled', 'rejected'] },
            },
          ],
        },
      }),
  },
  {
    key: 'complaints',
    label: 'شكاوى بانتظار المراجعة',
    tone: 'warning',
    count: () => prisma.complaint.count({ where: { status: 'new', archivedAt: null } }),
  },
  {
    key: 'staff-orders-manage',
    label: 'طلبات موظفين بانتظار الاعتماد',
    tone: 'warning',
    count: () => prisma.staffOrder.count({ where: { status: 'PENDING' } }),
  },
  {
    key: 'salla-purchase-requests',
    label: 'طلبات شراء جديدة',
    tone: 'info',
    // Requests left untouched for a month are abandoned, not work.
    count: () =>
      prisma.sallaPurchaseRequest.count({
        where: { status: 'requested', requestedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
      }),
  },
  {
    key: 'delivery-agent-tasks',
    label: 'مهام أنجزها المناديب بانتظار التأكيد',
    tone: 'info',
    // Older unconfirmed tasks are a closed backlog nobody revisits.
    count: () =>
      prisma.deliveryAgentTask.count({
        where: { status: 'agent_completed', updatedAt: { gte: new Date(Date.now() - 14 * 86_400_000) } },
      }),
  },
  {
    key: 'my-deliveries',
    label: 'شحنات ومهام مسندة إليك',
    tone: 'warning',
    perUser: true,
    enabled: (ctx) => Boolean(ctx.userId) && !ctx.isAdmin,
    count: async ({ userId }) => {
      const [shipments, tasks] = await Promise.all([
        prisma.shipmentAssignment.count({
          where: { deliveryAgentId: userId!, status: { in: ACTIVE_DELIVERY_STATUSES } },
        }),
        prisma.deliveryAgentTask.count({
          where: { deliveryAgentId: userId!, status: { in: ['pending', 'in_progress'] } },
        }),
      ]);
      return shipments + tasks;
    },
  },
];

type NewsSpec = {
  key: ServiceKey;
  label: string;
  /** Pages everyone may open regardless of assigned services. */
  open?: boolean;
  events: (ctx: Ctx, since: Date) => Promise<Date[]>;
};

const NEWS: NewsSpec[] = [
  {
    key: 'my-recognition',
    label: 'مكافأة أو ملاحظة جديدة في سجلك',
    events: async ({ userId }, since) => {
      if (!userId) return [];
      const rows = await prisma.userRecognition.findMany({
        where: { userId, createdAt: { gte: since } },
        select: { createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: NEWS_LIMIT,
      });
      return rows.map((row) => row.createdAt);
    },
  },
  {
    key: 'staff-orders',
    label: 'تم البت في طلب فستان لك',
    open: true,
    events: async ({ userId }, since) => {
      if (!userId) return [];
      const rows = await prisma.staffOrder.findMany({
        where: { userId, decidedAt: { gte: since }, status: { in: ['APPROVED', 'REJECTED'] } },
        select: { decidedAt: true },
        orderBy: { decidedAt: 'desc' },
        take: NEWS_LIMIT,
      });
      return rows.flatMap((row) => (row.decidedAt ? [row.decidedAt] : []));
    },
  },
];

const serviceByKey = new Map(serviceDefinitions.map((service) => [service.key, service]));

function base(key: ServiceKey) {
  const service = serviceByKey.get(key);
  return {
    key,
    title: service?.title ?? key,
    href: service?.href ?? '/',
    icon: service?.icon ?? '🔔',
  };
}

/** Badges for the signed-in user, limited to the services they can open. */
export async function getNavBadges(session: any): Promise<NavBadgesResponse> {
  const user = (session?.user ?? {}) as any;
  const roles: string[] = Array.isArray(user.roles) ? user.roles : user.role ? [user.role] : [];
  const ctx: Ctx = {
    userId: typeof user.id === 'string' && user.id ? user.id : null,
    roles,
    isAdmin: user.role === 'admin' || roles.includes('admin'),
    // Matches middleware: every employee (not manufacturer accounts) may open /staff-orders.
    isEmployee: user.userType !== 'manufacturer',
  };
  const canOpen = (key: ServiceKey, open = false) => open || hasServiceAccess(session, key);

  const workPromises = WORK.filter(
    (spec) => canOpen(spec.key) && (spec.enabled ? spec.enabled(ctx) : true),
  ).map(async (spec): Promise<NavBadge | null> => {
    try {
      const count = spec.perUser ? await spec.count(ctx) : await shared(spec.key, () => spec.count(ctx));
      return { ...base(spec.key), kind: 'work', label: spec.label, tone: spec.tone, count };
    } catch (error) {
      log.warn('nav-badges: work count failed', {
        key: spec.key,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  });

  const since = new Date(Date.now() - NEWS_WINDOW_DAYS * 86_400_000);
  const newsPromises = NEWS.filter((spec) => canOpen(spec.key, spec.open && ctx.isEmployee)).map(
    async (spec): Promise<NavBadge | null> => {
      try {
        const events = await spec.events(ctx, since);
        if (events.length === 0) return null;
        return {
          ...base(spec.key),
          kind: 'news',
          label: spec.label,
          tone: 'info',
          count: 0,
          events: events.map((date) => date.toISOString()),
        };
      } catch (error) {
        log.warn('nav-badges: news failed', {
          key: spec.key,
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      }
    },
  );

  const now = Date.now();
  const newServiceBadges: NavBadge[] = Object.entries(NEW_SERVICES).flatMap(([key, addedAt]) => {
    const serviceKey = key as ServiceKey;
    const added = Date.parse(addedAt!);
    if (!Number.isFinite(added) || now - added > NEW_SERVICE_DAYS * 86_400_000) return [];
    const service = serviceByKey.get(serviceKey);
    const open = serviceKey === 'staff-orders' && ctx.isEmployee;
    if (!service || (service.hideFromDashboard && !open) || !canOpen(serviceKey, open)) return [];
    return [
      {
        ...base(serviceKey),
        kind: 'news',
        label: 'صفحة جديدة متاحة لك',
        tone: 'info',
        count: 0,
        events: [new Date(added).toISOString()],
      },
    ];
  });

  const results = await Promise.all([...workPromises, ...newsPromises]);
  const badges = [...results.filter((badge): badge is NavBadge => badge !== null), ...newServiceBadges];
  return { badges, generatedAt: new Date().toISOString() };
}
