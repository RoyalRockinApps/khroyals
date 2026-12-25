/**
 * Event tickets as the app shows them: prices, what a leader types as a price, ticket counts, and the
 * QR code and short code (the same as the Wallet passes in supabase/functions/tickets/wallet.ts). No app imports.
 */
import type { RefundResult, TicketSale } from '../api/types';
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

/** An order's tickets that can still be refunded, and what they cost. */
export const refundable = (o: TicketSale) => (o.items ?? []).filter((t) => !t.refund);
export const centsOf = (tickets: { priceCents: number }[]) => tickets.reduce((n, t) => n + t.priceCents, 0);

/** A cancelled event's orders nobody has refunded yet. */
export const owed = (sales: TicketSale[]) => sales.filter((o) => refundable(o).length > 0);

/** What the button says: "Refund $15", or for free tickets "Cancel 2 tickets". */
export const refundLabel = (tickets: { priceCents: number }[]) =>
  (centsOf(tickets) ? `Refund ${money(centsOf(tickets))}` : `Cancel ${ticketCount(tickets.length)}`);

/** How it went, for the leader who asked. Never says it's done while Stripe hasn't said so. */
export function refundOutcome(r: RefundResult): { ok: boolean; text: string } {
  const n = (x: number) => `${x} ${x === 1 ? 'refund' : 'refunds'}`;
  const later = r.waiting ? `${n(r.waiting)} still on the way: the app keeps trying by itself, so don't refund again in Stripe.` : '';
  if (r.refused) return { ok: false, text: [`Stripe refused ${n(r.refused)}. Those tickets still work; the reason is on the order below.`, r.sent ? `${n(r.sent)} sent.` : '', later].filter(Boolean).join(' ') };
  if (later) return { ok: true, text: [r.sent ? `${n(r.sent)} sent.` : '', later].filter(Boolean).join(' ') };
  return { ok: true, text: r.sent ? `${n(r.sent)} sent. The buyers were told; the money takes 5 to 10 business days.` : 'Done. The buyers were told.' };
}

export const ticketCount = (n: number) => `${n} ${n === 1 ? 'ticket' : 'tickets'}`;

/** What the QR code says; the door reads it. */
export const ticketQr = (code: string) => `KHT-${code}`;
/** Printed under the QR code, for typing at the door when a scan won't read. */
export const shortCode = (code: string) => code.slice(0, 8).toUpperCase();
