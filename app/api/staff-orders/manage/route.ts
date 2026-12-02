import { NextRequest, NextResponse } from 'next/server';
import { Prisma, StaffOrderStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import {
  addLedgerEntry,
  getLiveStockForOrder,
  listStaffBalances,
  serializeOrder,
  serializeTransaction,
  staffOrderInclude,
} from '@/app/lib/staff-orders';
import { parseLedgerAmount } from '@/lib/staff-orders/rules';
import { errorResponse, forbidden, getStaffSession, unauthorized } from '../_shared';

export const runtime = 'nodejs';

// Managers: ?view=pending|history (orders), ?view=balances, ?ledger=<userId>, ?stockFor=<orderId>
export async function GET(request: NextRequest) {
  const auth = await getStaffSession();
  if (!auth) return unauthorized();
  if (!auth.canManage) return forbidden();

  const params = new URL(request.url).searchParams;
  try {
    const stockFor = params.get('stockFor');
    if (stockFor) {
      return NextResponse.json({ stock: await getLiveStockForOrder(stockFor) });
    }

    const ledgerUserId = params.get('ledger');
    if (ledgerUserId) {
      const transactions = await prisma.staffBalanceTransaction.findMany({
        where: { userId: ledgerUserId },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      return NextResponse.json({ transactions: transactions.map(serializeTransaction) });
    }

    const view = params.get('view') ?? 'pending';
    if (view === 'balances') {
      return NextResponse.json({ balances: await listStaffBalances() });
    }

    const where: Prisma.StaffOrderWhereInput =
      view === 'history'
        ? { status: { not: StaffOrderStatus.PENDING } }
        : { status: StaffOrderStatus.PENDING };
    const orders = await prisma.staffOrder.findMany({
      where,
      include: staffOrderInclude,
      orderBy: { createdAt: view === 'history' ? 'desc' : 'asc' },
      take: view === 'history' ? 200 : 100,
    });
    return NextResponse.json({ orders: orders.map(serializeOrder) });
  } catch (error) {
    return errorResponse(error, 'manage list');
  }
}

// Record a salary deduction (settles the debt, positive) or a manual adjustment (signed).
export async function POST(request: NextRequest) {
  const auth = await getStaffSession();
  if (!auth) return unauthorized();
  if (!auth.canManage) return forbidden();

  try {
    const body = await request.json().catch(() => ({}));
    const userId = typeof body?.userId === 'string' ? body.userId : '';
    const type = body?.type === 'ADJUSTMENT' ? 'ADJUSTMENT' : 'SALARY_DEDUCTION';
    const amount = parseLedgerAmount(body?.amount);
    if (!userId) return NextResponse.json({ error: 'اختر الموظف' }, { status: 400 });
    if (amount === null) return NextResponse.json({ error: 'أدخل مبلغاً صحيحاً' }, { status: 400 });

    // ADJUSTMENT direction: 'charge' adds to what the employee owes, 'credit' reduces it.
    const signed = type === 'ADJUSTMENT' && body?.direction === 'charge' ? -amount : amount;
    const notes = typeof body?.notes === 'string' ? body.notes.slice(0, 1000) : null;

    const transaction = await addLedgerEntry({ userId, type, amount: signed, notes, actor: auth.actor });
    return NextResponse.json({ transaction: serializeTransaction(transaction) }, { status: 201 });
  } catch (error) {
    return errorResponse(error, 'ledger entry');
  }
}
