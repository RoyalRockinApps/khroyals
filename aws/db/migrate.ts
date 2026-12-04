/**
 * Brings a school's AWS database up to date, the way scripts/supabase_setup.mjs does on Supabase: the compatibility
 * layer (safe to run again), then each migration not yet applied, in its own transaction, recorded in
 * app.applied_migrations under the same names (shared files by name, a school's own as schools/<id>/<file>), so a
 * database copied from Supabase carries on from where it was. Then live updates for any newly published table.
 */
import type { Db } from '../api/db';

export type Migration = { name: string; sql: string };

export class MigrationError extends Error {
  constructor(readonly migration: string, readonly cause: unknown) {
    super(`${migration} failed: ${(cause as Error)?.message ?? cause}`);
  }
}

/** The shared migrations, then the school's own, in the order they run. */
export function ordered(shared: Migration[], own: Migration[], school: string): Migration[] {
  const byName = (a: Migration, b: Migration) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return [...[...shared].sort(byName), ...[...own].sort(byName).map((m) => ({ ...m, name: `schools/${school}/${m.name}` }))];
}

export async function migrate(db: Db, compat: string, migrations: Migration[]): Promise<string[]> {
  await db.transaction(async (tx) => {
    await tx.exec(compat);
    await tx.exec(`create schema if not exists app;
      create table if not exists app.applied_migrations (name text primary key, at timestamptz default now());`);
  });
  const done = new Set((await db.transaction((tx) => tx.query<{ name: string }>(`select name from app.applied_migrations`))).map((r) => r.name));
  const applied: string[] = [];
  for (const m of migrations) {
    if (done.has(m.name)) continue;
    try {
      await db.transaction(async (tx) => {
        await tx.exec(m.sql);
        await tx.query(`insert into app.applied_migrations (name) values ($1)`, [m.name]);
      });
    } catch (e) {
      throw new MigrationError(m.name, e);
    }
    applied.push(m.name);
  }
  await db.transaction((tx) => tx.query(`select realtime.sync()`));
  return applied;
}
