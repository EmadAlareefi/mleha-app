export function shelfLabelMatches(number: string, code: unknown) {
  return typeof code === 'string' && number.length > 0 && code.trim() === number;
}
