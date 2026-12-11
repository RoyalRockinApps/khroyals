/**
 * Why a student is going to the school nurse: the list a teacher picks from when a hall pass goes to the nurse
 * (app/attendance/new-hall-pass.tsx). The keys are in the database's check too, and the labels in
 * app.nurse_reason_label (supabase/migrations/…_hall_pass_nurse.sql; tests/hall-pass.test.ts compares them).
 */
export const NURSE_REASONS = [
  { key: 'sore_throat', label: 'Sore throat' },
  { key: 'headache', label: 'Headache' },
  { key: 'upset_stomach', label: 'Upset stomach' },
  { key: 'surface_injury', label: 'Surface injury' },
  { key: 'head_bump', label: 'Head bump' },
  { key: 'vomit', label: 'Vomiting' },
  { key: 'breathing', label: 'Breathing issues' },
  { key: 'medication', label: 'Medication' },
] as const;

export type NurseReason = (typeof NURSE_REASONS)[number]['key'];

/** The reasons in words, in the list's order ("Headache, Upset stomach"). */
export function reasonsText(keys: readonly string[]): string {
  return NURSE_REASONS.filter((r) => keys.includes(r.key)).map((r) => r.label).join(', ');
}

/** Turn a reason on or off, keeping the list's order. */
export function toggleReason(keys: readonly NurseReason[], key: NurseReason): NurseReason[] {
  const on = keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key];
  return NURSE_REASONS.map((r) => r.key).filter((k) => on.includes(k));
}

/** Whether a pass to the nurse says enough to send: a reason or a note. */
export const nurseReady = (keys: readonly string[], note: string) => keys.length > 0 || note.trim().length > 0;
