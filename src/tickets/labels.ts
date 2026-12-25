/**
 * Event tickets as the app shows them: prices, what a leader types as a price, ticket counts, and the
 * QR code and short code (the same as the Wallet passes in supabase/functions/tickets/wallet.ts). No app imports.
 */
import { readDollars, type Limits } from '../money';

/** "Free", "$10", "$7.50". */
export const money = (cents: number) => (cents === 0 ? 'Free' : `$${(cents / 100).toFixed(2).replace(/\.00$/, '')}`);

/** Ticket prices: free to $1,000, as the database allows. */
export const TICKET_LIMITS: Limits = { max: 100_000 };
/** What a leader typed as a price ("10", "7.50", "$5") in cents, or null if it isn't a price. */
export const toCents = (text: string) => readDollars(text, TICKET_LIMITS);

/** Cents as a leader edits them: "10", "7.50", "0". */
export const priceText = (cents: number) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));

export type TicketRow = { id?: string; name: string; price: string; limit: string };
export type TicketDraft = { id?: string; name: string; priceCents: number; capacity: number | null };

/**
 * The kinds of ticket a leader typed, or what to fix first. A price is always typed, 0 for a free one: a row left without
 * one (like the Student row a new event starts with) is never published as free.
 */
export function readTicketRows(rows: TicketRow[]): { types: TicketDraft[]; problem?: undefined } | { problem: string } {
  const types: TicketDraft[] = [];
  for (const r of rows) {
    const name = r.name.trim(), price = r.price.trim(), limit = r.limit.trim();
    if (!name && !price && !limit) continue;
    if (!name) return { problem: 'Give each kind of ticket a name, like Adult or Student.' };
    if (!price) return { problem: `Type a price for ${name}: 0 if it's free. If you're not selling it, remove it.` };
    const priceCents = toCents(price);
    if (priceCents == null) return { problem: `Type ${name}'s price in dollars, like 10 or 7.50 (0 for free, $1,000 at most).` };
    const capacity = limit ? Number(limit) : null;
    if (capacity != null && !(Number.isInteger(capacity) && capacity > 0)) return { problem: `${name}'s limit is a number of tickets, or leave it empty.` };
    types.push({ id: r.id, name, priceCents, capacity });
  }
  return { types };
}

/** What families will be able to buy, a line per kind: "Adult: $10, no limit". */
export const reviewTickets = (types: TicketDraft[]) =>
  types.map((t) => `${t.name}: ${money(t.priceCents)}, ${t.capacity == null ? 'no limit' : `up to ${t.capacity}`}`).join('\n');

/** The payment came through after the last seats went to someone else (the server's 'refund'). */
export const SOLD_OUT_REFUND = "These sold out before your payment came through, so you have no tickets. The school has been told to refund you.";

export const ticketCount = (n: number) => `${n} ${n === 1 ? 'ticket' : 'tickets'}`;

/** What the QR code says; the door reads it. */
export const ticketQr = (code: string) => `KHT-${code}`;
/** Printed under the QR code, for typing at the door when a scan won't read. */
export const shortCode = (code: string) => code.slice(0, 8).toUpperCase();
