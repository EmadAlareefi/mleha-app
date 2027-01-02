import { NextRequest, NextResponse } from 'next/server';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { ComplaintError, parseComplaintPatch, splitEditedBy } from '@/app/lib/complaints/rules';
import { editComplaint, getComplaint, setResolution } from '@/app/lib/complaints/service';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

/** GET: the complaint with its edit log. Session or Bearer key. */
export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    await complaintsActor(request, { allowApiKey: true });
    return NextResponse.json(await getComplaint((await params).id));
  } catch (error) {
    return complaintsErrorResponse(error, 'detail');
  }
}

/**
 * PATCH, one of:
 * - complaint fields (EDITABLE_FIELDS): admins, or the Bearer key with `editedBy`.
 * - { resolution: 'proc'|'waiting'|'solved', given? }: progress after review, staff session only.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const actor = await complaintsActor(request, { allowApiKey: true });
    const { id } = await params;
    const body = await request.json().catch(() => null);
    if (!actor.viaApiKey && body && typeof body === 'object' && 'resolution' in body) {
      return NextResponse.json({ complaint: await setResolution(id, body) });
    }
    if (!actor.viaApiKey && !actor.isAdmin) throw new ComplaintError('تعديل الشكوى للمدير فقط', 403);
    const { data, editedBy } = splitEditedBy(body, actor.viaApiKey);
    const complaint = await editComplaint(id, parseComplaintPatch(data), { name: editedBy ?? actor.name, viaApi: actor.viaApiKey });
    return NextResponse.json({ complaint });
  } catch (error) {
    return complaintsErrorResponse(error, 'update');
  }
}
