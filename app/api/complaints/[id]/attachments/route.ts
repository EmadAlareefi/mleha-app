import { NextRequest, NextResponse } from 'next/server';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { splitEditedBy } from '@/app/lib/complaints/rules';
import { attachToComplaint } from '@/app/lib/complaints/service';
import { readUploads } from '@/app/lib/uploaded-files';

export const runtime = 'nodejs';

/** POST multipart `file` (repeatable, 4 MB per request): add files to a complaint. Session or Bearer key. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await complaintsActor(request, { allowApiKey: true });
    const { form, uploads } = await readUploads(request, /^(image|audio|video)\/|^application\/pdf$/, 'صور، PDF، صوت، فيديو');
    const { editedBy } = splitEditedBy({ editedBy: form.get('editedBy') ?? undefined }, actor.viaApiKey);
    const complaint = await attachToComplaint((await params).id, uploads, { name: editedBy ?? actor.name, viaApi: actor.viaApiKey });
    return NextResponse.json({ complaint }, { status: 201 });
  } catch (error) {
    return complaintsErrorResponse(error, 'attachments');
  }
}
