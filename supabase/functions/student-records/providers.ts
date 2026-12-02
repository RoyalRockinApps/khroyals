/**
 * Where a record comes from, by the link's source. Each provider reads one student's record from the school's system
 * into SisRecord (record.ts) and keeps nothing. Keys are function secrets, never in the repo.
 *
 *   sample     test accounts' made-up records (sis_students.sample, from scripts/presentation_data.mjs)
 *   facts      FACTS: its published API (OneRoster) has class rosters but no grade book, so grades stay in the FACTS
 *              Family Portal until FACTS gives the app its SIS API's Gradebook access
 *   blackbaud  Blackbaud's school suite: not connected yet (ROADMAP). Whether the school connects once or each family
 *              links its own Blackbaud account decides how it signs in; see DEVELOPING.md → Student records.
 * The systems themselves (names, keys, rosters) are in systems.ts.
 */
import type { Link, SisRecord } from './record.ts';

/** The service-role database client (supabase-js). */
// deno-lint-ignore no-explicit-any
export type Db = { from: (table: string) => any; rpc: (fn: string, args?: object) => any };

export type Provider = {
  /** The student's record for this school year, or null when the system has none for them. */
  read: (link: Link, db: Db) => Promise<SisRecord | null>;
};

/** A thrown message the app shows as is. */
export class NotConnected extends Error {}

const sample: Provider = {
  async read(link, db) {
    const { data, error } = await db.from('sis_students').select('sample').eq('student_id', link.studentId).maybeSingle();
    if (error) throw new Error(error.message);
    return (data?.sample as SisRecord | null) ?? null;
  },
};

/** The sources the app reads records from; a system's provider goes here once it's built. */
const PROVIDERS: Record<string, Provider> = { sample };

/** Whether the app reads records from this source yet (the alert sweep skips the rest). */
export const readsRecords = (source: string) => Object.hasOwn(PROVIDERS, source);

/** The source's provider; `name` is the system's (systems.ts) for the message when it isn't connected. */
export function providerFor(source: string, name = source): Provider {
  if (readsRecords(source)) return PROVIDERS[source];
  throw new NotConnected(`Grades from ${name} aren't connected to the app yet.`);
}
