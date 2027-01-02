import { NextRequest, NextResponse } from 'next/server';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { cleanOrderNumber, ComplaintError, parseComplaintInput } from '@/app/lib/complaints/rules';
import { createComplaint, getAlertThreshold, listArchivedComplaints, listComplaints, listOrderComplaints, listProductFixes } from '@/app/lib/complaints/service';
import { MERCHANT_ID } from '@/app/lib/order-prep/queue';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/complaints?days=90&status=new|reviewed
 * Every unreviewed complaint plus all complaints from the last `days` days
 * (default 90, max 365). Staff session or Bearer key.
 * ?order=306870705: every complaint on that order, whatever its date.
 * ?archived=1: the archive, admins only.
 */
export async function GET(request: NextRequest) {
  try {
    const actor = await complaintsActor(request, { allowApiKey: true });
    const params = new URL(request.url).searchParams;
    if (params.has('order')) {
      const order = cleanOrderNumber(params.get('order'));
      if (!order) throw new ComplaintError('أدخل رقم الطلب', 400, 'order');
      return NextResponse.json({ complaints: await listOrderComplaints(order), now: new Date().toISOString() });
    }
    if (params.get('archived') === '1') {
      if (!actor.isAdmin) throw new ComplaintError('الأرشيف للمدير فقط', 403);
      return NextResponse.json({ complaints: await listArchivedComplaints(), now: new Date().toISOString() });
    }
    const days = params.get('days') ? Number(params.get('days')) : 90;
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new ComplaintError('days بين 1 و365');
    const status = params.get('status');
    if (status && status !== 'new' && status !== 'reviewed') throw new ComplaintError('status يجب أن يكون new أو reviewed');
    const [complaints, threshold, fixes] = await Promise.all([
      listComplaints({ days, status: status as 'new' | 'reviewed' | null }),
      getAlertThreshold(),
      listProductFixes(),
    ]);
    return NextResponse.json({ complaints, threshold, fixes, now: new Date().toISOString() });
  } catch (error) {
    return complaintsErrorResponse(error, 'list');
  }
}

/** POST /api/complaints: record a complaint (Maleha with the key, or staff by hand). */
export async function POST(request: NextRequest) {
  try {
    const actor = await complaintsActor(request, { allowApiKey: true });
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ComplaintError('جسم الطلب يجب أن يكون JSON');
    }
    const input = parseComplaintInput(body);
    const result = await createComplaint(input, {
      createdBy: actor.name,
      source: actor.viaApiKey ? 'api' : 'manual',
      merchantId: MERCHANT_ID,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return complaintsErrorResponse(error, 'create');
  }
}
