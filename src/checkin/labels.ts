/**
 * Checking children in and out: reasons and progress, as the app shows them. The reason keys match
 * school_checks.reason's check in the database (tests/checkin.test.ts compares). No app imports.
 */
import type { PickupRecord, PickupRelationship } from '../api/types';
import { schoolToday } from '../calendar/past';

export const REASONS: { key: string; label: string }[] = [
  { key: 'late', label: 'Late arrival' }, { key: 'appointment', label: 'Appointment' }, { key: 'illness', label: 'Sick' },
  { key: 'family', label: 'Family' }, { key: 'other', label: 'Other' },
];
/** Arriving late, and leaving early: the reasons the office picks from. */
export const IN_REASONS = ['late', 'appointment', 'other'];
export const OUT_REASONS = ['appointment', 'illness', 'family', 'other'];

export const reasonLabel = (key: string) => REASONS.find((r) => r.key === key)?.label ?? 'Other';

/** Who an approved pickup person is to the child, as parents choose it. */
export const RELATIONSHIPS: [PickupRelationship, string][] = [
  ['grandparent', 'Grandparent'], ['aunt_uncle', 'Aunt or uncle'], ['sibling', 'Older sibling'], ['stepparent', 'Stepparent'],
  ['family_friend', 'Family friend'], ['nanny', 'Nanny or sitter'], ['carpool', 'Carpool'], ['other', 'Other'],
];
/** How someone on a pickup list is related to the child. */
export const relationLabel = (r: string) => (
  r === 'mother' ? 'Mother' : r === 'father' ? 'Father' : r === 'parent' ? 'Parent' : r === 'family' ? 'Family' : r === 'transfer' ? 'Picking up today'
    : RELATIONSHIPS.find(([k]) => k === r)?.[1] ?? 'Approved pickup'
);

/** What the pickup QR code says. */
export const pickupQr = (code: string) => `PICKUP-${code}`;

const HOW: Record<string, string> = { code: 'pickup code scanned', photo_id: 'photo ID checked', know: 'known to staff' };
/** One release on a child's record: "Dec 14, 3:02 PM · Car line · Rosa Reyes (pickup code scanned) · by Sam Hill". */
export function releaseLine(r: PickupRecord['releases'][number]) {
  const when = new Date(r.at).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  // Without a check, the car line only knows who checked in, not who was in the car.
  const who = r.person && (r.how ? `${r.person} (${HOW[r.how]})` : r.place === 'carline' ? `${r.person} checked in` : r.person);
  return [when, r.place === 'carline' ? 'Car line' : r.place === 'office' ? `Office${r.title ? `: ${r.title}` : ''}` : r.title, who, r.by && `by ${r.by}`].filter(Boolean).join(' · ');
}

/** A list's day: "Today", or "Tue, Nov 3". */
export const dayLabel = (day: string, today = schoolToday()) => (day === today ? 'Today'
  : new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }));

/** "3 of 12 checked out", or "Everyone's checked out (12)" once nobody is left. */
export function progressLine(released: number, total: number) {
  if (total === 0) return 'No students on this list';
  return released >= total ? `Everyone's checked out (${total})` : `${released} of ${total} checked out`;
}
