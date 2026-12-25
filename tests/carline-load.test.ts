/**
 * scripts/carline_load.ts: the car line replay holds up on the real schema (every migration, in PGlite) and says so when it
 * doesn't: a child in line twice or never picked up, two confirmations going through, a board left behind. PGlite is one
 * connection, so this checks the rules and the report, not the speed: that takes a staging project.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { judge, plan, refuse, replay, times, type Report, type School, type Someone } from '../scripts/carline_load';

const ROOT = join(__dirname, '..');
const db = new PGlite();
const id = (kind: number, n: number) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CARS = 12, STAFF = 3;
let school: School;

before(async () => {
  await db.exec(readFileSync(join(ROOT, 'supabase/tests/supabase_stubs.sql'), 'utf8'));
  for (const f of readdirSync(join(ROOT, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort()) await db.exec(readFileSync(join(ROOT, 'supabase/migrations', f), 'utf8'));

  // One connection, so each call waits its turn; whoever is watching hears about it once the change is in.
  let turn: Promise<unknown> = Promise.resolve();
  const watching = new Set<() => void>();
  const as = (who: string): Someone => ({
    rpc(fn, args = {}) {
      const call = turn.then(async () => {
        await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${who}', false),
          set_config('request.jwt.claims', json_build_object('sub', '${who}', 'aal', 'aal1')::text, false); set role authenticated;`);
        const keys = Object.keys(args);
        const { rows } = await db.query<any>(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k]));
        return rows[0].r;
      });
      turn = call.catch(() => {});
      return call.then((r) => { if (/announce|confirm|on_my_way|transfer/.test(fn)) watching.forEach((w) => w()); return r; });
    },
    watch(changed, connected) { watching.add(changed); connected(true); return () => { watching.delete(changed); }; },
  });

  const people = [...Array.from({ length: CARS }, (_, i) => [id(1, i), `family-${i}`]), ...Array.from({ length: STAFF }, (_, i) => [id(2, i), `staff-${i}`])];
  for (const [who, name] of people) {
    await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [who, `load-${name}@carline-load.test`, JSON.stringify({ first_name: name, last_name: 'Load' })]);
    await db.query('update profiles set school_role = $2 where id = $1', [who, name.startsWith('staff') ? 'staff' : 'parent']);
  }
  await db.query('update profiles set carline_duty = true where id = $1', [id(2, 0)]);
  for (let i = 0; i < CARS; i++) {
    await db.query(`insert into profiles (id, first_name, last_name, school_role, grade, managed) values ($1, $2, 'Load', 'student', $3, true)`, [id(3, i), `Child-${i}`, i % 13]);
    await db.query(`insert into guardians (guardian_id, student_id, relation) values ($1, $2, 'mother')`, [id(1, i), id(3, i)]);
  }
  school = { families: Array.from({ length: CARS }, (_, i) => ({ id: id(1, i), child: id(3, i), as: as(id(1, i)) })), staff: Array.from({ length: STAFF }, (_, i) => as(id(2, i))) };
  await school.staff[0].rpc('carline_open_now', { p_open: true });
});

test('the replayed afternoon is the same each time, busiest early, with the awkward moments in it', () => {
  const p = plan({ cars: 200, staff: 6 });
  assert.deepEqual(p, plan({ cars: 200, staff: 6 }));
  assert.equal(p.cars.length, 200);
  assert.ok(p.cars.every((c) => c.at >= 0 && c.at <= p.ms && c.by < 6 && c.also !== c.by));
  assert.ok(p.cars.filter((c) => c.at < p.ms / 3).length > 100);
  assert.equal(p.cars.filter((c) => c.also !== null).length, 20);
  assert.ok(p.drop && p.drop.to - p.drop.from === 45_000);
  assert.throws(() => plan({ cars: 2, staff: 1 }));
});

test('it never runs on a school\'s own project', () => {
  const live = readdirSync(join(ROOT, 'schools'), { withFileTypes: true }).filter((d) => d.isDirectory())
    .map((d) => JSON.parse(readFileSync(join(ROOT, 'schools', d.name, 'app.json'), 'utf8')).expo.extra.supabaseUrl).filter(Boolean) as string[];
  const hosts = live.map((u) => new URL(u).hostname);
  assert.ok(live.length >= 1);
  for (const u of live) { assert.match(refuse(u, hosts)!, /own project/); assert.match(refuse(`${u}/`, hosts)!, /own project/); }
  assert.ok(refuse(undefined, hosts)); assert.ok(refuse('staging', hosts));
  assert.equal(refuse('https://made-up-staging.supabase.co', hosts), null);
});

test('a whole dismissal on the real rules holds up', async () => {
  const p = plan({ cars: CARS, staff: STAFF, minutes: 15 });
  const r = await replay(school, p, 300);
  assert.deepEqual(judge(r, 60_000), []);
  assert.equal(r.truth.length, CARS);
  assert.ok(r.truth.every((x) => x.status === 'picked_up'));
  assert.ok(r.twice.length > 0 && r.twice.every((t) => t.ok === 1));
  assert.ok(r.handoff.refused && r.handoff.done);
  assert.deepEqual(r.boards, Array(STAFF).fill('same'));
  assert.ok(r.reconnect !== null);
  assert.match(times(r).join('\n'), /check in +\d+ [\s\S]*caught up after the Wi-Fi/);

  // The report catches what would be wrong.
  const broken = (change: Partial<Report>) => judge({ ...r, ...change }, 60_000).join(' ');
  assert.match(broken({ truth: [...r.truth, r.truth[0]] }), /2 times, not once/);
  assert.match(broken({ truth: r.truth.slice(1) }), /0 times, not once/);
  assert.match(broken({ truth: [{ ...r.truth[0], status: 'waiting' }, ...r.truth.slice(1)] }), /never marked picked up/);
  assert.match(broken({ twice: [{ child: 'x', ok: 2 }] }), /2 went through, not one/);
  assert.match(broken({ twice: [{ child: 'x', ok: 0 }] }), /0 went through, not one/);
  assert.match(broken({ boards: ['same', 'different', 'same'] }), /Board 2 doesn't match/);
  assert.match(broken({ reconnect: null }), /never caught up/);
  assert.match(broken({ wentBack: 1 }), /went back in line/);
  assert.match(broken({ handoff: { refused: false, done: true } }), /could still check in/);
  assert.match(broken({ calls: [{ what: 'check in', ms: 1, ok: false, error: 'timeout' }] }), /check in failed: timeout/);
  assert.match(judge({ ...r, seen: [{ what: 'arrived', ms: 9000 }] }).join(' '), /9\.0 s/);
});
