import { NextRequest, NextResponse } from 'next/server';
import {
  getSallaProductBySku,
  getSallaProductVariations,
  listSallaProducts,
  searchSallaProductsBySku,
  type SallaProductSummary,
  type SallaProductVariation,
} from '@/app/lib/salla-api';
import { resolveSallaMerchantId } from '@/app/api/salla/products/merchant';
import { errorResponse, getStaffSession, unauthorized } from '../_shared';

export const runtime = 'nodejs';

const MAX_PRODUCTS = 12;

// Product + size search for staff placing a dress order. Its own route so
// staff need no warehouse/product-search permission.
export async function GET(request: NextRequest) {
  const auth = await getStaffSession();
  if (!auth) return unauthorized();

  const query = new URL(request.url).searchParams.get('q')?.trim() ?? '';
  if (query.length < 2) {
    return NextResponse.json({ error: 'اكتب اسم الفستان أو رمز SKU' }, { status: 400 });
  }

  try {
    const resolved = await resolveSallaMerchantId();
    if (!resolved.merchantId) {
      return NextResponse.json({ error: resolved.error || 'لا يوجد متجر مرتبط بسلة.' }, { status: 503 });
    }
    const merchantId = resolved.merchantId;

    const [exact, skuMatches, keyword] = await Promise.all([
      getSallaProductBySku(merchantId, query).catch(() => null),
      searchSallaProductsBySku(merchantId, query, { perPage: 50, maxResults: MAX_PRODUCTS }).catch(
        () => [] as SallaProductSummary[]
      ),
      listSallaProducts(merchantId, { page: 1, perPage: MAX_PRODUCTS, keyword: query }).catch(() => ({
        products: [] as SallaProductSummary[],
      })),
    ]);

    const seen = new Set<number>();
    const products: SallaProductSummary[] = [];
    for (const product of [exact, ...skuMatches, ...keyword.products]) {
      if (!product || seen.has(product.id)) continue;
      seen.add(product.id);
      products.push(product);
      if (products.length >= MAX_PRODUCTS) break;
    }

    const withVariants = await Promise.all(
      products.map(async (product) => {
        const variations = await getSallaProductVariations(merchantId, product.id).catch(
          () => (product.variations ?? []) as SallaProductVariation[]
        );
        return {
          id: product.id,
          name: product.name,
          sku: product.sku ?? null,
          imageUrl: product.imageUrl ?? null,
          price: product.priceAmount ?? null,
          availableQuantity: product.availableQuantity ?? null,
          variants: variations.map((variation) => ({
            id: String(variation.id),
            name: variation.name,
            sku: variation.sku ?? null,
            price: variation.priceAmount ?? product.priceAmount ?? null,
            availableQuantity: variation.availableQuantity ?? null,
          })),
        };
      })
    );

    return NextResponse.json({ products: withVariants });
  } catch (error) {
    return errorResponse(error, 'product search');
  }
}
