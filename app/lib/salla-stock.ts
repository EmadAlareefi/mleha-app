import { sallaMakeRequest } from '@/app/lib/salla-oauth';
import { resolveSallaMerchantId } from '@/app/api/salla/products/merchant';

type SallaQuantityResponse = {
  status: number;
  success: boolean;
  message?: string;
  data?: unknown;
};

export type IncrementSallaStockResult =
  | { ok: true; merchantId: string }
  | { ok: false; error: string };

type StockOptions = { merchantId?: string | null; branch?: string };

// Bumps a Salla product/variant's live stock quantity. Shared by the warehouse
// bulk-quantity tool and delivery-note acceptance (dress production -> sellable stock).
export function incrementSallaStock(
  identiferType: 'product_id' | 'variant_id',
  identifer: string | number,
  quantity: number,
  options?: StockOptions
): Promise<IncrementSallaStockResult> {
  return changeSallaStock('increment', identiferType, identifer, quantity, options);
}

// Takes stock back out, e.g. a damaged returned piece that Salla put back in
// stock when it was removed from its order. `mode: 'decrement'` verified on the
// live store 2026-12-02.
export function decrementSallaStock(
  identiferType: 'product_id' | 'variant_id',
  identifer: string | number,
  quantity: number,
  options?: StockOptions
): Promise<IncrementSallaStockResult> {
  return changeSallaStock('decrement', identiferType, identifer, quantity, options);
}

async function changeSallaStock(
  mode: 'increment' | 'decrement',
  identiferType: 'product_id' | 'variant_id',
  identifer: string | number,
  quantity: number,
  options?: StockOptions
): Promise<IncrementSallaStockResult> {
  if (!identifer || !Number.isFinite(quantity) || quantity <= 0) {
    return { ok: false, error: 'بيانات غير صالحة لتحديث كمية سلة' };
  }

  const resolved = await resolveSallaMerchantId(options?.merchantId ?? undefined);
  if (!resolved.merchantId) {
    return { ok: false, error: resolved.error || 'لا يوجد متجر مرتبط بسلة.' };
  }

  const payload: Record<string, string | number> = {
    identifer_type: identiferType,
    identifer: typeof identifer === 'number' ? identifer.toString() : identifer,
    quantity,
    mode,
  };
  if (options?.branch) {
    payload.branch = options.branch;
  }

  const response = await sallaMakeRequest<SallaQuantityResponse>(
    resolved.merchantId,
    '/products/quantities/bulk',
    {
      method: 'POST',
      body: JSON.stringify({ products: [payload] }),
    }
  );

  if (!response) {
    return { ok: false, error: 'تعذر التواصل مع واجهة سلة لتحديث الكمية' };
  }
  if (!response.success) {
    return {
      ok: false,
      error:
        typeof response.message === 'string' && response.message.trim().length > 0
          ? response.message
          : 'تعذر تحديث كمية المنتج في سلة',
    };
  }

  return { ok: true, merchantId: resolved.merchantId };
}
