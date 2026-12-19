import { createSignedCustomerDocumentUrl } from '@/app/lib/customer-document-links';
import type { SallaShipmentRecord } from '@/app/lib/salla-api';

export function isSallaLabel(url: string | null): url is string {
  return !!url && /^https:\/\/cdn\.salla\.sa\//.test(url);
}

// Keep the original URL in storage for retries and issue fresh links at read time.
export function printableReturnLabel(url: string, merchantId: string, id: string) {
  if (!isSallaLabel(url)) return url;
  try {
    return createSignedCustomerDocumentUrl({
      kind: 'return-label',
      merchantId,
      orderId: id,
      expiresAt: Math.floor(Date.now() / 1000) + 30 * 86400,
    });
  } catch {
    return url;
  }
}

export function pickupCode(shipments: SallaShipmentRecord[], url: string) {
  const shipment = shipments.find(s => s.type === 'return' &&
    (typeof s.label === 'string' ? s.label : s.label?.url) === url &&
    /smsa|سمسا/i.test(s.courier_name ?? ''));
  const code = shipment?.ship_from?.short_address?.trim().toUpperCase();
  return code && /^[A-Z]{4}[0-9]{4}$/.test(code) ? code : null;
}

export async function stampPickupCode(bytes: ArrayBuffer, code: string) {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const pdf = await PDFDocument.load(bytes);
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const text = 'Pickup National Address: ' + code;
  const size = 12;
  for (const page of pdf.getPages()) {
    // Only the known SMSA 4 x 6 template has this free footer.
    if (page.getWidth() !== 288 || page.getHeight() !== 432 || page.getRotation().angle) {
      throw new Error('Unexpected SMSA label layout');
    }
    page.drawText(text, { font, size, x: (288 - font.widthOfTextAtSize(text, size)) / 2, y: 12 });
  }
  return pdf.save();
}
