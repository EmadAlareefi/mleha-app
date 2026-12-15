import { NextRequest, NextResponse } from 'next/server';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { getShipmentIssue, updateShipmentIssue } from '@/app/lib/complaints/shipping-service';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

/** GET: the issue with its carrier movement log. */
export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    await complaintsActor(request, { allowApiKey: false });
    return NextResponse.json(await getShipmentIssue((await params).id));
  } catch (error) {
    return complaintsErrorResponse(error, 'shipment detail');
  }
}

/** PATCH: claim fields (claimStatus, claimTicket, claimAmount, …) or { dismissed }. */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const actor = await complaintsActor(request, { allowApiKey: false });
    const issue = await updateShipmentIssue((await params).id, await request.json().catch(() => null), actor.name);
    return NextResponse.json({ issue });
  } catch (error) {
    return complaintsErrorResponse(error, 'shipment update');
  }
}
