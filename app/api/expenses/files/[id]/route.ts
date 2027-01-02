import { NextRequest } from 'next/server';
import { errorResponse, expenseApiKeyAuth, expenseUser } from '@/app/lib/expenses/auth';
import { ExpenseError } from '@/app/lib/expenses/domain';
import { uploadedFileResponse } from '@/app/lib/uploaded-files';

export const runtime = 'nodejs';

/** GET: an invoice image/PDF attached to an expense. Session or Bearer key. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const key = expenseApiKeyAuth(request);
    if (key === 'invalid') throw new ExpenseError('مفتاح API غير صالح', 401);
    if (key === 'none') await expenseUser();
    return await uploadedFileResponse('expense', (await params).id);
  } catch (error) {
    return errorResponse(error);
  }
}
