import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import {
  createStaffOrder,
  getUserBalance,
  serializeOrder,
  serializeTransaction,
  staffOrderInclude,
} from '@/app/lib/staff-orders';
import { parseStaffOrderItems } from '@/lib/staff-orders/rules';
import { errorResponse, getStaffSession, unauthorized } from './_shared';

export const runtime = 'nodejs';

// The caller's own dress orders and balance.
export async function GET() {
  const auth = await getStaffSession();
  if (!auth) return unauthorized();
  if (!auth.userId || auth.userId.startsWith('admin-')) {
    return NextResponse.json({ orders: [], balance: 0, transactions: [], canManage: auth.canManage, canOrder: false });
  }

  try {
    const [orders, balance] = await Promise.all([
      prisma.staffOrder.findMany({
        where: { userId: auth.userId },
        include: staffOrderInclude,
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      getUserBalance(auth.userId),
    ]);
    return NextResponse.json({
      orders: orders.map(serializeOrder),
      balance: balance.balance,
      transactions: balance.transactions.map(serializeTransaction),
      canManage: auth.canManage,
      canOrder: true,
    });
  } catch (error) {
    return errorResponse(error, 'list own orders');
  }
}

// Submit a new order for the caller.
export async function POST(request: NextRequest) {
  const auth = await getStaffSession();
  if (!auth) return unauthorized();
  if (!auth.userId || auth.userId.startsWith('admin-')) {
    return NextResponse.json({ error: 'هذه الخدمة متاحة لحسابات الموظفين فقط' }, { status: 403 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const parsed = parseStaffOrderItems(body?.items);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const note = typeof body?.note === 'string' ? body.note.slice(0, 1000) : null;

    const pending = await prisma.staffOrder.count({ where: { userId: auth.userId, status: 'PENDING' } });
    if (pending >= 3) {
      return NextResponse.json({ error: 'لديك 3 طلبات قيد المراجعة، انتظر معالجتها أولاً' }, { status: 409 });
    }

    const order = await createStaffOrder(auth.userId, parsed.items, note);
    return NextResponse.json({ order: serializeOrder(order) }, { status: 201 });
  } catch (error) {
    return errorResponse(error, 'create order');
  }
}
