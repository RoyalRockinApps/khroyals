/**
 * Muting a group (memberships.push_muted_until, `group_mute`): the person's own choice to keep a group's notifications
 * off their phone for a while or until they turn them back on. Everything still shows in the group and under the bell.
 * Not the moderators' mute (memberships.muted_until), which stops someone posting.
 */

/** How long to mute for, in minutes; null is until you turn it back on. */
export const MUTE_CHOICES: { minutes: number | null; label: string }[] = [
  { minutes: 60, label: 'For 1 hour' },
  { minutes: 8 * 60, label: 'For 8 hours' },
  { minutes: 7 * 24 * 60, label: 'For 1 week' },
  { minutes: null, label: 'Until I turn it back on' },
];

/** The database's "until you turn it back on" ('infinity'). */
export const MUTED_FOREVER = 'infinity';
const forever = (until: string) => /^\+?infinity$/i.test(until);

/** Whether the group is muted now. */
export function isMuted(until: string | null | undefined, now = new Date()): boolean {
  if (!until) return false;
  if (forever(until)) return true;
  const t = Date.parse(until);
  return Number.isFinite(t) && t > +now;
}

/** "Muted until 4:15 PM", "Muted until Tue 9:00 AM", "Muted until Dec 9", or "Muted" (until turned back on); null if not muted. */
export function muteLabel(until: string | null | undefined, now = new Date()): string | null {
  if (!until || !isMuted(until, now)) return null;
  if (forever(until)) return 'Muted';
  const at = new Date(until);
  const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (at.toDateString() === now.toDateString()) return `Muted until ${time}`;
  if (+at - +now < 6 * 24 * 3600_000) return `Muted until ${at.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`;
  return `Muted until ${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

/** When a mute picked now ends, as the database would store it (for the demo's copy). */
export const muteUntil = (minutes: number | null, now = new Date()): string | null =>
  minutes === null ? MUTED_FOREVER : minutes > 0 ? new Date(+now + minutes * 60_000).toISOString() : null;
