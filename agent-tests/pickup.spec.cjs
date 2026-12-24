const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./support/fixture.cjs');
const { regression } = require('./support/check.cjs');
const board = require('../src/carline/board.ts');
const trip = require('../src/carline/onTheWay.ts');

// Real subscriptions and debounce logic with a manually advanced timer.
function pickup(role = 'parent', ids = ['linked']) {
  const calls = [], removed = [], pending = new Map(), listeners = new Map();
  const directory = new Map();
  let status, handle = 0;
  const channel = {
    on(type, filter, callback) {
      assert.equal(type, 'postgres_changes');
      listeners.set(filter.table, callback);
      return this;
    },
    subscribe(fn) { status = fn; },
  };
  const db = {
    channel: () => channel, removeChannel: ch => removed.push(ch),
    from(table) {
      assert.equal(table, role === 'family' ? 'family_pickups' : 'guardians');
      return { select: () => ({ eq(field, id) {
        assert.equal(field, role === 'family' ? 'family_id' : 'guardian_id');
        assert.equal(id, 'adult');
        return ids.map(student_id => ({ student_id }));
      } }) };
    },
  };
  const client = {
    live: true, sb: () => db, run: async result => result,
    rpc: async (name, args) => {
      calls.push([name, args]);
      return name === 'my_pickup_children' ? ids : [];
    },
  };
  const realtime = fixture('src/api/realtime.ts', { './client': client }, {
    setTimeout(fn) { pending.set(++handle, fn); return handle; },
    clearTimeout(id) { pending.delete(id); },
  });
  const imports = {
    './client': client, './session': { current: role ? { id: 'adult', schoolRole: role } : null, directory },
    './realtime': realtime, './mappers': {}, './schemas': {}, './validation': {},
  };
  return {
    ...fixture('src/api/carline.ts', imports), ...fixture('src/api/pickup.ts', imports),
    ...fixture('src/api/alerts.ts', imports), calls, removed, directory,
    load: id => directory.set(id, { id, schoolRole: 'student' }),
    emit: table => listeners.get(table)(), status: s => status(s),
    flush() { const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(fn => fn()); },
  };
}

for (const role of ['parent', 'family']) {
  test(role + ' sees only linked children even if an unrelated profile is cached', async () => {
    const p = pickup(role);
    p.load('linked');
    p.load('unrelated');
    for (const get of [p.myChildren, p.myPickupChildren]) {
      assert.deepEqual((await get()).map(c => c.id), ['linked']);
    }
  });
}
test('A signed-out screen ignores a warm directory and makes no pickup call', async () => {
  const p = pickup(null);
  p.load('linked');
  assert.deepEqual(await p.myChildren(), []);
  assert.deepEqual(await p.myPickupChildren(), []);
  assert.deepEqual(p.calls, []);
});

for (const [suffix, fn] of [['a', 'myChildren'], ['b', 'myPickupChildren']]) {
  regression('R7' + suffix, fn + ' resolves a valid link on cold start', ['linked'], [], async () => {
    const p = pickup();
    const initial = await p[fn]();
    p.load('linked');
    assert.deepEqual((await p[fn]()).map(c => c.id), ['linked']);
    return initial.map(c => c.id);
  });
}
regression('R7c', 'A partial directory must not silently omit a linked sibling',
  ['first', 'second'], ['first'], async () => {
    const p = pickup('parent', ['first', 'second']);
    p.load('first');
    const initial = await p.myPickupChildren();
    p.load('second');
    assert.equal((await p.myPickupChildren()).length, 2);
    return initial.map(c => c.id).sort();
  });

test('Arrival time shares an ETA and transport source without sending route or coordinates', async () => {
  const p = pickup();
  const eta = '2026-12-14T20:30:00Z';
  await p.carlineOnMyWay(['linked'], eta, 'estimate');
  await p.carlineOnMyWayCancel(['linked']);
  assert.deepEqual(p.calls, [
    ['carline_on_my_way', { p_students: ['linked'], p_eta: eta, p_source: 'estimate', p_vehicle: null }],
    ['carline_on_my_way_cancel', { p_students: ['linked'] }],
  ]);
});
test('A burst of changes triggers one refresh and cleanup cancels a pending refresh', () => {
  const p = pickup();
  let refreshes = 0;
  const close = p.subscribeCarline(() => refreshes++);
  for (const table of ['carline_pickups', 'pickup_transfers', 'carline_on_way']) p.emit(table);
  assert.equal(refreshes, 0);
  p.flush();
  assert.equal(refreshes, 1);
  p.emit('carline_pickups');
  close();
  p.flush();
  assert.equal(refreshes, 1);
  assert.equal(p.removed.length, 1);
});
function reconnect(method) {
  const p = pickup();
  let reads = 0;
  const close = p[method](() => reads++);
  p.status('SUBSCRIBED');
  p.flush();
  reads = 0;
  p.status('CHANNEL_ERROR');
  p.status('SUBSCRIBED');
  p.flush();
  close();
  return reads;
}
for (const [name, method] of [['Alerts refresh', 'subscribeAlerts'], ['[R8] The car line refreshes', 'subscribeCarline']]) {
  test(name + ' once on reconnect without waiting for another row', () => {
    assert.equal(reconnect(method), 1);
  });
}
test('The car line is told when live updates stop and start, and nothing once it is closed', () => {
  const p = pickup(), heard = [];
  const close = p.subscribeCarline(() => {}, up => heard.push(up));
  for (const status of ['SUBSCRIBED', 'CHANNEL_ERROR', 'TIMED_OUT', 'SUBSCRIBED']) p.status(status);
  close();
  p.status('CLOSED');
  assert.deepEqual(heard, [true, false, false, true]);
});

const now = Date.parse('2026-12-14T20:30:00Z');
const at = minutes => new Date(now + minutes * 60000).toISOString();
test('ETA list expires old trips at thirty minutes and sorts the remainder by time', () => {
  const rows = [9, -30, 0, -29, 20].map(offset => ({ offset, eta: at(offset) }));
  assert.deepEqual(trip.comingOrder(rows, now).map(r => r.offset), [-29, 0, 9, 20]);
  assert.equal(trip.minutesUntil(at(-1), now), 0);
});
test('Early check-in opens exactly one hour before the pickup window', () => {
  const early = minutes => trip.canSayOnTheWay({ state: 'early', opensAt: at(minutes) }, now);
  assert.equal(early(61), false);
  assert.equal(early(60), true);
  assert.equal(trip.canSayOnTheWay({ state: 'closed' }, now), false);
});
test('The staff board preserves arrival order and newest completions, without repeating the fanfare', () => {
  const row = (id, start, end) => ({ id, arrivedAt: at(start), status: end == null ? 'waiting' : 'picked_up',
    pickedUpAt: end == null ? null : at(end) });
  const all = [row('new', 2), row('done', -5, -4), row('first', 1), row('recent', -3, -2)];
  const ids = rows => rows.map(r => r.id);
  const { waiting, done } = board.boardOrder(all);
  assert.deepEqual(ids(waiting), ['first', 'new']);
  assert.deepEqual(ids(done), ['recent', 'done']);
  assert.deepEqual(board.newArrivals(null, all), []);
  assert.deepEqual(ids(board.newArrivals(new Set(['first']), all)), ['new']);
});
