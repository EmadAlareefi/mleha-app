import { NextRequest } from 'next/server';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { uploadedFileResponse } from '@/app/lib/uploaded-files';

export const runtime = 'nodejs';

/** GET: a file uploaded to a complaint. Session or Bearer key. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await complaintsActor(request, { allowApiKey: true });
    return await uploadedFileResponse('complaint', (await params).id);
  } catch (error) {
    return complaintsErrorResponse(error, 'file');
  }
}
