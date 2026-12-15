import { NextRequest, NextResponse } from 'next/server';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { ComplaintError } from '@/app/lib/complaints/rules';
import { reviewComplaints } from '@/app/lib/complaints/service';

export const runtime = 'nodejs';

/** POST { ids: string[], note?: string, undo?: boolean }: mark reviewed, or undo. Staff only. */
export async function POST(request: NextRequest) {
  try {
    const actor = await complaintsActor(request, { allowApiKey: false });
    const body = (await request.json().catch(() => null)) as { ids?: unknown; note?: unknown; undo?: unknown } | null;
    if (!body || !Array.isArray(body.ids) || !body.ids.every((id) => typeof id === 'string')) {
      throw new ComplaintError('ids مطلوبة');
    }
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 2000) : null;
    const updated = await reviewComplaints({ ids: body.ids as string[], note, reviewer: actor.name, undo: body.undo === true });
    return NextResponse.json({ updated });
  } catch (error) {
    return complaintsErrorResponse(error, 'review');
  }
}
