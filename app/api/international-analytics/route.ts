import { NextResponse, type NextRequest } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { hasServiceAccess } from '@/app/lib/service-access';
import { log } from '@/app/lib/logger';
import { loadInternational } from '@/app/lib/international-analytics/load';
import { periodDays, resolveInternationalPeriod } from '@/app/lib/international-analytics/period';
import { buildReport, factsInScope, factsToCsv } from '@/app/lib/international-analytics/report';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** GET ?preset=7d|30d|month|90d|12m|custom&from&to&country&courier[&fresh=1][&format=csv] */
export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
  if (!hasServiceAccess(session, 'international-analytics')) {
    return NextResponse.json({ success: false, error: 'غير مصرح للوصول' }, { status: 403 });
  }
  try {
    const params = request.nextUrl.searchParams;
    const { current, previous } = resolveInternationalPeriod({ preset: params.get('preset'), from: params.get('from'), to: params.get('to') });
    const key = `${current.key}:${current.from.getTime()}`;
    const loaded = await loadInternational(key, current, previous, params.get('fresh') === '1');
    const period = { ...current, days: periodDays(current) };
    const scope = { facts: loaded.facts, period, country: params.get('country'), courier: params.get('courier') };
    if (params.get('format') === 'csv') {
      return new NextResponse(factsToCsv(factsInScope(scope)), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="international-orders.csv"',
          'Cache-Control': 'no-store',
        },
      });
    }
    const report = buildReport({ ...scope, previous, store: loaded.store, previousStore: loaded.previousStore, generatedAt: loaded.at });
    return NextResponse.json({ success: true, report }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    log.error('International analytics failed', { error: error instanceof Error ? error.message : error });
    return NextResponse.json({ success: false, error: 'تعذر تحميل التحليلات' }, { status: 500 });
  }
}
