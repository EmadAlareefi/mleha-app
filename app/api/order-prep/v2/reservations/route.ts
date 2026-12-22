import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { hasServiceAccess } from '@/app/lib/service-access';
import { prisma } from '@/lib/prisma';
import { log } from '@/app/lib/logger';
import { requireBoardUser, requirePrepUser } from '@/app/lib/order-prep/route-auth';
import { buildOrderForClaim, handOffShelfOrder, loadQueueContext } from '@/app/lib/order-prep/queue';
import { merchant, syncShelf } from '@/app/lib/order-prep/shelf';
import { shelfComplete, shelfConfirm, shelfLabelMatches, shelfLabelTyped, shelfScan } from '@/app/lib/order-prep/shelf-rules';
import type { PrepItem } from '@/app/lib/order-prep/types';
import type { Prisma } from '@prisma/client';

export async function GET(req: Request) {
  const requestId = new URL(req.url).searchParams.get('requestId');
  const session = await getServerSession(authOptions);
  if (!session?.user || !hasServiceAccess(session, requestId ? 'returns-management' : 'admin-order-prep'))
    return new Response(null, { status: 403 });
  return Response.json(
    await prisma.exchangeReservation.findMany({
      where: { merchantId: merchant, ...(requestId ? { requestId } : {}) },
      orderBy: { createdAt: 'desc' },
      select: {
        number: true,
        state: true,
        employee: true,
        reservedAt: true,
        orderId: true,
        updatedAt: true,
        items: true,
        checks: true,
      },
    }),
  );
}

export async function POST(req: Request) {
  try {
    return await handle(await req.json());
  } catch (error) {
    log.error('Exchange reservation action failed', { error: String(error) });
    return Response.json({ message: 'تعذر تنفيذ العملية، أعد المحاولة' }, { status: 503 });
  }
}

type Body = {
  action?: string;
  orderId?: string;
  code?: string;
  version?: string;
  claim?: boolean;
  index?: number;
  /** `code` was typed from the label, not scanned. */
  typed?: boolean;
};

async function handle({ action = '', orderId, code, version, claim, index, typed }: Body) {
  const admin = ['reset', 'resume'].includes(action);
  const auth = admin ? await requireBoardUser() : await requirePrepUser();
  if ('response' in auth) return auth.response;
  const user = 'actor' in auth ? auth.actor : auth.user;
  const owner = user.id;
  const context = action === 'store' ? await loadQueueContext() : null;
  return prisma.$transaction(
    async (tx) => {
      await syncShelf(tx);
      const db = tx.exchangeReservation;
      // Without a message the phone's copy is out of date, and it reloads the task.
      const fail = (message?: string) =>
        Response.json({ message: message ?? 'تغيرت حالة الحجز', stale: !message }, { status: 409 });
      const labelOk = (number: string) => (typed ? shelfLabelTyped(number, code) : shelfLabelMatches(number, code));
      const own = { merchantId: merchant, owner, state: { in: ['picking', 'printed', 'restock'] } };
      const active = await db.findFirst({ where: own });
      if (action === 'poll' && (active || !claim)) return Response.json(active ?? null);
      const row =
        action === 'poll'
          ? await db.findFirst({
              where: { merchantId: merchant, owner: null, state: { in: ['pending', 'restock'] } },
              orderBy: { createdAt: 'asc' },
            })
          : typeof orderId === 'string'
            ? await db.findUnique({ where: { merchantId_orderId: { merchantId: merchant, orderId } } })
            : null;
      if (!row) return action === 'poll' ? Response.json(null) : fail();
      const where = { merchantId_orderId: { merchantId: merchant, orderId: row.orderId } };
      const update = async (data: Prisma.ExchangeReservationUpdateInput, done = false) => {
        const event = { action, by: user.name, at: new Date().toISOString(), state: String(data.state ?? row.state) };
        const saved = await db.update({
          where,
          data: { ...data, history: [...(row.history as Prisma.JsonArray), event] as Prisma.InputJsonValue },
        });
        return Response.json(done ? null : saved);
      };
      if (action === 'poll') {
        if (row.state === 'restock') return update({ owner });
        const built = await buildOrderForClaim(tx, row.orderId, { promoIds: [] });
        if (!built?.prep.items.length) return update({ state: 'issue' }, true);
        return update({ state: 'picking', owner, employee: user.name, items: built.prep.items });
      }
      if (action === 'collect' || action === 'missing') {
        const assignment = await tx.orderPrepAssignment.findFirst({
          where: { merchantId: merchant, orderId, userId: owner!, status: { in: ['assigned', 'preparing'] } },
        });
        if (!assignment || !['ready', 'collected'].includes(row.state)) return fail();
        if (action === 'missing') {
          // The supervisor takes it from here; the packer moves on to the next order.
          await tx.orderPrepAssignment.delete({ where: { id: assignment.id } });
          return update({ state: 'issue', owner: null }, true);
        }
        // One tap is enough; a label that was scanned anyway must be this order's.
        if (code !== undefined && !labelOk(row.number)) return fail('رقم الملصق غير مطابق لهذا الطلب');
        return update({ state: 'collected', collectedAt: new Date(), owner }, true);
      }
      if (version !== row.updatedAt.toISOString()) return fail();
      if (admin) {
        if (!['issue', 'picking', 'printed', 'restock'].includes(row.state)) return fail();
        if (action === 'resume')
          return update(
            { owner: null, state: row.state === 'restock' ? 'restock' : row.reservedAt ? 'stored' : 'pending' },
            true,
          );
        // A missing shelf package can leave a cached picking location behind.
        await tx.orderPrepAssignment.deleteMany({
          where: { merchantId: merchant, orderId: row.orderId, status: { in: ['assigned', 'preparing'] } },
        });
        return update({ state: 'closed', owner: null }, true);
      }
      if (!owner || row.owner !== owner) return fail();
      if (row.state === 'restock' && action === 'returned') return update({ state: 'closed', owner: null }, true);
      if (!['picking', 'printed'].includes(row.state)) return fail();
      if (action === 'issue') return update({ state: 'issue', owner: null }, true);
      const items = row.items as unknown as PrepItem[];
      const checks = row.checks as Record<number, number>;
      if (action === 'scan' && typeof code === 'string') {
        const result = shelfScan(items, checks, code);
        if (!result) return fail('القطعة غير مطابقة أو تم مسحها مسبقاً');
        return update({ checks: result });
      }
      if (action === 'confirm') {
        const result = shelfConfirm(items, checks, index);
        if (!result) return fail('تم تأكيد هذه القطعة مسبقاً');
        return update({ checks: result });
      }
      if (!shelfComplete(items, checks)) return fail('أكّد جميع القطع أولاً');
      if (action === 'printed') return update({ state: 'printed' });
      if (action === 'store' && context && row.state === 'printed' && labelOk(row.number)) {
        const request = await tx.returnRequest.findUnique({
          where: { id: row.requestId },
          select: { exchangeOrderReleasedAt: true, exchangeOrderHoldActive: true },
        });
        const released = request?.exchangeOrderReleasedAt && !request.exchangeOrderHoldActive;
        const result = await update(
          { state: released ? 'ready' : 'stored', owner: null, reservedAt: new Date() },
          true,
        );
        if (released) await handOffShelfOrder(tx, context, { id: owner, name: user.name }, row.orderId);
        return result;
      }
      return fail('رقم الملصق غير مطابق لهذا الطلب');
    },
    // Same limits as the prep queue: this waits on the same lock.
    { maxWait: 15_000, timeout: 30_000 },
  );
}
