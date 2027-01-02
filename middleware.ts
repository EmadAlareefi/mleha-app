import { withAuth } from 'next-auth/middleware';
import { NextResponse } from 'next/server';
import { serviceDefinitions, ServiceKey } from '@/app/lib/service-definitions';
import { prisma } from '@/lib/prisma';
import { isUnknownPagePath } from '@/lib/app-routes';

export const runtime = 'nodejs';

// Soft, per-instance cache to bound how often middleware hits the DB to
// check isActive. Not a security boundary (serverless instances aren't
// guaranteed to share it) — a deactivated user is blocked within, at worst,
// one TTL window of their next request.
const DEACTIVATION_CACHE_TTL_MS = 10_000;
const deactivationCache = new Map<string, { isActive: boolean; checkedAt: number }>();

async function isOrderUserActive(userId: string): Promise<boolean> {
  const cached = deactivationCache.get(userId);
  if (cached && Date.now() - cached.checkedAt < DEACTIVATION_CACHE_TTL_MS) {
    return cached.isActive;
  }
  const row = await prisma.orderUser.findUnique({
    where: { id: userId },
    select: { isActive: true },
  });
  const isActive = row?.isActive ?? false;
  deactivationCache.set(userId, { isActive, checkedAt: Date.now() });
  return isActive;
}

function clearAuthCookies(res: NextResponse) {
  res.cookies.delete('next-auth.session-token');
  res.cookies.delete('__Secure-next-auth.session-token');
}

const PUBLIC_PATHS = [
  '/returns',
  // Customer self-service (cancel / edit before prep): one-time code, no staff session.
  '/my-order',
  // International orders: the customer completes their shipping info through a signed link.
  '/shipping-info',
  // Public order tracking by order number + mobile, waybill or mobile.
  '/track',
  '/api/returns',
  '/api/orders/lookup',
  '/api/products/category',
  '/api/order-users',
  '/api/order-assignments',
  '/api/order-prep',
  // Shipping v2: each route checks the session (or CRON_SECRET) itself.
  '/api/shipping-v2',
  '/api/warehouses',
  '/api/webhooks',
  '/api/auth',
  '/api/salla/sync-invoices',
  // Storefront "notify me" widget: the script itself and the endpoint it posts to.
  // The endpoint enforces its own origin allowlist and rate limits.
  '/api/public',
  // Hermes assistant API: no session; every route authenticates its own
  // scoped, hashed service API key (app/lib/hermes/handler.ts).
  '/api/integrations/hermes',
  '/embed',
  // Called by Vercel Cron, which carries no session; guarded by CRON_SECRET.
  '/api/salla/availability-requests/check-stock',
  '/api/customer-journey/process',
  // Customer order changes: the worker checks CRON_SECRET, the admin route its own session.
  '/api/order-manage',
  // Shipping-info reminders: the worker checks CRON_SECRET, the admin route its own session.
  '/api/shipping-info',
  '/api/expenses/process-subscriptions',
  '/api/expenses/sync-invoices',
  // Shipment problem detector: Vercel Cron, guarded by CRON_SECRET in the route.
  '/api/complaints/shipments/detect',
  // Shortage cycle worker: Vercel Cron, guarded by CRON_SECRET in the route.
  '/api/shortages/worker',
  '/salla/webhook',
  '/logo.png',
  '/manifest.webmanifest',
  // PWA icons, worker and offline page: fetched without a session.
  '/pwa',
  '/service-worker.js',
  '/offline.html',
  '/cv.pdf',
  '/trademark.pdf',
];

// Public document delivery is handled below `/api/public` and requires an
// expiring HMAC signature. Admin invoice pages remain session-protected.
const PUBLIC_PATTERNS: RegExp[] = [];

// Expenses integration: with a bearer key, GET/POST on /api/expenses, PATCH on
// /api/expenses/[id], POST on its attachments and GET on an uploaded file skip the
// session check; those routes verify EXPENSES_API_KEY themselves (wrong key → 401).
// DELETE and everything else still need a staff session.
const EXPENSE_SUBROUTES = new Set(['ad-connections', 'documents', 'files', 'process-subscriptions', 'subscriptions', 'sync-invoices']);
type KeyRequest = { method: string; nextUrl: { pathname: string }; headers: Headers };
const hasBearer = (req: KeyRequest) => /^bearer(\s|$)/i.test(req.headers.get('authorization') || '');
const isExpenseApiKeyRequest = (req: KeyRequest) => {
  if (!hasBearer(req)) return false;
  const path = req.nextUrl.pathname.replace(/\/$/, '');
  if (path === '/api/expenses') return req.method === 'GET' || req.method === 'POST';
  if (/^\/api\/expenses\/files\/[^/]+$/.test(path)) return req.method === 'GET';
  const [, id, attachments] = /^\/api\/expenses\/([^/]+)(\/attachments)?$/.exec(path) ?? [];
  if (!id || EXPENSE_SUBROUTES.has(id)) return false;
  return req.method === (attachments ? 'POST' : 'PATCH');
};

// Complaints integration (Maleha): any bearer request reaches the complaints
// routes, so a wrong key gets a JSON 401 and never a login redirect. Every route
// there calls complaintsActor, which checks the key and refuses to fall back to
// the session when a bearer header is present.
const isComplaintsApiKeyRequest = (req: KeyRequest) => hasBearer(req) && /^\/api\/complaints(\/|$)/.test(req.nextUrl.pathname);

const isPublicPath = (pathname: string) =>
  PUBLIC_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`)
  ) ||
  PUBLIC_PATTERNS.some((pattern) => pattern.test(pathname)) ||
  // No page lives here: let Next.js show its not-found page instead of
  // sending a customer with a mistyped link to the staff login.
  isUnknownPagePath(pathname);

const STAFF_ORDER_SELF_PATH = /^\/staff-orders\/?$/;

const SERVICE_PATHS = new Map<ServiceKey, RegExp[]>([
  ['promo-monitor', [/^\/promo-monitor(\/.*)?$/]],
  [
    'order-prep',
    [/^\/order-prep(\/.*)?$/, /^\/order-history(\/.*)?$/, /^\/api\/promo-limit\/order-check$/],
  ],
  [
    'order-shortages',
    [/^\/order-shortages(\/.*)?$/, /^\/api\/order-prep\/unavailable-items(\/.*)?$/],
  ],
  ['shortage-sourcing', [/^\/order-shortages(\/.*)?$/, /^\/api\/shortages\/sourcing\/?$/]],
  ['shortage-decisions', [/^\/shortage-decisions(\/.*)?$/, /^\/api\/shortages\/decisions\/?$/]],
  [
    'order-shipping',
    [
      /^\/order-shipping(\/.*)?$/,
      /^\/local-shipping\/tracking$/,
      /^\/api\/salla\/create-shipment(\/.*)?$/,
      /^\/api\/salla\/shipments(\/.*)?$/,
      /^\/api\/local-shipping(\/.*)?$/,
      /^\/api\/shipment-assignments(\/.*)?$/,
      /^\/api\/delivery-agents(\/.*)?$/,
      /^\/api\/promo-limit\/order-check$/,
    ],
  ],
  [
    'admin-order-prep',
    [
      /^\/admin\/order-prep(\/.*)?$/,
      // The live dashboard's stuck-orders panel and order journey sheet;
      // each route checks admin-order-prep itself (requireBoardUser).
      /^\/api\/admin\/stuck-orders(\/.*)?$/,
      /^\/api\/promo-limit\/order-check$/,
    ],
  ],
  ['international-analytics', [/^\/international-analytics(\/.*)?$/, /^\/api\/international-analytics(\/.*)?$/]],
  ['international-orders', [/^\/international-orders(\/.*)?$/, /^\/api\/international-orders(\/.*)?$/]],
  // The live dashboard serves shipping-board users a shipping-only view.
  ['shipping-board', [/^\/admin\/order-prep\/live$/]],
  ['warehouse', [/^\/warehouse(\/.*)?$/, /^\/api\/shipments(\/.*)?$/]],
  [
    'local-shipping',
    [
      /^\/local-shipping(\/.*)?$/,
      /^\/api\/local-shipping(\/.*)?$/,
      /^\/api\/shipment-assignments(\/.*)?$/,
      /^\/api\/shipments(\/.*)?$/,
      /^\/api\/promo-limit\/order-check$/,
    ],
  ],
  ['warehouse-locations', [/^\/warehouse-locations(\/.*)?$/]],
  [
    'search-update-stock',
    [
      /^\/warehouse\/search-update-stock(\/.*)?$/,
      /^\/api\/warehouse\/stock-search(\/.*)?$/,
      /^\/api\/salla\/products\/quantities\/bulk(\/.*)?$/,
      /^\/api\/product-locations(\/.*)?$/,
    ],
  ],
  ['barcode-labels', [/^\/barcode-labels(\/.*)?$/]],
  [
    'shipment-assignments',
    [/^\/shipment-assignments(\/.*)?$/, /^\/api\/shipment-assignments(\/.*)?$/, /^\/api\/shipments(\/.*)?$/],
  ],
  [
    'delivery-agent-tasks',
    [/^\/delivery-agent-tasks(\/.*)?$/, /^\/api\/delivery-agent-tasks(\/.*)?$/, /^\/api\/delivery-agents(\/.*)?$/],
  ],
  [
    'delivery-agent-wallets',
    [/^\/delivery-agent-wallets(\/.*)?$/, /^\/api\/delivery-agent-wallets(\/.*)?$/],
  ],
  [
    'affiliate-management',
    [/^\/affiliate-management(\/.*)?$/, /^\/api\/affiliate-management(\/.*)?$/],
  ],
  ['order-invoice-search', [/^\/order-invoice-search(\/.*)?$/]],
  [
    'salla-product-search',
    [
      /^\/salla\/product-search(\/.*)?$/,
      /^\/api\/salla\/product-search(\/.*)?$/,
      /^\/api\/salla\/purchase-requests(\/.*)?$/,
    ],
  ],
  ['cod-tracker', [/^\/cod-tracker(\/.*)?$/]],
  [
    'my-deliveries',
    [
      /^\/my-deliveries(\/.*)?$/,
      /^\/api\/shipment-assignments(\/.*)?$/,
      /^\/api\/delivery-agent-tasks(\/.*)?$/,
      /^\/api\/delivery-agent-wallets(\/.*)?$/,
    ],
  ],
  ['returns-management', [/^\/returns-management(\/.*)?$/, /^\/cancel-shipment(\/.*)?$/, /^\/local-shipping\/tracking$/, /^\/api\/local-shipping\/tracking$/]],
  ['returns-inspection', [/^\/returns-inspection(\/.*)?$/, /^\/api\/shipments(\/.*)?$/]],
  ['returns-priority', [/^\/returns-priority(\/.*)?$/]],
  ['returns-gifts', [/^\/returns-gifts(\/.*)?$/]],
  [
    'salla-products',
    [
      /^\/salla\/products(\/.*)?$/,
      /^\/api\/salla\/products(\/.*)?$/,
      /^\/api\/salla\/requests(\/.*)?$/,
      /^\/api\/product-suppliers(\/.*)?$/,
    ],
  ],
  [
    'salla-manufacturer-links',
    [
      /^\/salla\/manufacturer-links(\/.*)?$/,
      /^\/api\/salla\/products(\/.*)?$/,
      /^\/api\/product-suppliers(\/.*)?$/,
    ],
  ],
  [
    'salla-notify',
    [
      /^\/salla\/notify(\/.*)?$/,
      /^\/api\/salla\/availability-requests(\/.*)?$/,
      /^\/api\/salla\/products(\/.*)?$/,
    ],
  ],
  [
    'marketing-campaigns',
    [/^\/marketing(\/.*)?$/, /^\/api\/marketing(\/.*)?$/],
  ],
  [
    'notify-script-editor',
    [
      /^\/developer\/notify-me(\/.*)?$/,
      /^\/api\/developer\/notify-me-script(\/.*)?$/,
    ],
  ],
  [
    'salla-product-reviews',
    [
      /^\/salla\/product-reviews(\/.*)?$/,
      /^\/api\/salla\/product-reviews(\/.*)?$/,
      /^\/api\/salla\/products(\/.*)?$/,
    ],
  ],
  [
    'salla-size-guides',
    [
      /^\/salla\/size-guides(\/.*)?$/,
      /^\/api\/salla\/size-guides(\/.*)?$/,
    ],
  ],
  [
    'salla-restock-eta',
    [
      /^\/salla\/restock-eta(\/.*)?$/,
      /^\/api\/salla\/restock-eta(\/.*)?$/,
    ],
  ],
  [
    'salla-purchase-requests',
    [
      /^\/salla\/purchase-requests(\/.*)?$/,
      /^\/api\/salla\/purchase-requests(\/.*)?$/,
      /^\/api\/salla\/products(\/.*)?$/,
    ],
  ],
  ['settings', [/^\/settings(\/.*)?$/, /^\/erp-settings(\/.*)?$/, /^\/api\/settings\/ad-credentials$/]],
  [
    'order-users-management',
    [/^\/order-users-management(\/.*)?$/, /^\/api\/printers(\/.*)?$/],
  ],
  ['user-recognition', [/^\/user-recognition(\/.*)?$/]],
  ['my-recognition', [/^\/my-recognition(\/.*)?$/]],
  ['staff-orders', [/^\/staff-orders\/?$/]],
  ['staff-orders-manage', [/^\/staff-orders\/manage(\/.*)?$/, /^\/api\/staff-orders(\/.*)?$/]],
  ['warehouse-management', [/^\/warehouse-management(\/.*)?$/]],
  [
    'order-reports',
    [
      /^\/order-reports(\/.*)?$/,
      /^\/erp-sync(\/.*)?$/,
      /^\/invoices-and-refund-invoices(\/.*)?$/,
      /^\/api\/invoices-and-refund-invoices(\/.*)?$/,
    ],
  ],
  ['settlements', [/^\/settlements(\/.*)?$/]],
  ['invoices', [/^\/invoices(\/.*)?$/]],
  [
    'invoice-refunds',
    [
      /^\/invoice-refunds(\/.*)?$/,
      /^\/erp-sync(\/.*)?$/,
      /^\/invoices-and-refund-invoices(\/.*)?$/,
      /^\/api\/invoice-refunds(\/.*)?$/,
      /^\/api\/invoices-and-refund-invoices(\/.*)?$/,
    ],
  ],
  [
    'invoices-and-refund-invoices',
    [
      /^\/erp-sync(\/.*)?$/,
      /^\/invoices-and-refund-invoices(\/.*)?$/,
      /^\/api\/invoices-and-refund-invoices(\/.*)?$/,
    ],
  ],
  ['expenses', [/^\/expenses(\/.*)?$/]],
  ['complaints', [/^\/complaints(\/.*)?$/, /^\/api\/complaints(\/.*)?$/]],
  [
    'fabric-management',
    [
      /^\/fabric-management\/?$/,
      /^\/api\/fabric-management\/?$/,
      /^\/fabric-hub\/?$/,
    ],
  ],
  [
    'fabric-warehouse',
    [
      /^\/fabric-management\/?$/,
      /^\/api\/fabric-management\/?$/,
      /^\/fabric-hub\/?$/,
    ],
  ],
]);

const serviceHomeByKey = new Map<ServiceKey, string>(
  serviceDefinitions.map((service) => [service.key, service.href])
);

const FALLBACK_EXCLUDED_PATHS = new Set(['/warehouse', '/local-shipping', '/returns-management']);

function getFallbackPath(serviceKeys: ServiceKey[]): string {
  for (const key of serviceKeys) {
    const home = serviceHomeByKey.get(key);
    if (home && !FALLBACK_EXCLUDED_PATHS.has(home)) {
      return home;
    }
  }
  return '/';
}

export default withAuth(
  async function middleware(req) {
    const token = req.nextauth.token;
    const path = req.nextUrl.pathname;

    // Skip auth logic for explicitly public paths
    if (isPublicPath(path) || isExpenseApiKeyRequest(req) || isComplaintsApiKeyRequest(req)) {
      return NextResponse.next();
    }

    if (token) {
      const role = token.role as string | undefined;
      if (role === 'admin') {
        return NextResponse.next();
      }

      // The env-var pseudo-admin always has role 'admin' (handled above), so
      // anything reaching here is a real OrderUser row — verify it hasn't
      // been deactivated since this session's token was issued.
      const active = await isOrderUserActive(token.id as string);
      if (!active) {
        const isApi = path.startsWith('/api/');
        const res = isApi
          ? NextResponse.json({ error: 'account_deactivated' }, { status: 401 })
          : NextResponse.redirect(new URL('/login?reason=deactivated', req.url));
        clearAuthCookies(res);
        return res;
      }

      const serviceKeys = (token.serviceKeys as string[]) || [];
      const allowedServices = serviceKeys.filter((key): key is ServiceKey =>
        SERVICE_PATHS.has(key as ServiceKey)
      ) as ServiceKey[];

      // Every employee may order dresses for themselves; the API routes check
      // ownership and the manager permission per action.
      if (
        (STAFF_ORDER_SELF_PATH.test(path) || path.startsWith('/api/staff-orders')) &&
        token.userType !== 'manufacturer'
      ) {
        return NextResponse.next();
      }

      if (
        path === '/' ||
        path === '/api/nav-badges' ||
        path.startsWith('/affiliate-stats') ||
        path.startsWith('/api/affiliate-stats') ||
        path.startsWith('/salla/notify') ||
        path.startsWith('/api/salla/availability-requests') ||
        path.startsWith('/api/salla/products')
      ) {
        return NextResponse.next();
      }

      const hasAccess = allowedServices.some((service) =>
        SERVICE_PATHS.get(service)?.some((pattern) => pattern.test(path))
      );

      if (!hasAccess) {
        const fallback = getFallbackPath(allowedServices);
        return NextResponse.redirect(new URL(fallback, req.url));
      }
    }

    return NextResponse.next();
  },
  {
    callbacks: {
      authorized: ({ req, token }) => {
        if (isPublicPath(req.nextUrl.pathname) || isExpenseApiKeyRequest(req) || isComplaintsApiKeyRequest(req)) {
          return true;
        }
        return !!token;
      },
    },
    pages: {
      signIn: '/login',
    },
  }
);

// Protect all routes except:
// - /login (login page)
// - /api/returns/* (return API endpoints)
// - /api/orders/lookup (order lookup for returns)
// - /api/order-users/* (order users API - still used for management)
// - /api/order-assignments/* (order assignments API)
// - /salla/webhook (Salla webhook)
// - /api/auth/* (NextAuth endpoints)
// - /_next/* (Next.js internal)
// - /favicon.ico, etc.
export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - login (login page)
     * (/returns is public through PUBLIC_PATHS. It must not be listed here: a
     * bare prefix also skipped /returns-management and the other staff pages.)
     * - api/returns (returns API)
     * - api/orders/lookup (order lookup)
     * - api/order-users (order users API)
     * - api/order-assignments (order assignments API)
     * - api/auth (NextAuth)
     * - salla/webhook (Salla webhook)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - logo.png, manifest.webmanifest, cv.pdf, trademark.pdf (public branding assets)
     * - pwa/, service-worker.js, offline.html (PWA icons, worker, offline page)
     */
    '/((?!login|api/returns|api/orders/lookup|api/order-users|api/order-assignments|api/warehouses|api/webhooks|api/auth|api/salla/sync-invoices|salla/webhook|_next/static|_next/image|favicon.ico|logo.png|manifest.webmanifest|service-worker.js|offline.html|pwa/|cv.pdf|trademark.pdf).*)',
  ],
};
