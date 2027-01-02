import { NextRequest, NextResponse } from 'next/server';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { splitEditedBy } from '@/app/lib/complaints/rules';
import { editShipmentReport, getShipmentIssue, updateShipmentIssue } from '@/app/lib/complaints/shipping-service';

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

/**
 * PATCH. Staff: claim fields (claimStatus, claimTicket, claimAmount, …) or { dismissed }.
 * Bearer key: { description?, type?, reportId?, editedBy? } of an employee's report.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const actor = await complaintsActor(request, { allowApiKey: true });
    const { id } = await params;
    const body = await request.json().catch(() => null);
    if (actor.viaApiKey) {
      const { data, editedBy } = splitEditedBy(body, true);
      return NextResponse.json({ issue: await editShipmentReport(id, data, { name: editedBy ?? actor.name, viaApi: true }) });
    }
    const issue = await updateShipmentIssue(id, body, actor.name);
    return NextResponse.json({ issue });
  } catch (error) {
    return complaintsErrorResponse(error, 'shipment update');
  }
}
