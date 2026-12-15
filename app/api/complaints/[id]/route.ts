import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { complaintsActor, complaintsErrorResponse } from '@/app/lib/complaints/auth';
import { ComplaintError } from '@/app/lib/complaints/rules';

export const runtime = 'nodejs';

/** DELETE: remove a complaint recorded by mistake. Admins only. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await complaintsActor(request, { allowApiKey: false });
    if (!actor.isAdmin) throw new ComplaintError('الحذف للمدير فقط', 403);
    const { id } = await params;
    const result = await prisma.complaint.deleteMany({ where: { id } });
    if (!result.count) throw new ComplaintError('الشكوى غير موجودة', 404);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return complaintsErrorResponse(error, 'delete');
  }
}
