import { NextResponse, after } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { getAuditUser } from '@/app/lib/audit';
import { hasServiceAccess } from '@/app/lib/service-access';
import type { ServiceKey } from '@/app/lib/service-definitions';
import { processSyncJobsNow } from '@/app/lib/order-prep/salla-sync';
import { log } from '@/app/lib/logger';
import type { Actor } from './cases';
import { executeDecision } from './execute';
import type { ActionResult } from './service';

/** Shared by the shortage API routes: permission, input reading and the reply. */

const refuse = (status: number, error: string) => NextResponse.json({ success: false, error }, { status });

export async function requireShortageUser(service: ServiceKey): Promise<{ actor: Actor } | { response: NextResponse }> {
  const session = await getServerSession(authOptions);
  if (!session?.user) return { response: refuse(401, 'يجب تسجيل الدخول') };
  if (!hasServiceAccess(session, [service])) return { response: refuse(403, 'ليست لديك صلاحية للوصول') };
  const user = getAuditUser(session.user as any);
  return { actor: { id: user.id, name: user.name || 'المشرف' } };
}

export const text = (value: unknown, max = 400): string | null =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
export const whole = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) ? value : -1);

/** Runs an action, then its Salla work: the decision itself before replying, status changes after. */
export async function runAction(work: () => Promise<ActionResult> | null, actor: Actor): Promise<NextResponse> {
  try {
    const result = await work();
    if (!result) return refuse(400, 'طلب غير صالح');
    if (!result.ok) return NextResponse.json({ success: false, error: result.message, stale: Boolean(result.stale) }, { status: 409 });
    const { jobIds } = result;
    if (jobIds.length > 0) after(() => processSyncJobsNow(jobIds));
    if (result.execute) {
      const done = await executeDecision(result.execute, actor);
      return done.ok
        ? NextResponse.json({ success: true, message: done.message })
        : NextResponse.json({ success: false, error: done.message, stale: true }, { status: 409 });
    }
    return NextResponse.json({ success: true, message: result.message ?? null });
  } catch (error) {
    log.error('Shortage action failed', { error: error instanceof Error ? error.message : error });
    return refuse(500, 'تعذر إتمام العملية، حاول مرة أخرى');
  }
}
