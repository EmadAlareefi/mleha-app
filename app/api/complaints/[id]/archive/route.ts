import { NextRequest, NextResponse } from 'next/server';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { ComplaintError } from '@/app/lib/complaints/rules';
import { setArchived } from '@/app/lib/complaints/service';

export const runtime = 'nodejs';

/** POST { archived: boolean }: hide a complaint recorded by mistake, or bring it back. Admins only. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await complaintsActor(request, { allowApiKey: false });
    if (!actor.isAdmin) throw new ComplaintError('الأرشفة للمدير فقط', 403);
    const body = (await request.json().catch(() => null)) as { archived?: unknown } | null;
    if (typeof body?.archived !== 'boolean') throw new ComplaintError('archived يجب أن يكون true أو false', 400, 'archived');
    const complaint = await setArchived((await params).id, body.archived, { name: actor.name, viaApi: false });
    return NextResponse.json({ complaint });
  } catch (error) {
    return complaintsErrorResponse(error, 'archive');
  }
}
