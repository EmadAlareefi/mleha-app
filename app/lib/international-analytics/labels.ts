/** Names for the raw values Salla stores: countries, cities, couriers, sources, payments. */

const COUNTRY_CODES: Record<string, string> = {
  الامارات: 'AE', الإمارات: 'AE', 'الامارات العربية المتحدة': 'AE', 'الإمارات العربية المتحدة': 'AE', 'united arab emirates': 'AE', uae: 'AE',
  قطر: 'QA', qatar: 'QA', الكويت: 'KW', kuwait: 'KW', عمان: 'OM', عُمان: 'OM', 'سلطنة عمان': 'OM', oman: 'OM', البحرين: 'BH', bahrain: 'BH',
  امريكا: 'US', أمريكا: 'US', 'الولايات المتحدة': 'US', 'united states': 'US', بريطانيا: 'GB', 'المملكة المتحدة': 'GB', 'united kingdom': 'GB',
  استراليا: 'AU', أستراليا: 'AU', australia: 'AU', كندا: 'CA', canada: 'CA', فرنسا: 'FR', france: 'FR', المانيا: 'DE', ألمانيا: 'DE', germany: 'DE',
  الأردن: 'JO', الاردن: 'JO', jordan: 'JO', مصر: 'EG', egypt: 'EG', العراق: 'IQ', iraq: 'IQ', تونس: 'TN', الجزائر: 'DZ', هولندا: 'NL',
  السويد: 'SE', الدانمرك: 'DK', الدنمارك: 'DK', بلجيكا: 'BE', المغرب: 'MA', تركيا: 'TR', لبنان: 'LB', اليمن: 'YE',
};

export const GCC = new Set(['AE', 'QA', 'KW', 'OM', 'BH']);

/** ISO code when we can tell, else the text as it came. */
export function countryKey(value: string): string {
  const text = value.split('|')[0].trim();
  if (!text) return '—';
  if (/^[a-z]{2}$/i.test(text)) return text.toUpperCase();
  return COUNTRY_CODES[text.toLowerCase()] ?? text;
}

const regionNames = new Intl.DisplayNames(['ar'], { type: 'region' });
export function countryLabel(key: string): string {
  if (key === '—') return 'غير محدد';
  if (!/^[A-Z]{2}$/.test(key)) return key;
  try {
    return regionNames.of(key) ?? key;
  } catch {
    return key;
  }
}

const CITY_ALIASES: Array<[RegExp, string]> = [
  [/^(dubai|دبي|دبى)$/i, 'دبي'],
  [/^(abu ?dhabi|[اأ]بو ?ظبي|[اأ]بوظبي|[اأ]بو ?ظبى)$/i, 'أبوظبي'],
  [/^(al )?(sharjah|الشارقة|الشارقه)$/i, 'الشارقة'],
  [/^(ajman|عجمان)$/i, 'عجمان'],
  [/^(al[ -]?ain|العين)$/i, 'العين'],
  [/^(ras al[ -]?khaima[h]?|ر[اأ]س الخيم[ةه])$/i, 'رأس الخيمة'],
  [/^(al )?(fujairah|الفجيرة|الفجيره)$/i, 'الفجيرة'],
  [/^(umm al[ -]?quwain|[اأ]م القيوين)$/i, 'أم القيوين'],
  [/^(doha|ad dawhah|الدوحة|الدوحه)$/i, 'الدوحة'],
  [/^(al )?(rayyan|الريان)$/i, 'الريان'],
  [/^(kuwait|kuwait city|الكويت|مدينة الكويت)$/i, 'مدينة الكويت'],
  [/^(muscat|مسقط)$/i, 'مسقط'],
  [/^(manama|المنامة|المنامه)$/i, 'المنامة'],
  [/^(london|لندن)$/i, 'لندن'],
];
export function cityLabel(value: string): string {
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return 'غير محدد';
  return CITY_ALIASES.find(([pattern]) => pattern.test(text))?.[1] ?? text;
}

export function courierLabel(value: string): string {
  const text = value.trim();
  if (!text) return 'بدون شركة شحن';
  if (/dhl/i.test(text)) return 'DHL';
  if (/aramex|[اأ]رامكس/i.test(text)) return 'أرامكس';
  if (/smsa|سمسا/i.test(text)) return 'سمسا';
  if (/ajex|[اإ]يجكس/i.test(text)) return 'إيجكس';
  return text;
}

export function sourceLabel(value: string): string {
  const text = value.trim().toLowerCase();
  if (!text || text === 'direct') return 'مباشر / غير معروف';
  if (text === 'affiliate') return 'تسويق بالعمولة';
  if (/^ig$|instagram/.test(text)) return 'إنستقرام';
  if (/^fb$|facebook/.test(text)) return 'فيسبوك';
  if (/snap|سناب/.test(text)) return 'سناب شات';
  if (/tiktok|تيك/.test(text)) return 'تيك توك';
  if (/google/.test(text)) return 'قوقل';
  if (/chatgpt/.test(text)) return 'ChatGPT';
  if (text === 'dashboard') return 'لوحة التحكم (يدوي)';
  return value.trim();
}

const PAYMENTS: Record<string, string> = {
  credit_card: 'بطاقة ائتمانية',
  mada: 'مدى',
  apple_pay: 'Apple Pay',
  tamara_installment: 'تمارا',
  tabby_installment: 'تابي',
  bank: 'تحويل بنكي',
  free: 'مجاني (كوبون كامل)',
  customer_wallet: 'محفظة العميلة',
  cod: 'الدفع عند الاستلام',
};
export const paymentLabel = (value: string) => PAYMENTS[value] ?? (value || 'غير محدد');
export const INSTALLMENTS = new Set(['tamara_installment', 'tabby_installment']);

const DEVICES: Record<string, string> = { mobile: 'جوال', desktop: 'كمبيوتر', 'mobile-app': 'التطبيق', tablet: 'جهاز لوحي' };
export const deviceLabel = (value: string) => DEVICES[value] ?? (value || 'غير محدد');

const REASONS: Record<string, string> = {
  size_issue: 'المقاس غير مناسب',
  changed_mind: 'تغيير رأي',
  defective: 'عيب في المنتج',
  wrong_item: 'منتج خاطئ',
  color_mismatch: 'اختلاف اللون',
  other: 'سبب آخر',
};
export const reasonLabel = (value: string) => REASONS[value] ?? (value || 'غير محدد');
