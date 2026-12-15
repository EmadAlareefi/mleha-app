import { NextRequest, NextResponse } from 'next/server';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { ComplaintError } from '@/app/lib/complaints/rules';
import { parseShipmentReport } from '@/app/lib/complaints/shipping-rules';
import { carrierTotals, getExpectedDays, listShipmentIssues, reportShipmentProblem } from '@/app/lib/complaints/shipping-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET ?days=120: shipment problems, carrier totals and expected days. Session or Bearer key. */
export async function GET(request: NextRequest) {
  try {
    await complaintsActor(request, { allowApiKey: true });
    const raw = new URL(request.url).searchParams.get('days');
    const days = raw ? Number(raw) : 120;
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new ComplaintError('days بين 1 و365');
    const [issues, totals, expectedDays] = await Promise.all([listShipmentIssues(days), carrierTotals(), getExpectedDays()]);
    return NextResponse.json({ issues, totals, expectedDays, now: new Date().toISOString() });
  } catch (error) {
    return complaintsErrorResponse(error, 'shipments list');
  }
}

/** POST: a staff/Maleha report about a shipment problem (by trackingNumber or orderNumber). */
export async function POST(request: NextRequest) {
  try {
    const actor = await complaintsActor(request, { allowApiKey: true });
    const body = await request.json().catch(() => {
      throw new ComplaintError('جسم الطلب يجب أن يكون JSON');
    });
    const issue = await reportShipmentProblem(parseShipmentReport(body), actor.name);
    return NextResponse.json({ issue }, { status: 201 });
  } catch (error) {
    return complaintsErrorResponse(error, 'shipment report');
  }
}
