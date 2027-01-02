import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { hasServiceAccess } from '@/app/lib/service-access';
import { EXPENSES_API_CREATOR, errorResponse, expenseApiKeyAuth } from '@/app/lib/expenses/auth';
import { parseExpenseDate, parseExternalPatch, parseSenderName } from '@/app/lib/expenses/external-api';
import { ExpenseError } from '@/app/lib/expenses/domain';

// GET /api/expenses/[id] - Get a single expense
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const session = await getServerSession(authOptions);
    if (!session) {
      return NextResponse.json(
        { error: 'يجب تسجيل الدخول للوصول إلى المصروفات' },
        { status: 401 }
      );
    }

    if (!hasServiceAccess(session, 'expenses')) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية لعرض المصروفات' },
        { status: 403 }
      );
    }

    const expense = await prisma.expense.findUnique({
      where: { id },
    });

    if (!expense) {
      return NextResponse.json(
        { error: 'المصروف غير موجود' },
        { status: 404 }
      );
    }

    return NextResponse.json(expense);
  } catch (error) {
    console.error('Error fetching expense:', error);
    return NextResponse.json(
      { error: 'فشل في جلب المصروف' },
      { status: 500 }
    );
  }
}

// PATCH /api/expenses/[id] - Update an expense
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const keyAuth = expenseApiKeyAuth(request);
  if (keyAuth === 'invalid') return NextResponse.json({ error: 'مفتاح API غير صالح' }, { status: 401 });
  if (keyAuth === 'valid') return updateFromApiKey(request, (await context.params).id);
  try {
    const { id } = await context.params;
    const session = await getServerSession(authOptions);
    if (!session) {
      return NextResponse.json(
        { error: 'يجب تسجيل الدخول لتحديث المصروف' },
        { status: 401 }
      );
    }

    if (!hasServiceAccess(session, 'expenses')) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية لتحديث المصروفات' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const {
      title,
      description,
      amount,
      currency,
      category,
      expenseDate,
      attachments,
      notes,
      status,
    } = body;
    let senderName: string | null | undefined;
    let date: Date | undefined;
    try {
      senderName = parseSenderName(body.senderName);
      if (expenseDate !== undefined) date = parseExpenseDate(expenseDate);
    } catch (error) {
      if (error instanceof ExpenseError) return errorResponse(error);
      throw error;
    }

    // Check if expense exists
    const existingExpense = await prisma.expense.findUnique({
      where: { id },
    });

    if (!existingExpense) {
      return NextResponse.json(
        { error: 'المصروف غير موجود' },
        { status: 404 }
      );
    }

    // Validate amount if provided
    if (amount !== undefined && amount <= 0) {
      return NextResponse.json(
        { error: 'المبلغ يجب أن يكون أكبر من صفر' },
        { status: 400 }
      );
    }

    // Update expense
    const updatedData: any = {};
    if (title !== undefined) updatedData.title = title;
    if (description !== undefined) updatedData.description = description;
    if (amount !== undefined) updatedData.amount = amount;
    if (currency !== undefined) updatedData.currency = currency;
    if (category !== undefined) updatedData.category = category;
    if (date) updatedData.expenseDate = date;
    if (attachments !== undefined) updatedData.attachments = attachments;
    if (notes !== undefined) updatedData.notes = notes;
    if (senderName !== undefined) updatedData.senderName = senderName;
    if (status !== undefined) {
      updatedData.status = status;
      if (status === 'approved' || status === 'rejected') {
        updatedData.approvedBy =
          (session.user as any)?.username ||
          (session.user as any)?.name ||
          (session.user as any)?.id;
        updatedData.approvedAt = new Date();
      }
    }

    const expense = await prisma.expense.update({
      where: { id },
      data: updatedData,
    });

    return NextResponse.json(expense);
  } catch (error) {
    console.error('Error updating expense:', error);
    return NextResponse.json(
      { error: 'فشل في تحديث المصروف' },
      { status: 500 }
    );
  }
}

// API-key integration: status (approved / rejected, recorded as approvedBy "maleha"), or edits that leave the status alone.
async function updateFromApiKey(request: NextRequest, id: string) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'الطلب يجب أن يكون JSON صالحاً' }, { status: 400 });
    }
    const { status, ...fields } = parseExternalPatch(body);
    const existing = await prisma.expense.findUnique({ where: { id }, select: { id: true } });
    if (!existing) return NextResponse.json({ error: 'المصروف غير موجود' }, { status: 404 });
    const expense = await prisma.expense.update({
      where: { id },
      data: {
        ...(status ? { status, approvedBy: EXPENSES_API_CREATOR, approvedAt: new Date() } : {}),
        ...fields,
      },
    });
    return NextResponse.json(expense);
  } catch (error) {
    return errorResponse(error);
  }
}

// DELETE /api/expenses/[id] - Delete an expense
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const session = await getServerSession(authOptions);
    if (!session) {
      return NextResponse.json(
        { error: 'يجب تسجيل الدخول لحذف المصروف' },
        { status: 401 }
      );
    }

    const role = (session.user as any)?.role;
    const roles = ((session.user as any)?.roles || [role]) as string[];
    const hasPermission = roles.includes('admin');

    if (!hasPermission) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية لحذف المصروفات' },
        { status: 403 }
      );
    }

    // Check if expense exists
    const expense = await prisma.expense.findUnique({
      where: { id },
    });

    if (!expense) {
      return NextResponse.json(
        { error: 'المصروف غير موجود' },
        { status: 404 }
      );
    }

    // Delete expense
    await prisma.$transaction([
      prisma.uploadedFile.deleteMany({ where: { ownerType: 'expense', ownerId: id } }),
      prisma.expense.delete({ where: { id } }),
    ]);

    return NextResponse.json({ message: 'تم حذف المصروف بنجاح' });
  } catch (error) {
    console.error('Error deleting expense:', error);
    return NextResponse.json(
      { error: 'فشل في حذف المصروف' },
      { status: 500 }
    );
  }
}
