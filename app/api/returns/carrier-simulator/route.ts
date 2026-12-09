import { NextRequest, NextResponse } from 'next/server';
import { requireReturnsStaff, staffActorName } from '@/app/lib/returns/staff-auth';
import {
  carrierSimulatorEnabled,
  SIMULATOR_EVENTS,
  simulateCarrierEvent,
  type SimulatorCarrier,
} from '@/app/lib/returns/carrier-simulator';

export const runtime = 'nodejs';
export const maxDuration = 60;

const DISABLED = 'محاكاة شركة الشحن غير متاحة في هذه البيئة';

/** GET: whether the simulator is on here, and the events it can play. */
export async function GET() {
  const auth = await requireReturnsStaff();
  if (auth.response) return auth.response;
  const enabled = carrierSimulatorEnabled();
  return NextResponse.json({ enabled, events: enabled ? SIMULATOR_EVENTS : null });
}

/** POST { returnRequestId, carrier: 'smsa' | 'ajex', code } */
export async function POST(request: NextRequest) {
  const auth = await requireReturnsStaff();
  if (auth.response) return auth.response;
  if (!carrierSimulatorEnabled()) return NextResponse.json({ error: DISABLED }, { status: 403 });

  const body = await request.json().catch(() => null);
  const returnRequestId = typeof body?.returnRequestId === 'string' ? body.returnRequestId : '';
  const carrier = body?.carrier as SimulatorCarrier;
  const code = typeof body?.code === 'string' ? body.code : '';
  if (!returnRequestId || !(carrier === 'smsa' || carrier === 'ajex') || !code) {
    return NextResponse.json({ error: 'بيانات المحاكاة ناقصة' }, { status: 400 });
  }

  const result = await simulateCarrierEvent({ returnRequestId, carrier, code, actor: staffActorName(auth.session) });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json(result);
}
