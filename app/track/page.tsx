import { TrackClient } from './TrackClient';

export const dynamic = 'force-dynamic';

/**
 * Public order tracking. `?o=` prefills an order number and `?awb=` a waybill
 * (links from WhatsApp messages or the storefront); neither looks anything up
 * on its own.
 */
export default async function TrackPage({ searchParams }: { searchParams: Promise<{ o?: string; awb?: string }> }) {
  const { o, awb } = await searchParams;
  const order = typeof o === 'string' ? o.replace(/[^\d٠-٩۰-۹]/g, '').slice(0, 20) : '';
  const waybill = typeof awb === 'string' ? awb.replace(/[^A-Za-z0-9٠-٩۰-۹-]/g, '').slice(0, 40) : '';
  return <TrackClient initialOrder={order} initialAwb={waybill} />;
}
