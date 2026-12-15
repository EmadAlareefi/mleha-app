import { NextRequest, NextResponse } from 'next/server';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { setProductFix } from '@/app/lib/complaints/service';

export const runtime = 'nodejs';

/** POST { productKey, fixed: boolean }: record today as the product's fix date, or clear it. */
export async function POST(request: NextRequest) {
  try {
    const actor = await complaintsActor(request, { allowApiKey: false });
    const body = (await request.json().catch(() => null)) as { productKey?: unknown; fixed?: unknown } | null;
    const fixedAt = await setProductFix(body?.productKey, actor.name, body?.fixed !== false);
    return NextResponse.json({ fixedAt });
  } catch (error) {
    return complaintsErrorResponse(error, 'product fix');
  }
}
