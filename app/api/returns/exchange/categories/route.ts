import { NextRequest, NextResponse } from 'next/server';
import { log } from '@/app/lib/logger';
import { resolveSallaMerchantId } from '@/app/api/salla/products/merchant';
import { listExchangeCategories } from '@/app/lib/returns/exchange-catalog';
import { isRateLimited } from '@/app/lib/returns/public-rate-limit';

export const runtime = 'nodejs';

/** GET /api/returns/exchange/categories?merchantId= — category chips for the replacement picker (public). */
export async function GET(request: NextRequest) {
  if (isRateLimited(request, 'exchange-categories', 30)) {
    return NextResponse.json({ error: 'طلبات كثيرة، حاولي بعد قليل' }, { status: 429 });
  }
  const resolved = await resolveSallaMerchantId(request.nextUrl.searchParams.get('merchantId'));
  if (!resolved.merchantId) return NextResponse.json({ error: 'المتجر غير معروف' }, { status: 400 });
  try {
    const categories = await listExchangeCategories(resolved.merchantId);
    const response = NextResponse.json({ success: true, categories });
    response.headers.set('Cache-Control', 'public, max-age=300, s-maxage=600');
    return response;
  } catch (error) {
    log.error('Exchange categories failed', { error });
    return NextResponse.json({ error: 'تعذر تحميل التصنيفات' }, { status: 502 });
  }
}
