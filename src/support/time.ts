/** Whole minutes left until `until` (rounded up), or null when it's over or unset. No app imports, so tests run it. */
export function minutesLeft(until: string | null | undefined, now = Date.now()): number | null {
  if (!until) return null;
  const ms = Date.parse(until) - now;
  return ms > 0 ? Math.ceil(ms / 60_000) : null;
}
