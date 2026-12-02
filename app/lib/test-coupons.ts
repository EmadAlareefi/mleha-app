import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';

/**
 * Test coupons: orders placed with one of these Salla coupon codes are test
 * orders (used to try returns, exchanges and the like on real orders). They
 * never enter the order prep queue and the shipping station won't ship them.
 *
 * The list lives in the Settings table as a JSON array of normalized codes.
 * The order's coupon is read from Salla's `amounts.discounts[].code`.
 */

export const TEST_COUPONS_SETTING_KEY = 'test_coupons.codes';
export const TEST_ORDER_MESSAGE = 'طلب اختبار (كوبون اختبار) — لا يُجهَّز ولا يُشحن';
const MAX_CODES = 100;
const MAX_CODE_LENGTH = 64;

/** Salla matches coupon codes without regard to case; so do we. */
export function normalizeCouponCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

/** Unique, valid codes in their saved order. */
export function sanitizeCouponCodes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const code = normalizeCouponCode(entry);
    if (code && code.length <= MAX_CODE_LENGTH && !/\s/.test(code)) seen.add(code);
    if (seen.size >= MAX_CODES) break;
  }
  return [...seen];
}

export function parseStoredCouponCodes(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    return sanitizeCouponCodes(JSON.parse(value));
  } catch {
    return [];
  }
}

/** Coupon codes used on a Salla order payload, normalized. */
export function orderCouponCodes(rawOrder: unknown): string[] {
  const amounts = (rawOrder as { amounts?: { discounts?: unknown } } | null)?.amounts;
  const discounts = Array.isArray(amounts?.discounts) ? amounts.discounts : [];
  return discounts.map((entry) => normalizeCouponCode((entry as { code?: unknown } | null)?.code)).filter(Boolean);
}

/** The first test coupon on the order, or null. */
export function matchTestCoupon(rawOrder: unknown, testCodes: readonly string[]): string | null {
  if (testCodes.length === 0) return null;
  return orderCouponCodes(rawOrder).find((code) => testCodes.includes(code)) ?? null;
}

/**
 * SQL that is true when the SallaOrder row `alias` used one of `codes`.
 * Callers leave it out when the list is empty.
 */
export function testCouponMatchSql(alias: string, codes: readonly string[]): Prisma.Sql {
  const col = Prisma.raw(`${alias}."rawOrder"`);
  return Prisma.sql`EXISTS (
      SELECT 1 FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(${col}->'amounts'->'discounts') = 'array' THEN ${col}->'amounts'->'discounts' ELSE '[]'::jsonb END
      ) tc
      WHERE lower(btrim(tc->>'code')) = ANY(${[...codes]}::text[])
    )`;
}

/** `AND NOT (...)` for queue/backlog WHERE clauses; empty when there are no test coupons. */
export function excludeTestCouponSql(alias: string, codes: readonly string[]): Prisma.Sql {
  return codes.length > 0 ? Prisma.sql`AND NOT ${testCouponMatchSql(alias, codes)}` : Prisma.empty;
}

const CACHE_TTL_MS = 10_000;
let cache: { at: number; value: string[] } | null = null;

export async function getTestCouponCodes(options: { fresh?: boolean } = {}): Promise<string[]> {
  if (!options.fresh && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  try {
    const row = await prisma.settings.findUnique({ where: { key: TEST_COUPONS_SETTING_KEY }, select: { value: true } });
    const value = parseStoredCouponCodes(row?.value);
    cache = { at: Date.now(), value };
    return value;
  } catch (error) {
    log.error('Failed to load test coupons; using last known list', {
      error: error instanceof Error ? error.message : error,
    });
    return cache?.value ?? [];
  }
}

export async function saveTestCouponCodes(codes: unknown): Promise<string[]> {
  const value = sanitizeCouponCodes(codes);
  await prisma.settings.upsert({
    where: { key: TEST_COUPONS_SETTING_KEY },
    create: {
      key: TEST_COUPONS_SETTING_KEY,
      value: JSON.stringify(value),
      description: 'كوبونات الاختبار: الطلبات التي تستخدمها لا تدخل التجهيز ولا الشحن',
    },
    update: { value: JSON.stringify(value) },
  });
  cache = null;
  return getTestCouponCodes({ fresh: true });
}

/** The test coupon on a stored order, or null (also null when the order isn't stored). */
export async function findOrderTestCoupon(merchantId: string, orderId: string): Promise<string | null> {
  const codes = await getTestCouponCodes();
  if (codes.length === 0) return null;
  const order = await prisma.sallaOrder.findUnique({
    where: { merchantId_orderId: { merchantId, orderId } },
    select: { rawOrder: true },
  });
  return order ? matchTestCoupon(order.rawOrder, codes) : null;
}

export type TestCouponUsage = { code: string; waitingPrep: number; last30Days: number };

/** How many orders use each code: still "طلب جديد", and placed in the last 30 days. */
export async function getTestCouponUsage(merchantId: string, codes: readonly string[], newOrderStatusId: string): Promise<TestCouponUsage[]> {
  if (codes.length === 0) return [];
  const rows = await prisma.$queryRaw<Array<{ code: string; waiting: number; recent: number }>>`
    SELECT lower(btrim(tc->>'code')) AS code,
      count(DISTINCT s."orderId") FILTER (WHERE s."statusCustomId" = ${newOrderStatusId})::int AS waiting,
      count(DISTINCT s."orderId")::int AS recent
    FROM "SallaOrder" s
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(s."rawOrder"->'amounts'->'discounts') = 'array' THEN s."rawOrder"->'amounts'->'discounts' ELSE '[]'::jsonb END
    ) tc
    WHERE s."merchantId" = ${merchantId}
      AND coalesce(s."placedAt", s."createdAt") > now() - interval '30 days'
      AND lower(btrim(tc->>'code')) = ANY(${[...codes]}::text[])
    GROUP BY 1
  `;
  const byCode = new Map(rows.map((row) => [row.code, row]));
  return codes.map((code) => ({
    code,
    waitingPrep: byCode.get(code)?.waiting ?? 0,
    last30Days: byCode.get(code)?.recent ?? 0,
  }));
}
