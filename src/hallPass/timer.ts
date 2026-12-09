/** Hall Pass's timer words (app/attendance/hall-pass.tsx). No app imports, so tests run it. */

/** "0:42", "4:05", "1:02:10" for how long a student has been on the way. */
export function timerLabel(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), sec = total % 60;
  const ss = String(sec).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "under a minute", "1 minute", "12 minutes" (rounded up, as the arrival notification says it). */
export function minutesLabel(ms: number): string {
  if (ms < 60_000) return 'under a minute';
  const m = Math.ceil(ms / 60_000);
  return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
}
