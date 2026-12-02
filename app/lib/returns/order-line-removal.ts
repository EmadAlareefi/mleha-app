import type { LiveLine } from '@/app/lib/order-manage/items';

/**
 * Returned pieces come off the Salla order once the return is processed, so
 * the order (and its invoice) shows only what the customer kept.
 *
 * Verified on the live store (delivered test order, 2026-12-02):
 *  - PUT /orders/items/{id} with a lower quantity works on a delivered order and
 *    leaves its status alone; DELETE behaves the same way (verified at
 *    «طلب جديد», 2026-11-17).
 *  - Both put the removed pieces back in stock by themselves, so the app must
 *    not restock them again, and must take damaged pieces back out.
 *  - The PUT needs the product's option ids (GET /products/{id}), not the ids
 *    on the order line; with the line's ids Salla answers 400.
 *
 * Only `return` pieces are removed: an exchanged piece was paid back as a
 * coupon, so removing it would make Salla show a refund owed. A full return
 * (nothing left with the customer) keeps its lines and gets «مسترجع» instead.
 */

export const ORDER_ITEMS_STEP = 'salla_items';

export type RemovablePiece = {
  id: string;
  type: string;
  orderItemId: string | null;
  restockStatus: string;
  productId: string;
  productName: string;
  variantName?: string | null;
};

export type LineOp = {
  orderItemId: string;
  productId: string;
  productName: string;
  variantName?: string | null;
  /** The return pieces this op removes. */
  itemIds: string[];
  from: number;
  /** 0 deletes the line. */
  to: number;
  /** Option value ids on the line, to rebuild the PUT body. */
  valueIds: string[];
};

export type RemovalPlan = {
  /** False when the live order's lines could not be read. */
  linesKnown: boolean;
  /** Every unit of the order is back with us (this request and earlier processed ones). */
  fullReturn: boolean;
  ops: LineOp[];
  /** Return pieces that cannot be matched to a live line; they are restocked as before. */
  unmatched: string[];
};

type AuditLike = { step?: string; result?: string; details?: Record<string, unknown> };

/**
 * Pieces already sent to Salla for removal by an earlier run (ok, or outcome
 * unknown). Never removed twice, even after a reopen resets their restock state.
 */
export function removedPieceIds(audit: unknown): Set<string> {
  const ids = new Set<string>();
  if (!Array.isArray(audit)) return ids;
  for (const entry of audit as AuditLike[]) {
    if (entry?.step !== ORDER_ITEMS_STEP || (entry.result !== 'ok' && entry.result !== 'unknown')) continue;
    const itemIds = entry.details?.itemIds;
    if (Array.isArray(itemIds)) itemIds.forEach((id) => ids.add(String(id)));
  }
  return ids;
}

/**
 * Pure: what to cut from the live order for this request.
 *
 * `siblingPieces` are the order-item ids of pieces in the order's other
 * processed requests that are still on the order (exchanged, or returned before
 * pieces were removed); they count as back with us for `fullReturn`.
 */
export function planOrderRemoval(input: {
  pieces: RemovablePiece[];
  lines: LiveLine[] | null;
  removedIds: Set<string>;
  siblingPieces: string[];
}): RemovalPlan {
  const { pieces, lines, removedIds } = input;
  if (!lines || lines.length === 0) return { linesKnown: false, fullReturn: false, ops: [], unmatched: [] };

  // Pieces of this request still on the order count towards a full return too.
  const backWithUs = new Map<string, number>();
  const count = (orderItemId: string | null) => {
    if (orderItemId) backWithUs.set(orderItemId, (backWithUs.get(orderItemId) ?? 0) + 1);
  };
  input.siblingPieces.forEach(count);
  pieces.filter((piece) => !removedIds.has(piece.id)).forEach((piece) => count(piece.orderItemId));
  const fullReturn = lines.every((line) => (backWithUs.get(line.id) ?? 0) >= line.quantity);

  if (fullReturn) return { linesKnown: true, fullReturn, ops: [], unmatched: [] };

  // A piece restocked or skipped by an earlier run stays as it is: removing it
  // now would make Salla restock it a second time.
  const candidates = pieces.filter(
    (piece) =>
      piece.type === 'return' &&
      !removedIds.has(piece.id) &&
      (piece.restockStatus === 'none' || piece.restockStatus === 'failed'),
  );
  const unmatched: string[] = [];
  const byLine = new Map<string, RemovablePiece[]>();
  for (const piece of candidates) {
    const line = piece.orderItemId ? lines.find((l) => l.id === piece.orderItemId) : null;
    if (!line) {
      unmatched.push(piece.id);
      continue;
    }
    byLine.set(line.id, [...(byLine.get(line.id) ?? []), piece]);
  }

  const ops: LineOp[] = [];
  for (const line of lines) {
    const chosen = byLine.get(line.id);
    if (!chosen) continue;
    if (chosen.length > line.quantity) {
      // The order changed since the request was made; leave it to staff.
      unmatched.push(...chosen.map((piece) => piece.id));
      continue;
    }
    ops.push({
      orderItemId: line.id,
      productId: line.productId || chosen[0].productId,
      productName: chosen[0].productName,
      variantName: chosen[0].variantName,
      itemIds: chosen.map((piece) => piece.id),
      from: line.quantity,
      to: line.quantity - chosen.length,
      valueIds: line.valueIds,
    });
  }
  return { linesKnown: true, fullReturn, ops, unmatched };
}

/** The PUT body's options: the product's option ids for the line's value ids. */
export function lineOptions(
  productOptions: Array<{ id: string; values: Array<{ id: string }> }>,
  valueIds: string[],
): Array<{ id: string; value: string }> | null {
  const options: Array<{ id: string; value: string }> = [];
  for (const option of productOptions) {
    const value = option.values.find((v) => valueIds.includes(v.id));
    if (!value) return null;
    options.push({ id: option.id, value: value.id });
  }
  return options;
}
