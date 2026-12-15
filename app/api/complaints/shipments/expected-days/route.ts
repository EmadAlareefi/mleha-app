import { NextRequest, NextResponse } from 'next/server';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { saveExpectedDays } from '@/app/lib/complaints/shipping-service';

export const runtime = 'nodejs';

/** PUT { rows: [{ cities, days }], otherDays }: expected delivery days from Jeddah. */
export async function PUT(request: NextRequest) {
  try {
    await complaintsActor(request, { allowApiKey: false });
    const expectedDays = await saveExpectedDays(await request.json().catch(() => null));
    return NextResponse.json({ expectedDays });
  } catch (error) {
    return complaintsErrorResponse(error, 'expected days');
  }
}
