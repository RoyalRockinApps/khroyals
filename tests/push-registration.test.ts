/**
 * Whether this phone is registered for the school's pushes (src/comms/registration.ts). A registered phone leaves a critical
 * alert's ringing to the push, so it's only ready once the school has confirmed it for the account signed in now.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { FRESH_MS, RETRY_SECONDS, pushRegistration, type PushResult } from '../src/comms/registration';

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

/** A made-up phone. Each registration waits in `asks` for the school's answer. */
function device() {
  const d = { blocked: null as PushResult | null, token: 'phone', quiet: [] as boolean[], gone: [] as string[], clock: 0, drops: 0, drop: async () => {}, told: 0 };
  const asks: { token: string; ok: () => Promise<void>; fail: () => Promise<void> }[] = [];
  let timers: { fn: () => void; ms: number }[] = [];
  const reg = pushRegistration({
    blocked: async (o) => { d.quiet.push(!!o.quiet); return d.blocked; },
    issue: async () => d.token,
    register: (token) => new Promise<void>((yes, no) => {
      asks.push({ token, ok: () => { yes(); return settle(); }, fail: () => { no(new Error('no connection')); return settle(); } });
    }),
    unregister: async (token) => { d.gone.push(token); },
    drop: () => { d.drops++; return d.drop(); },
    why: (e) => (e as Error).message,
    now: () => d.clock,
    later: (fn, ms) => { const t = { fn, ms }; timers.push(t); return () => { timers = timers.filter((x) => x !== t); }; },
  });
  reg.subscribe(() => { d.told++; });
  return {
    d, reg, asks, due: () => timers.map((t) => t.ms / 1000),
    tick: async () => { const now = timers; timers = []; now.forEach((t) => t.fn()); await settle(); },
    enable: async () => { const r = reg.enable({ critical: true }); await settle(); return r; },
    start: () => { const r = reg.enable({ critical: true }); return settle().then(() => ({ r })); },
  };
}

test('ready only once the school has confirmed the phone', async () => {
  const x = device();
  const { r } = await x.start();
  assert.deepEqual([x.asks.length, x.reg.ready()], [1, false], 'asked, not answered');
  await x.asks[0].ok();
  assert.deepEqual([await r, x.reg.ready()], [{ state: 'on' }, true]);
});

test('a failed registration says why and is tried again, waiting longer each time', async () => {
  const x = device();
  const { r } = await x.start();
  await x.asks[0].fail();
  assert.deepEqual([await r, x.reg.ready(), x.reg.trouble()], [{ state: 'error', detail: 'no connection' }, false, 'no connection']);
  const waits: number[] = [];
  for (let i = 1; i <= RETRY_SECONDS.length + 1; i++) { waits.push(...x.due()); await x.tick(); await x.asks[i].fail(); }
  assert.deepEqual(waits, [...RETRY_SECONDS, RETRY_SECONDS.at(-1)]);
  assert.ok(Math.max(...waits) <= 60, 'back online, never more than a minute from the next try');
  assert.deepEqual(x.d.quiet.slice(1).filter((q) => !q), [], 'without asking the person anything');
  const told = x.d.told;
  await x.tick(); await x.asks.at(-1)!.ok();
  assert.deepEqual([x.reg.ready(), x.reg.trouble(), x.due()], [true, null, []]);
  assert.ok(x.d.told > told, 'screens hear about it');
});

test('a second try that gets no answer takes nothing back, whichever comes first', async () => {
  for (const okFirst of [true, false]) {
    const x = device();
    await x.start(); await x.start();
    if (okFirst) { await x.asks[0].ok(); await x.asks[1].fail(); } else { await x.asks[0].fail(); await x.asks[1].ok(); }
    assert.deepEqual([x.reg.ready(), x.reg.trouble(), x.due()], [true, null, []]);
  }
});

test('a new token counts only once the school has it', async () => {
  const x = device();
  await x.start(); await x.asks[0].ok();
  x.d.token = 'new';
  await x.start();
  assert.deepEqual([x.asks[1].token, x.reg.ready()], ['new', false]);
  await x.asks[1].ok();
  assert.equal(x.reg.ready(), true);
});

test('back in the app: a phone confirmed a while ago registers again, and stays ready meanwhile', async () => {
  const x = device();
  await x.start(); await x.asks[0].ok();
  x.reg.refresh(); await settle();
  assert.equal(x.asks.length, 1);
  x.d.clock = FRESH_MS;
  x.reg.refresh(); await settle();
  assert.deepEqual([x.asks.length, x.reg.ready()], [2, true]);
});

test('notifications turned off in the settings end it', async () => {
  const x = device();
  await x.start(); await x.asks[0].ok();
  x.d.blocked = { state: 'denied' };
  await x.reg.refresh();
  assert.deepEqual([x.reg.ready(), x.due()], [false, []], 'nothing to try again until they are back on');
  x.d.blocked = null;
  x.reg.refresh(); await settle(); await x.asks[1].ok();
  assert.equal(x.reg.ready(), true);
});

test('the school is told once when notifications are turned off, and again only after registering again', async () => {
  const x = device();
  x.d.blocked = { state: 'denied' };   // off since before the app started: the token isn't known here
  await x.enable(); await settle(); await x.reg.refresh(); await settle();
  assert.deepEqual([x.d.drops, x.asks.length, x.due()], [1, 0, []]);
  x.d.blocked = null;
  x.reg.refresh(); await settle(); await x.asks[0].ok();
  x.d.blocked = { state: 'denied' };
  await x.reg.refresh(); await settle();
  assert.deepEqual([x.d.drops, x.reg.ready()], [2, false]);
  // Phones that can't get pushes for another reason have nothing to take back.
  const y = device();
  y.d.blocked = { state: 'unsupported' };
  await y.enable(); await settle();
  assert.equal(y.d.drops, 0);
});

test('telling the school they are off is tried again until it answers', async () => {
  const x = device();
  x.d.blocked = { state: 'denied' };
  x.d.drop = async () => { throw new Error('no connection'); };
  await x.enable(); await settle();
  assert.deepEqual([x.d.drops, x.due()], [1, [RETRY_SECONDS[0]]]);
  x.d.drop = async () => {};
  await x.tick();
  assert.deepEqual([x.d.drops, x.due()], [2, []]);
});

test('turned on again before the school heard they were off: registered again, in case the late word undid it', async () => {
  const x = device();
  let answer = () => {};
  x.d.drop = () => new Promise<void>((yes) => { answer = yes; });
  x.d.blocked = { state: 'denied' };
  await x.enable();
  x.d.blocked = null;
  await x.start(); await x.asks[0].ok();
  assert.equal(x.reg.ready(), true);
  answer(); await settle();
  assert.deepEqual([x.asks.length, x.reg.ready()], [2, false], 'not sure any more');
  await x.asks[1].ok();
  assert.equal(x.reg.ready(), true);
  // The account left meanwhile: the late answer is nobody's.
  const y = device();
  y.d.drop = () => new Promise<void>((yes) => { answer = yes; });
  y.d.blocked = { state: 'denied' };
  await y.enable(); y.reg.leave(); answer(); await settle();
  assert.deepEqual([y.asks.length, y.due()], [0, []]);
  await y.enable();
  assert.equal(y.d.drops, 2, 'the next one is told for themselves');
});

test("when the account leaves, its answers don't count and nothing more is tried for it", async () => {
  const x = device();
  await x.start();
  x.reg.leave();
  await x.asks[0].ok();
  await x.reg.refresh();
  assert.deepEqual([x.reg.ready(), x.asks.length, x.due()], [false, 1, []]);
  // Failed, then left: the next try is called off.
  await x.start(); await x.asks[1].fail();
  assert.equal(x.due().length, 1);
  await x.reg.stop();
  assert.deepEqual([x.due(), x.d.gone, x.reg.trouble()], [[], ['phone'], null]);
});

test('a late registration of the last account has the next one registered again', async () => {
  for (const how of ['ok', 'fail'] as const) {
    const x = device();
    const { r } = await x.start();
    x.reg.leave();
    await x.start(); await x.asks[1].ok();
    await x.asks[0][how]();
    assert.deepEqual(await r, { state: 'error', detail: 'You signed out.' });
    assert.deepEqual([x.asks.length, x.reg.ready()], [3, false], 'not sure any more');
    await x.asks[2].ok();
    assert.equal(x.reg.ready(), true);
  }
});

test('the ring for an alert, the card and the whole app go by it', () => {
  const read = (f: string) => readFileSync(f, 'utf8');
  assert.equal(read('src/alerts/ping.ts').match(/if \(pushRegistered\(\)\) return;/g)?.length, 2);
  assert.match(read('src/alerts/EmergencyAlertsCard.tsx'), /useSyncExternalStore\(onPushChange, pushRegistered\)/);
  assert.match(read('app/_layout.tsx'), /useEffect\(\(\) => keepPushCurrent\(\), \[\]\)/);
  const files = ['app', 'src'].flatMap((dir) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => `${dir}/${f}`));
  assert.deepEqual(files.filter((f) => /\bgetExpoPushTokenAsync\b|[^n]registerPushToken\(/.test(read(f)) && !f.startsWith('src/api/')), ['src/comms/push.ts'], 'nothing registers the phone another way');
});
