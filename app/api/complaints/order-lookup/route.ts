import { NextRequest, NextResponse } from 'next/server';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { cleanOrderNumber, ComplaintError } from '@/app/lib/complaints/rules';
import { lookupOrder } from '@/app/lib/complaints/service';

export const runtime = 'nodejs';

/** GET ?ref=: customer and products of a synced Salla order, for the add form and the Bearer key. */
export async function GET(request: NextRequest) {
  try {
    await complaintsActor(request, { allowApiKey: true });
    const ref = cleanOrderNumber(new URL(request.url).searchParams.get('ref'));
    if (!ref) throw new ComplaintError('أدخل رقم الطلب');
    const order = await lookupOrder(ref);
    if (!order) return NextResponse.json({ error: 'لم يُعثر على الطلب' }, { status: 404 });
    return NextResponse.json({ order });
  } catch (error) {
    return complaintsErrorResponse(error, 'order lookup');
  }
}
