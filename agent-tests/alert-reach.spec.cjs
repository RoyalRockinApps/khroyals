// What the send screen (app/alerts/new.tsx) tells the sender of a critical alert, with a made-up school server.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { create } = require('react-test-renderer');
const { fixture } = require('./support/fixture.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const settled = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };

/** The send screen, opened by someone who may send. `count()`: the server's answer to how many phones are set up. */
async function screen(t, { count, send = async () => ({}), os = 'ios' }) {
  const s = { asked: [], shown: [], sent: 0, went: [], timers: [], front: new Set(), counts: 0 };
  const confirm = text => { s.asked.push(text); return true; };
  const native = {
    Platform: { OS: os }, Pressable: 'pressable', ScrollView: 'scroll', Text: 'text', View: 'view',
    // In a browser, React Native's Alert does nothing at all.
    Alert: { alert: (title, text, buttons) => { if (os === 'web') return; if (buttons) { s.asked.push(text); s.go = buttons.at(-1).onPress; } else s.shown.push(`${title}: ${text}`); } },
    AppState: { addEventListener: (_, fn) => { s.front.add(fn); return { remove: () => s.front.delete(fn) }; } },
  };
  const later = {
    setTimeout: (fn, ms) => { const x = { fn, ms }; s.timers.push(x); return x; }, clearTimeout: x => { s.timers = s.timers.filter(y => y !== x); },
    globalThis: { confirm },
  };
  const errors = require('../src/api/errors.ts');
  const { default: Screen } = fixture('app/alerts/new.tsx', {
    react: React, 'react-native': native, 'expo-router': { Stack: { Screen: 'header' }, router: { replace: to => s.went.push(to), back() {} } },
    '@expo/vector-icons': { Ionicons: 'icon', MaterialCommunityIcons: 'icon' },
    '../../src/api/connect': {
      alertReach: async () => { s.counts++; return count(s.counts); }, isSchoolStaff: () => true, session: async () => ({ id: 'me' }),
      myAccess: async () => ({ permissions: ['alerts.send'] }), sendCriticalAlert: async () => { s.sent++; return send(); }, ...errors,
    },
    '../../src/alerts/kinds': require('../src/alerts/kinds.ts'), '../../src/alerts/reach': require('../src/alerts/reach.ts'),
    '../../src/comms/mfa': { needsCodeFor: () => false }, '../../src/comms/MfaGate': {},
    '../../src/ui': { C: {}, s: {}, Button: 'button', Card: 'card', Field: 'field', Loading: 'loading', P: 'p' },
  }, later);
  let root;
  await React.act(async () => { root = create(React.createElement(Screen)); await settled(); });
  const close = () => React.act(async () => root.unmount());
  t.after(close);
  const says = () => root.root.findAll(e => typeof e.type === 'string').flatMap(e => e.children.filter(c => typeof c === 'string')).join(' ');
  const press = async label => React.act(async () => { root.root.find(e => e.type === 'pressable' && (e.props.accessibilityLabel ?? '').startsWith(label) || e.type === 'pressable' && e.findAll(x => x.type === 'text' && x.children.join('') === label).length > 0).props.onPress(); await settled(); });
  return {
    s, says, close,
    /** Pick a kind and press Send; returns what the question before sending says. */
    ask: async () => { await press('Severe weather').catch(() => press('Other')); await press('Send critical alert'); return s.asked.at(-1); },
    yes: async () => React.act(async () => { s.go?.(); await settled(); }),
    wait: async sec => React.act(async () => { const due = s.timers.filter(x => x.ms <= sec * 1000); s.timers = s.timers.filter(x => !due.includes(x)); due.forEach(x => x.fn()); await settled(); }),
    resume: async () => React.act(async () => { [...s.front].forEach(fn => fn('active')); await settled(); }),
  };
}
const offline = async () => { throw Error('Network request failed'); };
const PROMISE = /gets it right away|with an alert on their phone/;

test('[R22] A count that could not be checked is never a promise, and sending stays open', async t => {
  const x = await screen(t, { count: offline });
  assert.match(x.says(), /Couldn't check how many/);
  const asked = await x.ask();
  assert.match(asked, /Couldn't check how many/);
  assert.doesNotMatch(asked, PROMISE);
  await x.yes();
  assert.deepEqual([x.s.sent, x.s.went], [1, ['/alerts']]);
});
test('[R22] An answer with no numbers in it is unknown, not zero and not everyone', async t => {
  for (const odd of [null, {}, { people: 'x', phones: 3 }]) {
    const x = await screen(t, { count: async () => odd });
    assert.match(x.says(), /Couldn't check how many/);
    assert.doesNotMatch(await x.ask(), PROMISE);
  }
});
test('[R22] A failed count is tried again by itself while the screen is open', async t => {
  const x = await screen(t, { count: async n => n === 1 ? offline() : { people: 39, phones: 12 } });
  assert.match(x.says(), /Couldn't check how many/);
  await x.wait(10);
  assert.match(x.says(), /12 of the 39/);
  assert.doesNotMatch(x.says(), /Couldn't check/);
  await x.close();
  assert.deepEqual([x.s.timers.length, x.s.front.size], [0, 0], 'and stops with the screen');
});
test('[R22] Nobody to reach, no phones, some and all each read differently', async t => {
  const lines = [];
  for (const [people, phones] of [[0, 0], [39, 0], [39, 12], [39, 39]]) {
    const x = await screen(t, { count: async () => ({ people, phones }) });
    lines.push(await x.ask());
    if (phones < people || !people) assert.doesNotMatch(lines.at(-1), PROMISE);
  }
  assert.equal(new Set(lines).size, 4);
});
test('[R22] A send that failed says so, in a browser too, and only a refusal means it is not out', async t => {
  // The app's real error handling, on what the server's client answers.
  const { run } = fixture('src/api/client.ts', { './supabase': { supabase: {} } });
  const answers = [
    [{ message: 'TypeError: Network request failed', code: '' }, /may not have gone out/],
    [{ message: 'upstream request timeout' }, /may not have gone out/],
    [{ message: 'Keep the title to 120 characters.', code: 'P0001' }, /didn't go out. Keep the title to 120 characters/],
  ];
  for (const os of ['ios', 'web']) for (const [error, re] of answers) {
    const x = await screen(t, { count: async () => ({ people: 2, phones: 2 }), send: () => run(Promise.resolve({ data: null, error })), os });
    await x.ask(); await x.yes();
    assert.deepEqual([x.s.sent, x.s.went], [1, []], os);
    assert.match(x.says(), re, os);
    assert.equal(x.s.shown.length, os === 'web' ? 0 : 1);
  }
});
