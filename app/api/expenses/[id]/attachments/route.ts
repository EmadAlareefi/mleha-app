import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { EXPENSES_API_CREATOR, errorResponse, expenseApiKeyAuth, expenseUser } from '@/app/lib/expenses/auth';
import { ExpenseError } from '@/app/lib/expenses/domain';
import { readUploads, storeUploads } from '@/app/lib/uploaded-files';

export const runtime = 'nodejs';

const MAX_ATTACHMENTS = 10;

/** POST multipart `file` (repeatable, 4 MB per request): add invoice images/PDFs. Session or Bearer key. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const key = expenseApiKeyAuth(request);
    if (key === 'invalid') throw new ExpenseError('مفتاح API غير صالح', 401);
    const createdBy = key === 'valid' ? EXPENSES_API_CREATOR : await expenseUser();
    const { id } = await params;
    const { uploads } = await readUploads(request, /^image\/|^application\/pdf$/, 'صور أو PDF');
    const expense = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Expense" WHERE id = ${id} FOR UPDATE`;
        const current = await tx.expense.findUnique({ where: { id }, select: { attachments: true } });
        if (!current) throw new ExpenseError('المصروف غير موجود', 404);
        const old = (Array.isArray(current.attachments) ? current.attachments : []) as Prisma.InputJsonArray;
        const files = await storeUploads(tx, { type: 'expense', id, createdBy }, uploads);
        const known = new Set(old.map((a) => (a as { id?: string } | null)?.id));
        const attachments = [
          ...old,
          ...files.filter((f) => !known.has(f.id)).map((f) => ({ id: f.id, name: f.name, type: f.contentType, size: f.size, url: `/api/expenses/files/${f.id}` })),
        ];
        if (attachments.length > MAX_ATTACHMENTS) throw new ExpenseError(`الحد الأقصى ${MAX_ATTACHMENTS} مرفقات للمصروف`, 400);
        return tx.expense.update({ where: { id }, data: { attachments } });
      },
      { timeout: 20_000 }
    );
    return NextResponse.json(expense, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
