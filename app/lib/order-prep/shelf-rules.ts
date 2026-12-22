import { matchScan, type ScanItem } from './scan-match';

export function shelfScan(items: ScanItem[], checks: Record<number, number>, code: string) {
  const result = matchScan(code, items, checks);
  if (result.kind !== 'match') return null;
  return { ...checks, [result.index]: (checks[result.index] ?? 0) + 1 };
}

/** One unit confirmed by tapping, for packers who do not scan. */
export function shelfConfirm(items: ScanItem[], checks: Record<number, number>, index: unknown) {
  const item = items.find(entry => entry.index === index);
  const done = item ? (checks[item.index] ?? 0) : 0;
  if (!item || done >= item.quantity) return null;
  return { ...checks, [item.index]: done + 1 };
}

/** The label read by eye: at least its last four digits (Arabic or Latin digits). */
export function shelfLabelTyped(number: string, typed: unknown) {
  if (typeof typed !== 'string') return false;
  const value = typed.trim().replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
  return value.length >= Math.min(4, number.length) && value.length > 0 && number.endsWith(value);
}

export function shelfComplete(items: ScanItem[], checks: Record<number, number>) {
  return items.length > 0 && items.every(item => item.quantity > 0 && checks[item.index] >= item.quantity);
}

export function shelfLabelMatches(number: string, code: unknown) {
  return typeof code === 'string' && number.length > 0 && code.trim() === number;
}
