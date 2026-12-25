/**
 * release: internal API implementation for who takes a child: the adult's pickup code, staff checking who has come, and the
 * office's marks on children whose pickup needs care. Screens import the connect facade. The database decides all of it.
 */
import type { PickupFlag, PickupRecord, ReleaseCheck } from './types';
import { live, rpc } from './client';

const noServer = () => { throw new Error('Pickup codes need the school server; this build is running on demo data.'); };

/** Your own pickup code and when it runs out. */
export async function pickupCode(): Promise<{ code: string; until: string }> {
  if (!live) noServer();
  return (await rpc('pickup_code')) as { code: string; until: string };
}

/** Staff releasing a child: who has come, by their code, or by choosing them and saying how you know. Kept with the release. */
export async function checkRelease(studentId: string, by: { how: 'code'; code: string } | { how: 'photo_id' | 'know'; personId: string }): Promise<ReleaseCheck> {
  if (!live) noServer();
  return (await rpc('release_check', by.how === 'code' ? { p_student: studentId, p_how: 'code', p_code: by.code }
    : { p_student: studentId, p_how: by.how, p_person: by.personId })) as ReleaseCheck;
}

/** Children the office marked whom you're releasing now, and what to do. */
export async function pickupFlags(): Promise<PickupFlag[]> {
  if (!live) return [];
  return (await rpc('pickup_flags')) as PickupFlag[];
}

/** The office: mark a child, with what staff should do; an empty note takes the mark off. */
export async function setPickupFlag(studentId: string, note: string) {
  if (!live) noServer();
  await rpc('pickup_flag_set', { p_student: studentId, p_note: note });
}

/** The office: a child's mark and their last releases. */
export async function pickupRecord(studentId: string): Promise<PickupRecord> {
  if (!live) return { flag: null, releases: [] };
  return (await rpc('pickup_record', { p_student: studentId })) as PickupRecord;
}
