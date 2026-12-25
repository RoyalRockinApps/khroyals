const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./support/fixture.cjs');
const { deliver } = require('../supabase/functions/send-push/delivery.ts');
const { addLocal, cancelLocalEntry, shownLocal, notificationHref } = require('../src/comms/inbox.ts');

const accepted = { status: 'ok', id: 'ticket-example' };
const failure = error => ({ status: 'error', details: { error } });
async function push(count, { reply, lease = true, data = {} } = {}) {
  const tokens = Array.from({ length: count }, (_, i) => 'device-' + i);
  const note = { id: 'notice', title: 'Example', body: 'Fixture', data,
    push_claim_id: 'claim', push_remaining: tokens };
  const batches = [], progress = [], dead = [], releases = [];
  const sent = await deliver(note, {
    progress: async (n, ...args) => { progress.push(args); return lease; },
    release: async (n, error) => { releases.push(error); },
    removeDead: async ids => { dead.push(...ids); },
  }, async (url, init) => {
    const batch = JSON.parse(init.body);
    batches.push(batch);
    return reply ? reply(batch, batches.length) : Response.json({ data: batch.map(() => accepted) });
  });
  return { sent, tokens, batches, progress, dead, releases };
}
for (const count of [0, 1, 99, 100, 101, 201]) {
  test('Dispatch ' + count + ' recipients in bounded batches with one checkpoint per batch', async () => {
    const { sent, tokens, batches, progress, releases } = await push(count);
    assert.equal(sent, count);
    assert.equal(batches.length, Math.ceil(count / 100));
    assert.ok(batches.every(b => b.length > 0 && b.length <= 100));
    assert.deepEqual(batches.flat().map(m => m.to), tokens);
    assert.equal(progress.length, batches.length);
    assert.deepEqual(progress.flatMap(p => p[0]), tokens);
    assert.deepEqual(releases, [undefined]);
  });
}
test('An emergency uses its alert channel and the normal message does not inherit its settings', async () => {
  const critical = await push(1, { data: { alertId: 'exercise', level: 'critical' } });
  const urgent = critical.batches[0][0];
  assert.equal(urgent.channelId, 'emergency');
  assert.equal(urgent.sound.critical, true);
  assert.equal(urgent.priority, 'high');
  assert.equal(urgent.data.notificationId, 'notice');
  const normal = (await push(1)).batches[0][0];
  assert.equal(normal.channelId, 'default');
  assert.equal(normal.interruptionLevel, undefined);
  assert.equal(normal.sound, 'default');
});
test('Only transient rejections stay queued, and only unregistered tokens are removed', async () => {
  const result = await push(4, { reply: () => Response.json({ data: [
    accepted, failure('DeviceNotRegistered'), failure('MessageRateExceeded'), failure('MessageTooBig'),
  ] }) });
  assert.equal(result.sent, 1);
  assert.deepEqual(result.dead, ['device-1']);
  assert.deepEqual(result.progress.map(p => p.slice(0, 3)), [[['device-0', 'device-1', 'device-3'], 1, 'MessageTooBig']]);
  assert.deepEqual(result.releases, ['MessageRateExceeded']);
});
test('A lost lease stops dispatch before another batch or cleanup', async () => {
  const result = await push(110, { lease: false });
  assert.equal(result.batches.length, 1);
  assert.equal(result.sent, 0);
  assert.deepEqual(result.releases, []);
});
test('An interrupted second batch retains the checkpoint for the first hundred', async () => {
  const result = await push(201, { reply: (batch, n) => {
    if (n === 2) throw Error('Offline');
    return Response.json({ data: batch.map(() => accepted) });
  } });
  assert.equal(result.sent, 100);
  assert.equal(result.progress.length, 1);
  assert.deepEqual(result.releases, ['Offline']);
  assert.equal(result.batches.length, 2);
});
for (const [name, reply, reason] of [
  ['short ticket list', () => Response.json({ data: [accepted] }), /invalid ticket/],
  ['unknown ticket state', () => Response.json({ data: [accepted, { status: 'maybe' }] }), /invalid ticket/],
  ['provider outage', () => new Response(null, { status: 503 }), /503/],
]) {
  test('Recipients stay unconfirmed after ' + name, async () => {
    const result = await push(2, { reply });
    assert.equal(result.sent, 0);
    assert.deepEqual(result.progress, []);
    assert.match(result.releases[0], reason);
  });
}

/** Runs the mail worker on one queued message. `response`: a status, or what the provider does on each try. */
async function mail({ claimError, completionError, response = 200, configured = true, waiting = 1 } = {}) {
  const requests = [], done = [], waits = [];
  let handler, claims = 0;
  const message = { id: 'one', to_email: 'parent@example.test', sender: 'school@example.test', claim: 'claim-one',
    subject: 'Exercise', body: 'Group <A> & "B"\nNew line\n\nNext paragraph' };
  const db = { async rpc(name, args) {
    if (name === 'email_claim') return { data: claims++ < waiting ? [message] : [], error: claimError };
    assert.equal(name, 'email_done');
    done.push(args);
    return { data: true, error: completionError };
  } };
  fixture('supabase/functions/send-email/index.ts', {
    'npm:@supabase/supabase-js@2.118.0': { createClient: () => db },
  }, {
    Deno: { env: { get: () => configured ? 'fixture' : undefined }, serve: fn => { handler = fn; } },
    setTimeout: (fn, ms) => { waits.push(ms); fn(); }, console: { error() {} },
    fetch: async (url, init) => {
      requests.push({ ...JSON.parse(init.body), key: init.headers['Idempotency-Key'], limited: !!init.signal });
      if (typeof response === 'function') return response(requests.length);
      return new Response('Example response', { status: response });
    },
  });
  const result = await handler();
  return { status: result.status, body: await result.json(), requests, done, message, claims, waits };
}
test('Mail escapes HTML, preserves plain text and marks the claimed message complete', async () => {
  const { requests, message, done, body } = await mail();
  assert.deepEqual(body, { claimed: 1, sent: 1 });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].to, [message.to_email]);
  assert.equal(requests[0].text, message.body);
  assert.match(requests[0].html, /&lt;A&gt; &amp; &quot;B&quot;<br>New line<\/p><p/);
  assert.deepEqual(done, [{ p_id: 'one', p_error: null, p_claim: 'claim-one', p_final: false }]);
});
test('Every try of an email carries the same message ID and a time limit', async () => {
  const { requests } = await mail({ waiting: 3 });
  assert.deepEqual(requests.map(r => [r.key, r.limited]), Array(3).fill(['one', true]));
});
test('A failed claim stops before any email is sent', async () => {
  const result = await mail({ claimError: { message: 'Queue busy' } });
  assert.equal(result.status, 500);
  assert.deepEqual(result.requests, []);
  assert.deepEqual(result.done, []);
});
test('A missing email provider setting records a delivery problem without using a provider', async () => {
  const result = await mail({ configured: false });
  assert.equal(result.requests.length, 0);
  assert.equal(result.body.sent, 0);
  assert.match(result.done[0].p_error, /not set/i);
  assert.equal(result.done[0].p_final, false);
});
test('A provider outage is recorded against the exact email', async () => {
  const result = await mail({ response: 503 });
  assert.equal(result.body.sent, 0);
  assert.equal(result.done[0].p_id, 'one');
  assert.match(result.done[0].p_error, /503/);
});
for (const [name, response, final] of [
  ['A lost connection', () => { throw new Error('socket hang up'); }, false],
  ['A refused key', () => new Response('{"name":"restricted_api_key"}', { status: 401 }), false],
  ['A used-up allowance', () => new Response('{"name":"daily_quota_exceeded"}', { status: 429 }), false],
  ['A try still running elsewhere', () => new Response('{"name":"concurrent_idempotent_requests"}', { status: 409 }), false],
  ['A wrong sender setting', () => new Response('{"message":"Invalid `from` field."}', { status: 422 }), false],
  ['An address that cannot exist', () => new Response('{"message":"Invalid `to` field."}', { status: 422 }), true],
]) {
  test(name + (final ? ' is not tried again' : ' is left to be tried again'), async () => {
    const result = await mail({ response });
    assert.equal(result.requests.length, 1);
    assert.equal(result.body.sent, 0);
    assert.ok(result.done[0].p_error);
    assert.equal(result.done[0].p_final, final);
  });
}
test('Too many a second waits as long as the provider asks, once, then sends', async () => {
  const slow = () => new Response('{"name":"rate_limit_exceeded"}', { status: 429, headers: { 'retry-after': '2' } });
  const ok = await mail({ response: n => n === 1 ? slow() : new Response('{}') });
  assert.deepEqual([ok.body.sent, ok.waits, ok.requests.length], [1, [2000], 2]);
  const busy = await mail({ response: slow });
  assert.deepEqual([busy.body.sent, busy.requests.length, busy.done[0].p_final], [0, 2, false]);
});
test('An email an earlier try already delivered counts as sent', async () => {
  const result = await mail({ response: () => new Response('{"name":"invalid_idempotent_request"}', { status: 409 }) });
  assert.deepEqual([result.body.sent, result.done[0].p_error], [1, null]);
});
test('[R11c] A failed email completion write must surface an error after provider acceptance', async () => {
  const result = await mail({ completionError: { message: 'Write failed' }, waiting: 5 });
  assert.equal(result.requests.length, 1, 'and stops, since the next would be lost the same way');
  assert.equal(result.done.length, 1);
  assert.equal(result.status, 500);
  assert.equal(result.body.unsaved, 1);
});

test('Rescheduling and cancelling a reminder retain its earlier delivered entry', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  const n = offset => ({ key: String(offset), notificationId: 'daily', showAt: new Date(now + offset).toISOString() });
  const list = addLocal([n(-1), n(4000)], n(9000), now);
  assert.deepEqual(list, [n(9000), n(-1)]);
  assert.deepEqual(shownLocal(list, now), [n(-1)]);
  assert.deepEqual(cancelLocalEntry(list, 'daily', now), [n(-1)]);
});
test('Alert destination takes precedence and irrelevant notice data opens no route', () => {
  assert.equal(notificationHref({ carline: true, alertId: 'example' }), '/alerts');
  assert.equal(notificationHref({ carline: true }), '/carline');
  assert.equal(notificationHref({ unrelated: true }), null);
});
