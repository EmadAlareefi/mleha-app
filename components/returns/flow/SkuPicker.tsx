'use client';

import { useEffect, useState } from 'react';
import type { CatalogProduct, CatalogSku } from '@/app/lib/returns/exchange-catalog';

/** Loads one product (variants and stock) for the size buttons. */
export function useCatalogProduct(merchantId: string, productId: string | undefined) {
  const [state, setState] = useState<{ product: CatalogProduct | null; loading: boolean; error: string }>({
    product: null,
    loading: false,
    error: '',
  });
  useEffect(() => {
    if (!productId) return;
    let cancelled = false;
    setState({ product: null, loading: true, error: '' });
    fetch(`/api/returns/exchange/product/${encodeURIComponent(productId)}?merchantId=${encodeURIComponent(merchantId)}`)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'تعذر تحميل المنتج');
        if (!cancelled) setState({ product: data.product, loading: false, error: '' });
      })
      .catch((error) => !cancelled && setState({ product: null, loading: false, error: error instanceof Error ? error.message : 'تعذر تحميل المنتج' }));
    return () => {
      cancelled = true;
    };
  }, [merchantId, productId]);
  return state;
}

export function skuName(product: CatalogProduct, sku: CatalogSku) {
  return product.options
    .map((option) => option.values.find((value) => sku.optionValueIds.includes(value.id))?.name)
    .filter(Boolean)
    .join(' / ');
}

/**
 * One button per variant (design v2 size grid). Only out-of-stock variants are
 * struck through; the one the customer already has is labelled as such, and can
 * be picked only with `allowCurrent` (e.g. replacing a defective piece).
 */
export function SkuPicker({
  merchantId,
  productId,
  chosenSkuId,
  currentValueIds,
  allowCurrent = false,
  label = 'المقاس الجديد',
  onPick,
}: {
  merchantId: string;
  productId: string;
  chosenSkuId?: string;
  /** Option value ids of the variant the customer has now. */
  currentValueIds?: string[];
  /** Let the customer pick the variant they already have. */
  allowCurrent?: boolean;
  label?: string;
  onPick: (product: CatalogProduct, sku: CatalogSku) => void;
}) {
  const { product, loading, error } = useCatalogProduct(merchantId, productId);
  const names = product ? product.skus.map((sku) => skuName(product, sku) || '—') : [];
  const wide = names.some((name) => name.length > 4);
  const current = currentValueIds?.length ? currentValueIds : null;
  return (
    <>
      <label className="f">{label}</label>
      {loading && (
        <div className="tiny">
          <span className="spin" /> جارٍ تحميل المقاسات...
        </div>
      )}
      {error && <div className="err-t">{error}</div>}
      {product && product.skus.length === 0 && <div className="tiny">لا توجد مقاسات متاحة لهذا الفستان حاليًا.</div>}
      {product && product.skus.length > 0 && (
        <div className={`sizes ${wide ? 'wide' : ''}`}>
          {product.skus.map((sku, index) => {
            const isCurrent = Boolean(current) && sku.optionValueIds.length > 0 && sku.optionValueIds.every((id) => current!.includes(id));
            const out = !sku.inStock;
            const disabled = out || (isCurrent && !allowCurrent);
            return (
              <button
                key={sku.id}
                type="button"
                className={`${out ? 'off' : disabled ? 'cur' : ''} ${chosenSkuId === sku.id ? 'on' : ''}`}
                disabled={disabled}
                aria-pressed={chosenSkuId === sku.id}
                title={out ? 'غير متوفر حاليًا' : isCurrent ? 'مقاسك الحالي' : undefined}
                onClick={() => onPick(product, sku)}
              >
                {names[index]}
                {isCurrent && <small>مقاسك الحالي</small>}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
