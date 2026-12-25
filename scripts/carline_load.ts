#!/usr/bin/env -S npx tsx
/**
 * Replays a busy dismissal at the car line on a STAGING project, with made-up families, and says whether it held up: every
 * child in line once and picked up once, every board the same at the end, and how long things took. It covers what goes wrong at
 * a real one: two staff tapping Picked up on the same car at once, a pickup handed to another family that afternoon, and a
 * board losing the Wi-Fi in the middle. The boards run the app's own code for keeping up (src/carline/freshLine.ts).
 *
 *   SUPABASE_URL=… SUPABASE_PUBLISHABLE_KEY=… SUPABASE_SERVICE_ROLE_KEY=… npx tsx scripts/carline_load.ts --cars=150 --staff=8
 *
 * --minutes=15 (how long the peak lasts), --drop=45 (seconds without Wi-Fi), --remove (only takes the made-up people out; every
 * run does so at the end too). It refuses a school's own project. The keys come from the environment only. Its people are
 * load-…@carline-load.test, so nothing can reach a real person. tests/carline-load.test.ts replays it on a throwaway database.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { freshLine } from '../src/carline/freshLine';

// ---------------------------------------------------------------- what happens

export type Car = { family: number; at: number; onWay: number | null; wait: number; by: number; also: number | null };
export type Plan = { cars: Car[]; staff: number; ms: number; drop: { board: number; from: number; to: number } | null; handoff: { from: number; to: number } };

/** The afternoon, the same every time for the same numbers: most cars in the first third, each confirmed 20 to 90 seconds after it arrives. */
export function plan({ cars, staff, minutes = 15, dropSeconds = 45, seed = 1 }: { cars: number; staff: number; minutes?: number; dropSeconds?: number; seed?: number }): Plan {
  if (cars < 4 || staff < 2) throw new Error('At least 4 cars and 2 staff.');
  let x = seed;
  const random = () => { x = (x * 48271) % 2147483647; return x / 2147483647; };
  const ms = minutes * 60_000, drop = dropSeconds * 1000;
  return {
    staff, ms,
    cars: Array.from({ length: cars }, (_, family) => {
      const at = Math.round(ms * 0.8 * random() ** 1.6), by = Math.floor(random() * staff);
      return {
        family, at, by, wait: 20_000 + Math.round(random() * 70_000),
        onWay: random() < 0.5 ? Math.max(0, at - 180_000) : null,                                  // half say they're coming first
        also: family % 10 === 0 ? (by + 1 + Math.floor(random() * (staff - 1))) % staff : null,   // one in ten: two staff tap at once
      };
    }),
    drop: dropSeconds ? { board: 0, from: ms * 0.2, to: ms * 0.2 + drop } : null,
    handoff: { from: 1, to: 2 },   // family 1's child goes with family 2 today
  };
}

// ---------------------------------------------------------------- who it happens to

/** One signed-in person: calls the school's functions, and hears about changes to the line. */
export type Someone = {
  rpc(fn: string, args?: Record<string, unknown>): Promise<any>;
  watch(changed: () => void, connected: (on: boolean) => void): () => void;
};
export type School = { families: { id: string; child: string; as: Someone }[]; staff: Someone[] };

type Row = { id: string; studentId: string; status: 'waiting' | 'picked_up'; arrivedAt: string };
type Took = { what: string; ms: number; ok: boolean; error?: string };
export type Report = {
  calls: Took[]; seen: { what: 'arrived' | 'picked up'; ms: number }[]; reconnect: number | null; wentBack: number;
  boards: string[]; truth: Row[]; families: { child: string }[]; twice: { child: string; ok: number }[]; handoff: { refused: boolean; done: boolean };
};

/** `speed`: how much faster than real time (the tests); times in the report are the ones really taken. */
export async function replay(school: School, p: Plan, speed = 1): Promise<Report> {
  const t0 = Date.now();
  const until = (at: number) => new Promise<void>((ok) => { setTimeout(ok, Math.max(0, t0 + at / speed - Date.now())); });
  const calls: Took[] = [], seen: Report['seen'] = [], twice: Report['twice'] = [];
  let reconnect: number | null = null, wentBack = 0;
  const did = async (what: string, who: Someone, fn: string, args?: Record<string, unknown>) => {
    const from = Date.now();
    try { const r = await who.rpc(fn, args); calls.push({ what, ms: Date.now() - from, ok: true }); return { ok: true as const, r }; } catch (e: any) {
      calls.push({ what, ms: Date.now() - from, ok: false, error: e?.message ?? String(e) });
      return { ok: false as const, error: String(e?.message ?? e) };
    }
  };

  // The boards: each keeps up as the app's does, and notes when it first shows what just happened.
  const news = new Map<string, number>();   // "child waiting" → when the school said yes
  const boards = school.staff.map((who, i) => {
    const line = freshLine<{ rows: Row[] }>({ account: () => String(i), empty: { rows: [] }, load: async () => {
      const r = await did('board', who, 'carline_board');
      if (!r.ok) throw new Error(r.error);
      return { rows: r.r as Row[] };
    } });
    const shown = new Map<string, Row['status']>();
    line.subscribe(() => {
      for (const r of line.state().data?.rows ?? []) {
        if (shown.get(r.id) === r.status) continue;
        if (shown.get(r.id) === 'picked_up') wentBack++;
        shown.set(r.id, r.status);
        const at = news.get(`${r.studentId} ${r.status}`);
        if (at !== undefined) seen.push({ what: r.status === 'waiting' ? 'arrived' : 'picked up', ms: Math.max(0, Date.now() - at) });
      }
    });
    let debounce: ReturnType<typeof setTimeout> | undefined, stop: (() => void) | null = null;
    const changed = () => { clearTimeout(debounce); debounce = setTimeout(line.refresh, 150 / speed); };   // as src/api/realtime.ts
    const start = () => { stop ??= who.watch(changed, (on) => { line.connection(on); if (on) changed(); }); };
    const end = () => { stop?.(); stop = null; clearTimeout(debounce); };
    line.run(true);
    line.refresh();
    start();
    return { line, start, end, close: () => { end(); line.run(false); } };
  });

  const spot = await school.staff[0].rpc('carline_config') as { latitude: number; longitude: number };
  const here = { p_lat: spot.latitude, p_lng: spot.longitude, p_accuracy: 10 };
  const handoff = { refused: false, done: false };
  const f = school.families, away = f[p.handoff.from], taker = f[p.handoff.to];
  const ask = await did('hand off', away.as, 'pickup_transfer', { p_students: [away.child], p_to: taker.id });
  if (ask.ok) await did('hand off', taker.as, 'pickup_transfer_answer', { p_request: ask.r, p_accept: true });

  const confirm = async (car: Car, child: string) => {
    await until(car.at + car.wait);
    const board = await did('board', school.staff[car.by], 'carline_board');
    const row = board.ok && (board.r as Row[]).find((r) => r.studentId === child && r.status === 'waiting');
    if (!row) return;   // judged at the end: this child was never in line
    const taps = [car.by, ...(car.also === null ? [] : [car.also])].map((s) => did(car.also === null ? 'picked up' : 'picked up, two at once', school.staff[s], 'carline_confirm', { p_pickup: row.id }));
    const said = await Promise.all(taps);
    if (said.some((x) => x.ok)) news.set(`${child} picked_up`, Date.now());
    if (car.also !== null) twice.push({ child, ok: said.filter((x) => x.ok).length });
  };
  const drive = async (car: Car) => {
    const who = f[car.family];
    if (car.onWay !== null) { await until(car.onWay); await did('on my way', who.as, 'carline_on_my_way', { p_students: null, p_eta: new Date(Date.now() + 180_000).toISOString(), p_source: 'estimate' }); }
    await until(car.at);
    // The parent who handed their child over comes anyway: the school turns them away, and the other family has the child.
    if (car.family === p.handoff.from) { handoff.refused = !(await did('check in, handed off', who.as, 'carline_announce', { p_students: [who.child], ...here })).ok; return; }
    const kids = car.family === p.handoff.to ? [who.child, away.child] : [who.child];
    const r = await did('check in', who.as, 'carline_announce', { p_students: null, ...here });
    if (!r.ok) return;
    for (const k of kids) news.set(`${k} waiting`, Date.now());
    if (car.family === p.handoff.to) handoff.done = true;
    await Promise.all(kids.map((k) => confirm(car, k)));
  };
  const wifi = async () => {
    if (!p.drop) return;
    const b = boards[p.drop.board];
    await until(p.drop.from); b.end(); b.line.connection(false);
    await until(p.drop.to);
    const from = Date.now(), look = b.line.state().checkedAt ?? 0;
    b.start();
    await new Promise<void>((ok) => {
      const done = () => { const s = b.line.state(); if (s.connected && !s.failed && (s.checkedAt ?? 0) >= from && (s.checkedAt ?? 0) > look) { off(); clearTimeout(give); reconnect = Date.now() - from; ok(); } };
      const off = b.line.subscribe(done), give = setTimeout(() => { off(); ok(); }, 60_000);
    });
  };
  await Promise.all([...p.cars.map(drive), wifi()]);

  // Everyone has gone: what the school says, and what each board shows a moment later by itself.
  await new Promise((ok) => { setTimeout(ok, Math.max(400, 5000 / speed)); });
  const truth = (await school.staff[0].rpc('carline_board')) as Row[];
  const say = (rows: Row[]) => rows.map((r) => `${r.id} ${r.status}`).sort().join('\n');
  const shows = boards.map((b) => say(b.line.state().data?.rows ?? []));
  boards.forEach((b) => b.close());
  const mine = new Set(f.map((x) => x.child));
  return { calls, seen, reconnect, wentBack, twice, handoff, families: f.map((x) => ({ child: x.child })), truth: truth.filter((r) => mine.has(r.studentId)), boards: shows.map((s) => (s === say(truth) ? 'same' : 'different')) };
}

// ---------------------------------------------------------------- did it hold up

const rank = (list: number[], q: number) => (list.length ? [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))] : null);

/** What went wrong, in words; empty when it held up. `slow`: the longest a change may take to reach the boards, for 95 in 100. */
export function judge(r: Report, slow = 5000): string[] {
  const bad: string[] = [];
  for (const { child } of r.families) {
    const rows = r.truth.filter((x) => x.studentId === child);
    if (rows.length !== 1) bad.push(`${child} is in the line ${rows.length} times, not once.`);
    else if (rows[0].status !== 'picked_up') bad.push(`${child} was never marked picked up.`);
  }
  for (const t of r.twice) if (t.ok !== 1) bad.push(`Two staff tapped Picked up on ${t.child} at once and ${t.ok} went through, not one.`);
  if (!r.handoff.refused) bad.push('A parent who handed their pickup to someone else could still check in.');
  if (!r.handoff.done) bad.push('The person a pickup was handed to could not check in.');
  if (r.wentBack) bad.push(`A picked-up child went back in line on a board ${r.wentBack} times.`);
  r.boards.forEach((b, i) => { if (b !== 'same') bad.push(`Board ${i + 1} doesn't match the school at the end.`); });
  if (r.reconnect === null) bad.push('The board that lost the Wi-Fi never caught up.');
  // Only these are meant to be refused.
  for (const c of r.calls) if (!c.ok && c.what !== 'check in, handed off' && !(c.what === 'picked up, two at once' && /isn't waiting/.test(c.error ?? ''))) bad.push(`${c.what} failed: ${c.error}`);
  const late = rank(r.seen.map((s) => s.ms), 0.95);
  if (late === null || late > slow) bad.push(`Changes took ${late === null ? 'forever' : `${(late / 1000).toFixed(1)} s`} to reach the boards (95 in 100), more than ${slow / 1000} s.`);
  return bad;
}

/** The times, a line each: how many, the usual one, 95 in 100, and the longest. */
export function times(r: Report): string[] {
  const line = (what: string, ms: number[]) => `${what.padEnd(26)} ${String(ms.length).padStart(5)}  usual ${rank(ms, 0.5)} ms  95% ${rank(ms, 0.95)} ms  longest ${Math.max(...ms)} ms`;
  const kinds = [...new Set(r.calls.map((c) => c.what))].sort();
  return [...kinds.map((k) => line(k, r.calls.filter((c) => c.what === k).map((c) => c.ms))),
    ...(['arrived', 'picked up'] as const).filter((w) => r.seen.some((s) => s.what === w)).map((w) => line(`boards show "${w}"`, r.seen.filter((s) => s.what === w).map((s) => s.ms))),
    `caught up after the Wi-Fi  ${r.reconnect === null ? 'never' : `${r.reconnect} ms`}`];
}

// ---------------------------------------------------------------- the staging project

const DOMAIN = '@carline-load.test';

/** Never a school's own project. */
export function refuse(url: string | undefined, live: string[]): string | null {
  if (!url) return 'Set SUPABASE_URL to the staging project.';
  let host: string;
  try { host = new URL(url).hostname; } catch { return 'SUPABASE_URL isn\'t a web address.'; }
  return live.includes(host) ? 'That is a school\'s own project. This only ever runs on staging.' : null;
}

async function main() {
  const arg = (name: string, or: number) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? or);
  const schools = join(__dirname, '../schools');
  const live = readdirSync(schools, { withFileTypes: true }).filter((d) => d.isDirectory())
    .map((d) => JSON.parse(readFileSync(join(schools, d.name, 'app.json'), 'utf8')).expo.extra.supabaseUrl).filter(Boolean).map((u: string) => new URL(u).hostname);
  const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key, SUPABASE_SERVICE_ROLE_KEY: service } = process.env;
  const no = refuse(url, live) ?? (!key || !service ? 'Set SUPABASE_PUBLISHABLE_KEY and SUPABASE_SERVICE_ROLE_KEY for the staging project.' : null);
  if (no) { console.error(no); process.exit(1); }
  const admin = createClient(url!, service!, { auth: { persistSession: false } });
  const must = async <T>(q: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> => { const { data, error } = await q; if (error) throw new Error(error.message); return data; };

  /** Takes every made-up person of this script out, children first. */
  const remove = async () => {
    const people: string[] = [];
    for (let page = 1; ; page++) {
      const { users } = await must(admin.auth.admin.listUsers({ page, perPage: 1000 }) as any) as { users: { id: string; email?: string }[] };
      people.push(...users.filter((u) => u.email?.endsWith(DOMAIN)).map((u) => u.id));
      if (users.length < 1000) break;
    }
    await must(admin.from('profiles').delete().eq('managed', true).eq('last_name', 'Carline-Load') as any);
    for (const id of people) await must(admin.auth.admin.deleteUser(id) as any);
    return people.length;
  };
  if (process.argv.includes('--remove')) { console.log(`Took out ${await remove()} made-up people.`); return; }

  const p = plan({ cars: arg('cars', 120), staff: arg('staff', 6), minutes: arg('minutes', 15), dropSeconds: arg('drop', 45) });
  const clients: SupabaseClient[] = [];
  const join_ = async (n: string, role: string, more: object = {}): Promise<{ id: string; as: Someone }> => {
    const email = `load-${n}${DOMAIN}`, password = randomUUID();
    const { user } = await must(admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { first_name: n, last_name: 'Carline-Load' } }) as any) as { user: { id: string } };
    await must(admin.from('profiles').update({ school_role: role, ...more }).eq('id', user.id) as any);
    const c = createClient(url!, key!, { auth: { persistSession: false } });
    for (let tries = 0; ; tries++) {   // Supabase lets in only so many sign-ins a minute
      const { error } = await c.auth.signInWithPassword({ email, password });
      if (!error) break;
      if (error.status !== 429 || tries > 60) throw new Error(`${n} couldn't sign in: ${error.message}`);
      await new Promise((ok) => { setTimeout(ok, 5000); });
    }
    clients.push(c);
    return { id: user.id, as: {
      rpc: async (fn, args) => must(c.rpc(fn, args) as any),
      watch(changed, connected) {
        let ch = c.channel(`carline-load-${randomUUID()}`);
        for (const table of ['carline_pickups', 'pickup_transfers', 'carline_on_way']) ch = ch.on('postgres_changes', { event: '*', schema: 'public', table }, changed);
        ch.subscribe((s) => connected(s === 'SUBSCRIBED'));
        return () => { c.removeChannel(ch); };
      },
    } };
  };

  let failed = true;
  try {
    await remove();
    console.log(`Setting up ${p.cars.length} families and ${p.staff} staff…`);
    const staff: Someone[] = [];
    for (let i = 0; i < p.staff; i++) staff.push((await join_(`staff-${i}`, 'staff', i ? {} : { carline_duty: true })).as);
    const families: School['families'] = [];
    for (let i = 0; i < p.cars.length; i++) {
      const { id, as } = await join_(`family-${i}`, 'parent'), child = randomUUID();
      await must(admin.from('profiles').insert({ id: child, first_name: `Child-${i}`, last_name: 'Carline-Load', school_role: 'student', grade: i % 13, managed: true }) as any);
      await must(admin.from('guardians').insert({ guardian_id: id, student_id: child, relation: 'mother' }) as any);
      families.push({ id, child, as });
    }
    await staff[0].rpc('carline_open_now', { p_open: true });
    console.log(`Replaying ${p.ms / 60_000} minutes…`);
    const r = await replay({ families, staff }, p);
    await staff[0].rpc('carline_open_now', { p_open: false });
    console.log(times(r).join('\n'));
    const bad = judge(r);
    failed = bad.length > 0;
    console.log(failed ? `\nIt didn't hold up:\n- ${[...new Set(bad)].slice(0, 40).join('\n- ')}` : '\nIt held up: every child in line once and picked up once, and every board the same.');
  } finally {
    await Promise.all(clients.map((c) => c.removeAllChannels().catch(() => {})));
    console.log(`Took out ${await remove()} made-up people.`);
  }
  process.exit(failed ? 1 : 0);
}

if (require.main === module) main().catch((e) => { console.error(e?.message ?? e); process.exit(1); });
