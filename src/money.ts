/**
 * Dollars as people type them, for every price, fee and payment in the app (tests/money.test.ts). One reader, so none of
 * them guesses: a comma is only ever a thousands separator ("1,200"), so "7,50" isn't $750, or $7.50 either: it's not an
 * amount until it's typed again. No app imports.
 */

/** The least and most an amount may be, in cents. */
export type Limits = { min?: number; max: number };

/** "25", "$25.50", "1,200" in cents; null when it isn't plainly an amount of dollars and cents between the limits (cents). */
export function readDollars(text: string, { min = 0, max }: Limits): number | null {
  const m = /^\$?\s?(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const cents = Number(m[1].replace(/,/g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return cents >= min && cents <= max ? cents : null;
}

/** 123450 → "$1,234.50". */
export const dollars = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/** Under the box while it's typed: the amount as it will be saved, so a slip shows before it's sent. Nothing while it's half typed. */
export function amountHint(text: string, limits: Limits): { hint?: string; error?: string } {
  if (!text.trim() || /^\D?\d+\.$/.test(text.trim())) return {};
  const cents = readDollars(text, limits);
  if (cents != null) return { hint: cents === 0 ? 'Free' : dollars(cents) };
  if (readDollars(text, { max: Infinity }) == null) return { error: 'Type it like 25 or 25.50' };
  return { error: `From ${limits.min ? dollars(limits.min) : 'free'} to ${dollars(limits.max)}` };
}
