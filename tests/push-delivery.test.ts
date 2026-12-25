import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkReceipts, deliver, type DeliveryStore, type Note, type PushResult, type ReceiptResult } from '../supabase/functions/send-push/delivery';

const note: Note = { id: 'notice', title: 'Alert', body: 'Test', data: { alertId: 'alert', level: 'critical' },
  push_claim_id: 'claim', push_remaining: ['a', 'b'] };
function fixture() {
  const checkpoints: { tokens: string[]; sent: number; error?: string; results: PushResult[] }[] = [];
  const releases: (string | undefined)[] = [], dead: string[][] = [];
  const store: DeliveryStore = {
    progress: async (_, tokens, sent, error, results) => { checkpoints.push({ tokens, sent, error, results }); return true; },
    release: async (_, error) => { releases.push(error); }, removeDead: async (tokens) => { dead.push(tokens); },
  };
  return { store, checkpoints, releases, dead };
}
test('HTTP errors, network failures and malformed tickets release the claim for retry', async () => {
  for (const request of [async () => new Response('', { status: 503 }), async () => { throw new Error('offline'); },
    async () => Response.json({ data: [] }), async () => new Response('invalid JSON')]) {
    const f = fixture();
    assert.equal(await deliver(note, f.store, request), 0);
    assert.equal(f.releases.length, 1);
    assert.ok(f.releases[0]);
    assert.deepEqual(f.checkpoints, []);
  }
});
test('partial acceptance checkpoints only processed devices and retries rejected tickets', async () => {
  const f = fixture();
  const request: typeof fetch = async (_, init) => {
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload[0].sound.critical, true);
    assert.equal(payload[0].channelId, 'emergency');
    assert.equal(payload[0].data.notificationId, note.id);
    assert.ok(init?.signal);
    return Response.json({ data: [{ status: 'ok' }, { status: 'error', details: { error: 'MessageRateExceeded' } }] });
  };
  assert.equal(await deliver(note, f.store, request), 1);
  assert.deepEqual(f.checkpoints[0].tokens, ['a']);
  assert.match(f.releases[0]!, /MessageRateExceeded/);
});
test('dead tokens are removed, and later batch failures preserve accepted checkpoints', async () => {
  const f = fixture(); let batch = 0;
  const request: typeof fetch = async () => {
    if (batch++) throw new Error('offline');
    return Response.json({ data: Array.from({ length: 100 }, (_, i) => i === 0
      ? { status: 'error', details: { error: 'DeviceNotRegistered' } } : { status: 'ok' }) });
  };
  assert.equal(await deliver({ ...note, push_remaining: Array.from({ length: 101 }, (_, i) => `t${i}`) }, f.store, request), 99);
  assert.equal(f.checkpoints[0].tokens.length, 100);
  assert.deepEqual(f.dead, [['t0']]);
  assert.equal(f.releases[0], 'offline');
});

test("each phone's ticket is kept to ask about later, and an outright refusal with its reason", async () => {
  const f = fixture();
  await deliver({ ...note, push_remaining: ['a', 'b', 'c', 'd'] }, f.store, async () => Response.json({ data: [
    { status: 'ok', id: 'ticket-a' }, { status: 'error', details: { error: 'DeviceNotRegistered' } },
    { status: 'error', message: 'ExponentPushToken[c] …', details: { error: 'InvalidCredentials' } }, { status: 'error', details: { error: 'MessageRateExceeded' } }] }));
  assert.deepEqual(f.checkpoints[0].results, [{ token: 'a', ticket: 'ticket-a', error: null }, { token: 'b', ticket: null, error: 'DeviceNotRegistered' },
    { token: 'c', ticket: null, error: 'InvalidCredentials' }], 'the one to try again is not settled yet');
  assert.deepEqual(f.checkpoints[0].tokens, ['a', 'b', 'c']);
});

test('receipts: what Apple or Google did is saved, one with no answer yet stays waiting, and no message is kept', async () => {
  const due = [['one', 'two', 'three', 'four'], ['five'], []], saved: ReceiptResult[][] = [], asked: string[][] = [];
  const store = { claim: async () => due.shift()!, save: async (r: ReceiptResult[]) => { saved.push(r); } };
  const answered = await checkReceipts(store, async (url, init) => {
    assert.match(String(url), /\/push\/getReceipts$/);
    assert.ok(init?.signal, 'never waits forever');
    asked.push(JSON.parse(String(init?.body)).ids);
    return Response.json({ data: asked.length === 1 ? { one: { status: 'ok' }, stranger: { status: 'ok' },
      two: { status: 'error', message: '"ExponentPushToken[secret]" is not registered', details: { error: 'DeviceNotRegistered' } }, three: { status: 'error' } } : {} });
  });
  assert.deepEqual(asked, [['one', 'two', 'three', 'four'], ['five']]);
  assert.deepEqual(saved, [[{ ticket: 'one', error: null }, { ticket: 'two', error: 'DeviceNotRegistered' }, { ticket: 'three', error: 'Rejected' }]]);
  assert.equal(answered, 3);
});

test('receipts that could not be read are an error, never an answer', async () => {
  for (const reply of [() => new Response('', { status: 503 }), () => Response.json({ errors: [{ code: 'X' }] }), () => Response.json({ data: [] }), () => new Response('x')]) {
    const store = { claim: async () => ['one'], save: async () => assert.fail('nothing to save') };
    await assert.rejects(checkReceipts(store, async () => reply()));
  }
  const store = { claim: async () => ['one'], save: async () => { throw new Error('not saved'); } };
  await assert.rejects(checkReceipts(store, async () => Response.json({ data: { one: { status: 'ok' } } })), /not saved/);
});

test('alert pushes name the channel the app creates', () => {
  const app = readFileSync(join(__dirname, '../src/alerts/loudness.ts'), 'utf8');
  assert.match(app, /EMERGENCY_CHANNEL = 'emergency'/);
  assert.match(app, /usage: Notifications\.AndroidAudioUsage\.ALARM/, 'rings at alarm volume, so silent mode does not mute it');
});
