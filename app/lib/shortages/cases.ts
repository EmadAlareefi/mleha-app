import type { Prisma, ShortageCase, ShortageLine } from '@prisma/client';
import { STATUS_IDS } from '@/SALLA_ORDER_STATUSES';
import type { PrepItem, PrepOrder, ProblemItem } from '@/app/lib/order-prep/types';
import {
  ALLOCATABLE_CASE_STATES,
  DECIDABLE_STATES,
  OPEN_LINE_STATES,
  allocate,
  heldState,
  isComplete,
  shippableQuantity,
  unfilled,
  variantKey,
} from './rules';

/**
 * Database side of the shortage cycle. Every function here runs inside a
 * transaction that already holds the prep queue lock (claim-lock.ts), so a
 * case can never change while a packer is being handed its order.
 */

export const MERCHANT_ID = process.env.NEXT_PUBLIC_MERCHANT_ID || '1696031053';

type Tx = Prisma.TransactionClient;
export type Actor = { id: string | null; name: string };
export type CaseWithLines = ShortageCase & { lines: ShortageLine[] };

export const SHELF_LOCATION = 'رف غير المكتمل';
export const ARRIVED_LOCATION = 'القطع الواصلة';

export function findCase(tx: Tx, id: string): Promise<CaseWithLines | null> {
  return tx.shortageCase.findUnique({ where: { id }, include: { lines: { orderBy: { createdAt: 'asc' } } } });
}

/** The order's case that is not closed yet, if any. */
export function findOpenCase(tx: Tx, orderId: string): Promise<CaseWithLines | null> {
  return tx.shortageCase.findFirst({
    where: { merchantId: MERCHANT_ID, orderId, state: { not: 'closed' } },
    include: { lines: { orderBy: { createdAt: 'asc' } } },
  });
}

/** Updates a case, bumps its version and adds a line to its history. */
export async function saveCase(
  tx: Tx,
  row: Pick<ShortageCase, 'id'>,
  data: Prisma.ShortageCaseUpdateInput,
  event?: { action: string; by: string; note?: string | null },
): Promise<CaseWithLines> {
  if (event) {
    const entry = JSON.stringify([{ at: new Date().toISOString(), ...event }]);
    await tx.$executeRaw`UPDATE "ShortageCase" SET "events" = "events" || ${entry}::jsonb WHERE "id" = ${row.id}`;
  }
  return tx.shortageCase.update({
    where: { id: row.id },
    data: { ...data, version: { increment: 1 } },
    include: { lines: { orderBy: { createdAt: 'asc' } } },
  });
}

const problemQuantity = (problem: ProblemItem, item: PrepItem) =>
  Math.min(item.quantity, Math.max(1, problem.quantity ?? item.quantity));

/** The packer's items split into what is missing and what goes on the shelf. */
export function splitItems(items: PrepItem[], problems: ProblemItem[]) {
  const byIndex = new Map(problems.map((problem) => [problem.index, problem]));
  const missing: Array<{ item: PrepItem; problem: ProblemItem; quantity: number }> = [];
  const available: PrepItem[] = [];
  for (const item of items) {
    const problem = byIndex.get(item.index);
    const quantity = problem ? problemQuantity(problem, item) : 0;
    if (problem) missing.push({ item, problem, quantity });
    if (item.quantity > quantity) available.push({ ...item, quantity: item.quantity - quantity });
  }
  return { missing, available };
}

/**
 * Holds an order the packer could not complete. An order that came back to
 * prep and is short again reopens its case, so its first dates are kept.
 */
export async function openCase(
  tx: Tx,
  user: { id: string; name: string },
  input: { orderId: string; orderNumber: string; placedAt: Date | null; items: PrepItem[]; problems: ProblemItem[]; note?: string | null },
): Promise<CaseWithLines> {
  const { missing, available } = splitItems(input.items, input.problems);
  const now = new Date();
  const shared = {
    state: 'sourcing',
    holdActive: true,
    decision: null,
    decisionByName: null,
    decisionAt: null,
    decisionNote: null,
    lastError: null,
    shelfState: available.length > 0 ? 'to_store' : 'none',
    shelfOwnerId: available.length > 0 ? user.id : null,
    shelfOwnerName: available.length > 0 ? user.name : null,
    shelfClaimedAt: available.length > 0 ? now : null,
    shelfItems: available as unknown as Prisma.InputJsonValue,
    reportedById: user.id,
    reportedByName: user.name,
    reportNote: input.note?.trim() || null,
  };
  const existing = await findOpenCase(tx, input.orderId);
  const row =
    existing ??
    (await tx.shortageCase.create({
      data: { merchantId: MERCHANT_ID, orderId: input.orderId, orderNumber: input.orderNumber, placedAt: input.placedAt, ...shared },
      include: { lines: true },
    }));

  for (const { item, problem, quantity } of missing) {
    const identity = { productId: item.productId, sku: item.sku, valueIds: item.valueIds ?? [], size: item.size, color: item.color };
    const line = existing?.lines.find((entry) => entry.itemId === item.key);
    const stillOut = line ? unfilled(line) : 0;
    const settled = line && ['refunded', 'cancelled', 'shipped'].includes(line.state);
    const fields = { state: 'sourcing', reason: problem.reason, quantityAllocated: 0, expectedAt: null };
    if (line) {
      await tx.shortageLine.update({
        where: { id: line.id },
        data: settled
          ? { ...fields, orderedQuantity: item.quantity, quantityMissing: quantity, removal: 'none' }
          : { ...fields, quantityMissing: stillOut + quantity },
      });
    } else {
      await tx.shortageLine.create({
        data: {
          caseId: row.id,
          itemId: item.key,
          name: item.name,
          imageUrl: item.imageUrl,
          ...identity,
          variantKey: variantKey(identity),
          orderedQuantity: item.quantity,
          quantityMissing: quantity,
          ...fields,
        },
      });
    }
  }
  return saveCase(tx, row, shared, { action: existing ? 'reported_again' : 'reported', by: user.name, note: input.note });
}

async function resolveUnavailable(tx: Tx, orderId: string, resolution: 'found' | 'refunded', actor: Actor) {
  await tx.orderPrepUnavailableItem.updateMany({
    where: { merchantId: MERCHANT_ID, orderId, resolvedAt: null },
    data: { resolvedAt: new Date(), resolvedById: actor.id, resolvedByName: actor.name, resolution },
  });
}

/** Queues the order's way back to "طلب جديد". Older pending holds must not run after it. */
export async function queueRequeue(tx: Tx, row: ShortageCase, note: string, actor: Actor): Promise<string> {
  await tx.orderPrepSallaSync.updateMany({
    where: { merchantId: row.merchantId, orderId: row.orderId, kind: 'exception', state: { in: ['pending', 'failed'] } },
    data: { state: 'dismissed' },
  });
  const job = await tx.orderPrepSallaSync.create({
    data: {
      merchantId: row.merchantId,
      orderId: row.orderId,
      orderNumber: row.orderNumber,
      kind: 'requeue',
      targetStatusId: STATUS_IDS.NEW_ORDER,
      note,
      createdById: actor.id,
      createdByName: actor.name,
    },
  });
  return job.id;
}

/** The hold ends and the order goes back to prep, to be packed with what is there. */
export async function releaseCase(tx: Tx, row: CaseWithLines, note: string, actor: Actor): Promise<string> {
  const jobId = await queueRequeue(tx, row, note, actor);
  await saveCase(tx, row, { state: 'releasing', holdActive: false, lastError: null }, { action: 'released', by: actor.name, note });
  if (isComplete(row.lines)) {
    await resolveUnavailable(tx, row.orderId, row.lines.some((line) => line.state === 'refunded') ? 'refunded' : 'found', actor);
  }
  return jobId;
}

/**
 * Puts a case where its lines say it belongs. A held order that became complete
 * goes back to prep by itself. Returns the Salla jobs to run.
 */
export async function settleCase(tx: Tx, caseId: string, actor: Actor): Promise<string[]> {
  const row = await findCase(tx, caseId);
  if (!row) return [];
  if (row.state === 'supplement') {
    const next = isComplete(row.lines) ? 'ready' : 'waiting';
    if (next !== row.supplementState) await saveCase(tx, row, { supplementState: next });
    return [];
  }
  if (!(DECIDABLE_STATES as string[]).includes(row.state)) return [];
  if (isComplete(row.lines)) {
    if (row.shelfState !== 'to_store') return [await releaseCase(tx, row, 'اكتملت قطع الطلب وعاد للتجهيز.', actor)];
    // Released as soon as the packer confirms the shelf.
    if (row.state !== 'waiting_stock') await saveCase(tx, row, { state: 'waiting_stock' });
    return [];
  }
  const next = heldState(row.decision, row.lines);
  const promiseBroken = next === 'sourcing' && row.decision === 'wait';
  if (next !== row.state || promiseBroken) {
    await saveCase(tx, row, { state: next, ...(promiseBroken ? { decision: null } : {}) });
  }
  return [];
}

type ArrivalInput = {
  id?: string;
  variantKey: string;
  productId: string | null;
  sku: string | null;
  name: string;
  size: string | null;
  color: string | null;
  quantity: number;
  source: 'arrival' | 'freed';
};

/** Gives pieces to the oldest orders waiting for exactly this variant. */
export async function allocatePieces(tx: Tx, input: ArrivalInput, actor: Actor) {
  const waiting = await tx.shortageLine.findMany({
    where: {
      variantKey: input.variantKey,
      state: { in: OPEN_LINE_STATES },
      case: { merchantId: MERCHANT_ID, state: { in: ALLOCATABLE_CASE_STATES } },
    },
    include: { case: { select: { id: true, orderId: true, orderNumber: true, placedAt: true, createdAt: true } } },
  });
  const plan = allocate(
    input.quantity,
    waiting.map((line) => ({ lineId: line.id, placedAt: line.case.placedAt, caseCreatedAt: line.case.createdAt, need: unfilled(line) })),
  );
  const given: Array<{ orderId: string; orderNumber: string | null; quantity: number }> = [];
  const touched = new Set<string>();
  for (const { lineId, quantity } of plan.allocations) {
    const line = waiting.find((entry) => entry.id === lineId)!;
    const quantityAllocated = line.quantityAllocated + quantity;
    await tx.shortageLine.update({
      where: { id: lineId },
      data: { quantityAllocated, ...(quantityAllocated >= line.quantityMissing ? { state: 'allocated' } : {}) },
    });
    await saveCase(tx, line.case, {}, { action: 'allocated', by: actor.name, note: `${line.name} ×${quantity}` });
    given.push({ orderId: line.case.orderId, orderNumber: line.case.orderNumber, quantity });
    touched.add(line.case.id);
  }
  await tx.stockArrival.create({
    data: {
      ...input,
      merchantId: MERCHANT_ID,
      remaining: plan.remaining,
      allocations: given,
      createdById: actor.id,
      createdByName: actor.name,
    },
  });
  const jobIds: string[] = [];
  for (const caseId of touched) jobIds.push(...(await settleCase(tx, caseId, actor)));
  return { given, remaining: plan.remaining, jobIds };
}

/**
 * Closes a case whose order was cancelled. Pieces already given to it go to the
 * next order, and pieces on the shelf become a "return to location" task.
 * `restocked`: Salla put every unit back on sale, so units that do not exist
 * (or went to another order) must be taken out again.
 */
export async function closeCancelled(tx: Tx, row: CaseWithLines, actor: Actor, input: { restocked: boolean; note: string }): Promise<string[]> {
  const jobIds: string[] = [];
  // Closed first, so freed pieces are never handed back to this order.
  await saveCase(
    tx,
    row,
    {
      state: 'closed',
      holdActive: false,
      closedAt: new Date(),
      ...(row.shelfState === 'stored' || row.shelfState === 'to_store'
        ? { shelfState: 'to_restock', ...(row.shelfState === 'stored' ? { shelfOwnerId: null, shelfOwnerName: null, shelfClaimedAt: null } : {}) }
        : {}),
    },
    { action: 'cancelled', by: actor.name, note: input.note },
  );
  for (const line of row.lines) {
    if (['refunded', 'shipped', 'cancelled'].includes(line.state)) continue;
    let backOnSale = 0;
    if (line.quantityAllocated > 0) {
      const freed = await allocatePieces(tx, { ...identityOf(line), quantity: line.quantityAllocated, source: 'freed' }, actor);
      backOnSale = freed.remaining;
      jobIds.push(...freed.jobIds);
    }
    const phantom = line.quantityMissing - backOnSale;
    await tx.shortageLine.update({
      where: { id: line.id },
      data: {
        state: 'cancelled',
        ...(phantom <= 0
          ? {}
          : input.restocked
            ? { stockFix: 'pending', stockFixQuantity: phantom }
            : { stockFix: 'failed', stockFixQuantity: phantom, stockFixError: 'أُلغي الطلب من سلة مباشرة. راجع مخزون القطعة يدوياً.' }),
      },
    });
  }
  await resolveUnavailable(tx, row.orderId, 'refunded', actor);
  // The "on hold" status must not be written over the cancelled order.
  await tx.orderPrepSallaSync.updateMany({
    where: { merchantId: row.merchantId, orderId: row.orderId, kind: { in: ['exception', 'requeue'] }, state: { in: ['pending', 'failed'] } },
    data: { state: 'dismissed' },
  });
  return jobIds;
}

export const identityOf = (line: ShortageLine) => ({
  variantKey: line.variantKey,
  productId: line.productId,
  sku: line.sku,
  name: line.name,
  size: line.size,
  color: line.color,
});

/** What the packer sees when an incomplete order comes back: where the pieces are, and only the ones that ship now. */
export function applyCaseToPrep(prep: PrepOrder, row: CaseWithLines): PrepOrder {
  const shelf = row.shelfState === 'stored' && Array.isArray(row.shelfItems) ? (row.shelfItems as unknown as PrepItem[]) : [];
  const items = prep.items.flatMap((item): PrepItem[] => {
    const line = row.lines.find((entry) => entry.itemId === item.key);
    const quantity = line ? Math.min(item.quantity, shippableQuantity(line)) : item.quantity;
    if (quantity <= 0) return [];
    const shelved = shelf.find((entry) => entry.key === item.key)?.quantity ?? 0;
    const onShelf = shelved > 0;
    const arrived = Math.max(0, quantity - shelved);
    if (!onShelf && !line?.quantityAllocated) return [{ ...item, quantity }];
    return [
      {
        ...item,
        quantity,
        location: onShelf ? SHELF_LOCATION : ARRIVED_LOCATION,
        locationNote: onShelf && arrived > 0 ? `${prep.orderNumber} + ${ARRIVED_LOCATION}` : prep.orderNumber,
      },
    ];
  });
  const partial = items.reduce((sum, item) => sum + item.quantity, 0) < prep.totalUnits;
  return {
    ...prep,
    items,
    totalUnits: items.reduce((sum, item) => sum + item.quantity, 0),
    shortageNote: partial
      ? 'شحن جزئي بموافقة العميلة: جهّز القطع الظاهرة هنا فقط.'
      : 'هذا الطلب كان غير مكتمل واكتمل الآن.',
  };
}

export type HeldBack = { itemId: string; sku: string | null };

/**
 * The order was packed. Pieces that did not go with it wait for a
 * supplementary shipment; when nothing is left the case is closed. Uses what
 * the packer was shown, since a piece may have arrived after they took it.
 */
export async function settlePacked(tx: Tx, orderId: string, packed: PrepItem[], user: Actor): Promise<HeldBack[]> {
  const row = await findOpenCase(tx, orderId);
  if (!row || row.state !== 'releasing') return [];
  const heldBack: HeldBack[] = [];
  let ready = true;
  for (const line of row.lines) {
    if (['refunded', 'cancelled', 'shipped'].includes(line.state)) continue;
    const shipped = packed.find((item) => item.key === line.itemId)?.quantity ?? 0;
    const later = Math.max(0, line.orderedQuantity - shipped);
    if (later === 0) {
      await tx.shortageLine.update({ where: { id: line.id }, data: { state: 'shipped' } });
      continue;
    }
    const quantityAllocated = Math.max(0, line.quantityAllocated + later - line.quantityMissing);
    if (quantityAllocated < later) ready = false;
    heldBack.push({ itemId: line.itemId, sku: line.sku });
    await tx.shortageLine.update({
      where: { id: line.id },
      data: { orderedQuantity: later, quantityMissing: later, quantityAllocated },
    });
  }
  const shelf = { shelfState: 'none', shelfOwnerId: null, shelfOwnerName: null, shelfClaimedAt: null };
  if (heldBack.length === 0) {
    await saveCase(tx, row, { ...shelf, state: 'closed', closedAt: new Date() }, { action: 'packed', by: user.name });
  } else {
    await saveCase(
      tx,
      row,
      { ...shelf, state: 'supplement', supplementState: ready ? 'ready' : 'waiting' },
      { action: 'packed_partial', by: user.name },
    );
  }
  return heldBack;
}
