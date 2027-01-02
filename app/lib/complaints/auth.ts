import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { timingSafeEqual } from 'node:crypto';
import { authOptions } from '@/app/lib/auth';
import { getAuditUser } from '@/app/lib/audit';
import { hasServiceAccess } from '@/app/lib/service-access';
import { log } from '@/app/lib/logger';
import { UploadError } from '@/app/lib/uploaded-files';
import { ComplaintError } from './rules';

/** createdBy for complaints the Maleha integration posts. */
export const COMPLAINTS_API_CREATOR = 'maleha';

/**
 * Bearer key for the Maleha integration on /api/complaints.
 * 'none' = no bearer header (fall back to the staff session); 'invalid' = wrong
 * key or key not configured; 'valid' = matches COMPLAINTS_API_KEY, or the
 * EXPENSES_API_KEY the same integration already uses.
 */
export function complaintsApiKeyAuth(request: Request): 'none' | 'valid' | 'invalid' {
  const header = request.headers.get('authorization') || '';
  if (!/^bearer(\s|$)/i.test(header)) return 'none';
  const received = Buffer.from(header.replace(/^bearer\s+/i, '').trim());
  const matches = [process.env.COMPLAINTS_API_KEY, process.env.EXPENSES_API_KEY].some((secret) => {
    const expected = Buffer.from(secret || '');
    return !!secret && received.length === expected.length && timingSafeEqual(received, expected);
  });
  return matches ? 'valid' : 'invalid';
}

export type ComplaintActor = { name: string; isAdmin: boolean; viaApiKey: boolean };

/**
 * Staff session with the complaints service, or (when allowed) the API key.
 * The middleware lets every bearer request through to these routes, so one is
 * never allowed to fall back to the session.
 */
export async function complaintsActor(request: Request, opts: { allowApiKey: boolean }): Promise<ComplaintActor> {
  const key = complaintsApiKeyAuth(request);
  if (key === 'invalid') throw new ComplaintError('مفتاح API غير صالح', 401);
  if (key === 'valid') {
    if (!opts.allowApiKey) throw new ComplaintError('هذا الإجراء غير متاح لمفتاح API', 403);
    return { name: COMPLAINTS_API_CREATOR, isAdmin: false, viaApiKey: true };
  }

  const session = await getServerSession(authOptions);
  if (!session?.user) throw new ComplaintError('يجب تسجيل الدخول', 401);
  if (!hasServiceAccess(session, 'complaints')) throw new ComplaintError('لا تملك صلاحية الشكاوى', 403);
  const user = session.user as { role?: string; roles?: string[]; name?: string; username?: string; id?: string };
  const audit = getAuditUser(user);
  return {
    name: audit.name || audit.username || user.id || 'staff',
    isAdmin: user.role === 'admin' || !!user.roles?.includes('admin'),
    viaApiKey: false,
  };
}

export function complaintsErrorResponse(error: unknown, context: string) {
  if (error instanceof ComplaintError || error instanceof UploadError) {
    const field = error instanceof ComplaintError ? error.field : undefined;
    return NextResponse.json({ error: error.message, ...(field ? { field } : {}) }, { status: error.status });
  }
  log.error(`complaints: ${context} failed`, { error: error instanceof Error ? error.message : String(error) });
  return NextResponse.json({ error: 'تعذر إتمام العملية. حاول مرة أخرى.' }, { status: 500 });
}
