'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import type { CatalogCategory, CatalogProductSummary } from '@/app/lib/returns/exchange-catalog';
import { formatMoney, Sheet } from './ui';

let categoriesCache: CatalogCategory[] | null = null;

/** "اختاري الفستان البديل": search, category chips and a product grid. */
export function AltSheet({
  merchantId,
  currency,
  excludeProductId,
  onPick,
  onClose,
}: {
  merchantId: string;
  currency: string;
  /** The piece's own product (changing to it is a size change). */
  excludeProductId?: string;
  onPick: (product: CatalogProductSummary) => void;
  onClose: () => void;
}) {
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [category, setCategory] = useState('');
  const [categories, setCategories] = useState<CatalogCategory[]>(categoriesCache ?? []);
  const [page, setPage] = useState(1);
  const [products, setProducts] = useState<CatalogProductSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (categoriesCache) return;
    fetch(`/api/returns/exchange/categories?merchantId=${encodeURIComponent(merchantId)}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!Array.isArray(data?.categories)) return;
        categoriesCache = data.categories;
        setCategories(data.categories);
      })
      .catch(() => undefined);
  }, [merchantId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setKeyword(keywordInput.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [keywordInput]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ merchantId, page: String(page) });
    if (keyword) params.set('keyword', keyword);
    if (category) params.set('category', category);
    fetch(`/api/returns/exchange/catalog?${params}`)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'تعذر تحميل المنتجات');
        if (cancelled) return;
        const rows = (data.products as CatalogProductSummary[]).filter((product) => product.id !== excludeProductId);
        setProducts((previous) => (page === 1 ? rows : [...previous, ...rows.filter((row) => !previous.some((p) => p.id === row.id))]));
        setHasMore(Boolean(data.hasMore));
      })
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : 'تعذر تحميل المنتجات'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [merchantId, keyword, category, page, excludeProductId]);

  const pickCategory = (id: string) => {
    setCategory(id);
    setPage(1);
  };
  const empty = !loading && !error && products.length === 0;

  return (
    <Sheet title="اختاري الفستان البديل" onClose={onClose}>
      <div className="tiny">تظهر القطع المتوفرة فقط.</div>
      <input
        className="inp"
        style={{ direction: 'rtl', marginTop: 14 }}
        placeholder="ابحثي عن فستان أو لون أو موديل..."
        value={keywordInput}
        onChange={(event) => setKeywordInput(event.target.value)}
        aria-label="البحث عن فستان"
      />
      {categories.length > 0 && (
        <div className="chips scroll" role="tablist" aria-label="التصنيفات">
          <button type="button" className={category === '' ? 'on' : ''} onClick={() => pickCategory('')}>
            الكل
          </button>
          {categories.map((entry) => (
            <button key={entry.id} type="button" className={category === entry.id ? 'on' : ''} onClick={() => pickCategory(entry.id)}>
              {entry.name}
            </button>
          ))}
        </div>
      )}

      {empty ? (
        <div className="banner" style={{ marginTop: 16 }}>
          <b>لا توجد نتائج مطابقة</b>
          <p>جرّبي لونًا أو كلمة أخرى، أو اختاري «الكل».</p>
        </div>
      ) : (
        <div className="alts">
          {products.map((product) => (
            <button key={product.id} type="button" className="it" onClick={() => onPick(product)}>
              <div className="im">
                {product.imageUrl && <Image src={product.imageUrl} alt={product.name} fill sizes="(max-width: 600px) 45vw, 240px" />}
              </div>
              <div className="t">{product.name}</div>
              <div className="p">
                {formatMoney(product.price, product.currency || currency)}
                {product.regularPrice > product.price && <s>{formatMoney(product.regularPrice, product.currency || currency)}</s>}
              </div>
            </button>
          ))}
        </div>
      )}
      {loading && (
        <div className="tiny center" style={{ padding: 16 }}>
          <span className="spin" /> جارٍ تحميل المنتجات...
        </div>
      )}
      {error && <div className="err-t">{error}</div>}
      {hasMore && !loading && (
        <button type="button" className="btn ghost" onClick={() => setPage((value) => value + 1)}>
          عرض المزيد
        </button>
      )}
    </Sheet>
  );
}
