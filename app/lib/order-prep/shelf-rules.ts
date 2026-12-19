import { matchScan, type ScanItem } from './scan-match';

export function shelfScan(items: ScanItem[], checks: Record<number, number>, code: string) {
  const result = matchScan(code, items, checks);
  if (result.kind !== 'match') return null;
  return { ...checks, [result.index]: (checks[result.index] ?? 0) + 1 };
}

export function shelfComplete(items: ScanItem[], checks: Record<number, number>) {
  return items.length > 0 && items.every(item => item.quantity > 0 && checks[item.index] >= item.quantity);
}

export function shelfLabelMatches(number: string, code: unknown) {
  return typeof code === 'string' && number.length > 0 && code.trim() === number;
}
