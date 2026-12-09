/**
 * Detects shipping company based on tracking number format
 */

export interface ShipmentCompany {
  id: string;
  nameAr: string;
  nameEn: string;
  color: string;
}

export const SHIPMENT_COMPANIES: Record<string, ShipmentCompany> = {
  messenger: {
    id: 'messenger',
    nameAr: 'مندوب توصيل',
    nameEn: 'Messenger Courier',
    color: '#9333ea',
  },
  aramex: {
    id: 'aramex',
    nameAr: 'ارامكس',
    nameEn: 'Aramex',
    color: '#e31837',
  },
  smsa: {
    id: 'smsa',
    nameAr: 'سمسا',
    nameEn: 'SMSA',
    color: '#0066cc',
  },
  dhl: {
    id: 'dhl',
    nameAr: 'دي اتش ال',
    nameEn: 'DHL',
    color: '#ffcc00',
  },
  fedex: {
    id: 'fedex',
    nameAr: 'فيديكس',
    nameEn: 'FedEx',
    color: '#4d148c',
  },
  redbox: {
    id: 'redbox',
    nameAr: 'رد بوكس',
    nameEn: 'RedBox',
    color: '#dc2626',
  },
  ups: {
    id: 'ups',
    nameAr: 'يو بي اس',
    nameEn: 'UPS',
    color: '#351c15',
  },
  noon: {
    id: 'noon',
    nameAr: 'نون',
    nameEn: 'Noon',
    color: '#feee00',
  },
  zajil: {
    id: 'zajil',
    nameAr: 'زاجل',
    nameEn: 'Zajil',
    color: '#00a651',
  },
  spl: {
    id: 'spl',
    nameAr: 'الشركة السعودية للبريد',
    nameEn: 'Saudi Post (SPL)',
    color: '#006341',
  },
  naqel: {
    id: 'naqel',
    nameAr: 'ناقل',
    nameEn: 'Naqel',
    color: '#ff6b35',
  },
  ajex: {
    id: 'ajex',
    nameAr: 'ايجكس',
    nameEn: 'Ajex',
    color: '#ff6600',
  },
  unknown: {
    id: 'unknown',
    nameAr: 'غير معروف',
    nameEn: 'Unknown',
    color: '#6b7280',
  },
};

const ORDER_NUMBER_REGEX = /^#?\d{6,9}$/;
const ORDER_NUMBER_WITH_PREFIX_REGEX = /^#?ORD[-_\s]?\d{3,}$/i;
export const AMBIGUOUS_NUMERIC_COMPANY_IDS = ['redbox', 'fedex', 'smsa'] as const;
const NAQEL_PIECE_REGEX = /^(5\d{8})(\d{5})$/;
const DHL_LICENSE_PLATE_REGEX = /^J?JD\d{18}$/;

/**
 * Turns a scanned label barcode into the shipment's tracking number. Naqel labels carry the
 * 9-digit waybill on top and "waybill + 5-digit piece" at the bottom; staff scan either, so the
 * piece barcode is folded back to the waybill (the number Salla stores and the carrier tracks).
 */
export function normalizeScannedTrackingNumber(trackingNumber: string): string {
  const cleaned = trackingNumber.trim();
  const naqelPiece = NAQEL_PIECE_REGEX.exec(cleaned);
  if (naqelPiece) {
    return naqelPiece[1];
  }
  return cleaned;
}

/**
 * Maps a Salla shipment's courier name to one of SHIPMENT_COMPANIES. «تريك» is an aggregator
 * (Naqel, UPS, ...), so for it the tracking number decides.
 */
export function companyFromCourierName(
  courierName: string | null | undefined,
  trackingNumber: string
): ShipmentCompany | null {
  const name = (courierName || '').trim().toLowerCase();
  if (!name) return null;
  if (name.includes('dhl')) return SHIPMENT_COMPANIES.dhl;
  if (name.includes('aramex') || name.includes('أرامكس') || name.includes('ارامكس')) {
    return SHIPMENT_COMPANIES.aramex;
  }
  if (name.includes('smsa') || name.includes('سمسا')) return SHIPMENT_COMPANIES.smsa;
  if (name.includes('ajex') || name.includes('aj-ex') || name.includes('إيجكس') || name.includes('ايجكس') || name.includes('أيجكس')) {
    return SHIPMENT_COMPANIES.ajex;
  }
  if (name.includes('naqel') || name.includes('ناقل')) return SHIPMENT_COMPANIES.naqel;
  if (name.includes('redbox') || name.includes('رد بوكس')) return SHIPMENT_COMPANIES.redbox;
  if (name.includes('fedex') || name.includes('فيديكس')) return SHIPMENT_COMPANIES.fedex;
  if (name.includes('ups')) return SHIPMENT_COMPANIES.ups;
  if (name.includes('تريك') || name.includes('trek')) {
    const cleaned = trackingNumber.trim().toUpperCase();
    if (/^5\d{8}$/.test(cleaned)) return SHIPMENT_COMPANIES.naqel;
    if (cleaned.startsWith('1Z')) return SHIPMENT_COMPANIES.ups;
    const detected = detectShipmentCompany(cleaned);
    return detected.id === 'messenger' ? null : detected;
  }
  return null;
}

function isLikelyOrderNumber(trackingNumber: string): boolean {
  const cleaned = trackingNumber.trim();
  if (!cleaned) {
    return false;
  }
  if (ORDER_NUMBER_WITH_PREFIX_REGEX.test(cleaned)) {
    return true;
  }
  return ORDER_NUMBER_REGEX.test(cleaned);
}

/**
 * Detects the shipping company based on tracking number pattern
 */
export function detectShipmentCompany(trackingNumber: string): ShipmentCompany {
  const cleaned = trackingNumber.trim().toUpperCase();

  if (isLikelyOrderNumber(trackingNumber)) {
    return SHIPMENT_COMPANIES.messenger;
  }

  // Ajex: Starts with "AJEX" followed by numbers
  // Pattern: AJEX123456789
  if (cleaned.startsWith('AJ') && /^AJ[A-Z0-9]+$/.test(cleaned)) {
    return SHIPMENT_COMPANIES.ajex;
  }

  // UPS: Starts with "1Z" followed by 16 characters - Check first (most specific)
  // Pattern: 1Z999AA10123456784
  if (cleaned.startsWith('1Z') && cleaned.length === 18) {
    return SHIPMENT_COMPANIES.ups;
  }

  // Saudi Post (SPL): Starts with "RP", "RR", "CP", "EE", "EA" or similar international codes
  // or 13 digits starting with 92
  // Pattern: RR123456789SA or 9212345678901
  if (/^(RP|RR|CP|EE|EA|LC|LX|RG|RA)\d{9}SA$/.test(cleaned) || /^92\d{11}$/.test(cleaned)) {
    return SHIPMENT_COMPANIES.spl;
  }

  // Noon: Usually contains "NOON" or specific patterns
  if (cleaned.includes('NOON') || cleaned.startsWith('NO')) {
    return SHIPMENT_COMPANIES.noon;
  }

  // Zajil: Usually starts with "ZE" or contains "ZAJIL"
  if (cleaned.startsWith('ZE') || cleaned.includes('ZAJIL')) {
    return SHIPMENT_COMPANIES.zajil;
  }

  // Naqel: Usually contains "NAQ" or specific patterns
  if (cleaned.includes('NAQ') || cleaned.startsWith('NQ')) {
    return SHIPMENT_COMPANIES.naqel;
  }

  // Naqel piece barcode (bottom of the label): 9-digit waybill + 5-digit piece number.
  // Pattern: 51352644900001
  if (NAQEL_PIECE_REGEX.test(cleaned)) {
    return SHIPMENT_COMPANIES.naqel;
  }

  // DHL Express license plate (bottom barcode of the label): JD + 18 digits, sometimes with a
  // leading "J" data identifier. Pattern: JD014600012968777737
  if (DHL_LICENSE_PLATE_REGEX.test(cleaned)) {
    return SHIPMENT_COMPANIES.dhl;
  }

  // RedBox: prefer explicit RedBox prefixes before generic numeric carrier patterns.
  // Pattern examples: REDBOX123456, RDBX123456, RBX123456
  if (cleaned.includes('REDBOX') || /^(RDBX|RBX)[A-Z0-9]+$/.test(cleaned)) {
    return SHIPMENT_COMPANIES.redbox;
  }

  if (isAmbiguousShipmentCompanyTrackingNumber(cleaned)) {
    return SHIPMENT_COMPANIES.unknown;
  }

  // SMSA: explicit SMSA codes only. Plain 12-digit labels are ambiguous with RedBox/FedEx.
  if (cleaned.startsWith('SMSA')) {
    return SHIPMENT_COMPANIES.smsa;
  }

  // FedEx: 15-digit labels can be detected; 12-digit labels require manual selection.
  if (/^\d{15}$/.test(cleaned)) {
    return SHIPMENT_COMPANIES.fedex;
  }

  // Aramex: 11-digit waybill. Pattern: 37341590381
  if (/^\d{11}$/.test(cleaned)) {
    return SHIPMENT_COMPANIES.aramex;
  }

  // DHL Express: 10-digit waybill. Pattern: 7155744540
  if (/^\d{10}$/.test(cleaned)) {
    return SHIPMENT_COMPANIES.dhl;
  }

  // Default to unknown
  return SHIPMENT_COMPANIES.unknown;
}

/**
 * Validates if a tracking number is valid (basic check)
 */
export function isValidTrackingNumber(trackingNumber: string): boolean {
  const cleaned = trackingNumber.trim();
  // Must be at least 8 characters and contain some alphanumeric characters
  return cleaned.length >= 8 && /[a-zA-Z0-9]/.test(cleaned);
}

export function isAmbiguousShipmentCompanyTrackingNumber(trackingNumber: string): boolean {
  const cleaned = trackingNumber.trim().toUpperCase();
  return /^\d{12}$/.test(cleaned);
}

/**
 * Gets all available companies for filtering/selection
 */
export function getAllCompanies(): ShipmentCompany[] {
  return Object.values(SHIPMENT_COMPANIES).filter(c => c.id !== 'unknown');
}
