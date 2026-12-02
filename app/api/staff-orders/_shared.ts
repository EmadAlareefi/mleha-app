import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { getAuditUser } from '@/app/lib/audit';
import { hasServiceAccess } from '@/app/lib/service-access';
import { StaffOrderError, type Actor } from '@/app/lib/staff-orders';
import { log } from '@/app/lib/logger';

export async function getStaffSession() {
  const session = await getServerSession(authOptions);
  if (!session?.user) return null;
  const user = session.user as any;
  const audit = getAuditUser(user);
  const actor: Actor = { id: audit.id, name: audit.name };
  return {
    session,
    userId: typeof user.id === 'string' ? (user.id as string) : null,
    actor,
    canManage: hasServiceAccess(session, 'staff-orders-manage'),
  };
}

export const unauthorized = () => NextResponse.json({ error: 'يجب تسجيل الدخول' }, { status: 401 });
export const forbidden = () => NextResponse.json({ error: 'ليس لديك صلاحية' }, { status: 403 });

export function errorResponse(error: unknown, context: string) {
  if (error instanceof StaffOrderError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  log.error(`staff-orders: ${context} failed`, { error });
  return NextResponse.json({ error: 'حدث خطأ غير متوقع' }, { status: 500 });
}
