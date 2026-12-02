import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { getNavBadges } from '@/app/lib/nav-badges';
import { log } from '@/app/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET: notification badges for the navbar, limited to the user's services. */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: 'غير مصرح' }, { status: 401 });
  try {
    const result = await getNavBadges(session);
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    log.error('nav-badges: failed', { error: error instanceof Error ? error.message : error });
    return NextResponse.json({ error: 'تعذر تحميل التنبيهات' }, { status: 500 });
  }
}
