/** Plain (non-client) module: server pages like /returns/status can't use values from the 'use client' ui.tsx. */
export const STORE_URL = 'https://mleha.com/ar';

export function formatMoney(value: number | string | { toString(): string } | null | undefined, currency?: string | null) {
  const amount = Number(value);
  const code = currency?.trim().toUpperCase() || 'SAR';
  return `${(Number.isFinite(amount) ? amount : 0).toFixed(2)} ${code === 'SAR' ? 'ر.س' : code}`;
}
