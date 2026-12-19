const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./support/fixture.cjs');
const { regression } = require('./support/check.cjs');
const { SCHOOLS, DEFAULT, schoolDir } = require('../schools/index.js');
const ics = require('../supabase/functions/calendar-feed/ics.ts');
const smore = require('../supabase/functions/import-newsletter/smore.ts');
const stripe = require('../supabase/functions/tickets/stripe.ts');

// Capture Deno.serve without listening on a socket. All requests stay in process.
const origin = 'https://school.example.test';
function handler(name, { db = {}, imports = {}, env = {}, fetch = assert.fail, client } = {}) {
  let serve;
  const sdk = { createClient: client || (() => db) };
  const config = { SUPABASE_URL: origin, SUPABASE_ANON_KEY: 'fixture', ...env };
  fixture('supabase/functions/' + name + '/index.ts', {
    'npm:@supabase/supabase-js@2': sdk, 'npm:@supabase/supabase-js@2.118.0': sdk, ...imports,
  }, { Deno: { env: { get: key => config[key] }, serve: fn => { serve = fn; } }, fetch });
  assert.equal(typeof serve, 'function');
  return (path = '', body, signedIn = true) => serve(new Request(origin + '/' + name + path, {
    method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
    headers: signedIn ? { Authorization: 'Fixture', 'x-device-proof': 'local' } : {},
  }));
}

const kid = { studentId: 'student', email: 'student@example.test', firstName: 'Casey', lastName: 'Example' };
function login({ reject = false, creationError = false } = {}) {
  const created = [], deleted = [], requested = [];
  const client = (url, key, options) => options.global ? {
    rpc: async (name, args) => {
      requested.push({ name, args, headers: options.global.headers });
      return reject ? { error: { message: 'Request declined' } } : { data: kid };
    },
  } : {
    auth: { admin: { createUser: async user => {
      created.push(user);
      return { error: creationError ? { message: 'Try later' } : null };
    } } },
    from: table => ({ delete: () => ({ eq: (field, id) => deleted.push([table, field, id]) }) }),
  };
  const run = handler('student-login', { client });
  return { run, created, deleted, requested };
}
test('Student login requires a session and a complete request before contacting the database', async () => {
  const flow = login();
  assert.equal((await flow.run('', kid, false)).status, 401);
  assert.equal((await flow.run('', {})).status, 400);
  assert.deepEqual(flow.requested, []);
  assert.deepEqual(flow.created, []);
});
test('A declined student login request creates no account', async () => {
  const flow = login({ reject: true });
  assert.equal((await flow.run('', kid)).status, 400);
  assert.equal(flow.requested.length, 1);
  assert.deepEqual(flow.created, []);
});
test('Student login uses the approved address and forwards caller context for the decision', async () => {
  const flow = login();
  const result = await flow.run('', { studentId: kid.studentId, email: 'STUDENT@example.test' });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { email: kid.email });
  assert.deepEqual(flow.requested, [{ name: 'student_login_request',
    args: { p_student: 'student', p_email: 'STUDENT@example.test' },
    headers: { Authorization: 'Fixture', 'x-device-proof': 'local' } }]);
  assert.equal(flow.created.length, 1);
  assert.equal(flow.created[0].id, kid.studentId);
  assert.equal(flow.created[0].email, kid.email);
  assert.deepEqual(flow.deleted, []);
});
test('A failed creation cleans up the matching pending student login', async () => {
  const flow = login({ creationError: true });
  assert.equal((await flow.run('', kid)).status, 400);
  assert.deepEqual(flow.deleted, [['student_logins', 'student_id', kid.studentId]]);
});

function records(result) {
  return handler('student-records', {
    db: { rpc: async () => result },
    imports: { './record.ts': {}, './providers.ts': { NotConnected: class extends Error {} },
      './oneroster.ts': {}, './systems.ts': {} },
  });
}
test('The standalone dashboard has no provider record without a student-system link', async () => {
  const run = records({ data: { studentId: 'student', link: null, students: [] } });
  const result = await run('', { action: 'dashboard' });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).record, null);
  assert.equal((await run('', { action: 'course', courseId: 'example' })).status, 404);
});
test('Missing sign-in and a denied student record request return distinct errors', async () => {
  const run = records({ error: { code: '42501', message: 'Unavailable' } });
  const body = { action: 'dashboard', studentId: 'student' };
  assert.equal((await run('', body, false)).status, 401);
  const denied = await run('', body);
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: 'Unavailable' });
});

test('Newsletter import checks the publisher permission before requesting a page', async () => {
  const reads = [];
  const run = handler('import-newsletter', {
    imports: { './smore.ts': smore }, db: { rpc: async name => { reads.push(name); return { data: { permissions: [] } }; } },
  });
  assert.equal((await run('', { url: 'https://example.test/issue' })).status, 400);
  assert.equal((await run('', { url: 'https://app.smore.com/n/fixture' })).status, 403);
  assert.deepEqual(reads, ['my_access']);
});
test('Newsletter import drops tracking parameters and rejects an empty issue before saving', async () => {
  const pages = [], calls = [];
  const run = handler('import-newsletter', {
    imports: { './smore.ts': smore }, db: { rpc: async name => { calls.push(name); return { data: { permissions: ['push.send'] } }; } },
    fetch: async url => { pages.push(url); return { ok: true, url, text: async () => '<html></html>' }; },
  });
  assert.equal((await run('', { url: 'https://app.smore.com/n/fixture?source=sample' })).status, 422);
  assert.deepEqual(pages, ['https://app.smore.com/n/fixture']);
  assert.deepEqual(calls, ['my_access']);
});

const event = { uid: 'school-00000000-0000-0000-0000-000000000001', title: 'Field day', start_date: '2028-02-29' };
test('A single event feed uses the school name and an exclusive all-day end on leap day', async () => {
  const calls = [];
  const run = handler('calendar-feed', {
    imports: { './ics.ts': ics },
    db: { rpc: async name => { calls.push(name); return { data: name === 'school_app_name' ? 'Demo' : [event] }; } },
  });
  assert.equal((await run()).status, 404);
  assert.deepEqual(calls, []);
  const result = await run('?event=' + event.uid);
  assert.match(result.headers.get('Cache-Control'), /private/);
  const file = await result.text();
  assert.match(file, /X-WR-CALNAME:Demo/);
  assert.match(file, /DTEND;VALUE=DATE:20280301/);
  assert.deepEqual(calls, ['calendar_event', 'school_app_name']);
});
test('A calendar read failure yields retryable status instead of an empty calendar', async () => {
  const run = handler('calendar-feed', {
    imports: { './ics.ts': ics }, db: { rpc: async () => ({ error: { message: 'Busy' } }) },
  });
  assert.equal((await run('?t=' + 'a'.repeat(64))).status, 503);
});
test('Long multilingual calendar fields fold without losing characters', () => {
  const text = 'School 📅 – Día '.repeat(22);
  const folded = ics.fold(text);
  assert.ok(folded.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.equal(folded.replaceAll('\r\n ', ''), text);
});
regression('R20', 'Calendar text escapes semicolons along with commas and newlines',
  'A\\; B\\, C\\nD', 'A; B\\, C\\nD', () => ics.escapeText('A; B, C\nD'));

const checkout = { eventId: 'game', items: [{ typeId: 'seat', quantity: 2 }], back: 'app' };
function tickets({ school = DEFAULT, free = false, setup = true, failedSave = false, unavailable = false } = {}) {
  const calls = [], forms = [];
  const expo = require(schoolDir(school) + '/app.json').expo;
  const webApp = require(schoolDir(school) + '/school.ts').SCHOOL.webApp;
  const order = { orderId: 'abcd', title: 'Exhibition', totalCents: free ? 0 : 1000, free,
    lines: [{ name: 'Seat', priceCents: free ? 0 : 500, quantity: 2 }] };
  const db = { rpc: async (name, args) => {
    calls.push([name, args]);
    if (name === 'ticket_order_start') return { data: order };
    if (name === 'ticket_order_checkout' && failedSave) return { error: { message: 'Save failed' } };
    return { data: null };
  } };
  const run = handler('tickets', {
    imports: { './pkpass.ts': {}, './stripe.ts': stripe, './wallet.ts': {} }, db,
    env: { SCHOOL: school, WEB_APP: webApp, APP_SCHEME: expo.scheme,
      ...(setup ? { STRIPE_SECRET_KEY: 'example', STRIPE_WEBHOOK_SECRET: 'example' } : {}) },
    fetch: async (url, init) => {
      forms.push(init.body);
      if (unavailable) return Response.json({ error: { message: 'Unavailable' } }, { status: 503 });
      return Response.json({ id: 'example', expires_at: 1900000000, url: origin + '/payment' });
    },
  });
  return { run, calls, forms, webApp, scheme: expo.scheme };
}
test('Free tickets bypass the payment provider and paid session creation', async () => {
  const flow = tickets({ free: true });
  const result = await flow.run('/checkout', checkout);
  assert.deepEqual(await result.json(), { free: true, orderId: 'abcd' });
  assert.equal(flow.forms.length, 0);
  assert.deepEqual(flow.calls.map(c => c[0]), ['ticket_order_start']);
});
test('Paid checkout passes the ordered quantity and records the returned provider session', async () => {
  const flow = tickets();
  const result = await flow.run('/checkout', checkout);
  assert.equal(result.status, 200);
  assert.equal(flow.forms[0].get('line_items[0][quantity]'), '2');
  assert.equal(flow.forms[0].get('line_items[0][price_data][unit_amount]'), '500');
  assert.equal(flow.calls[1][0], 'ticket_order_checkout');
  assert.equal(flow.calls[1][1].p_session, 'example');
});
for (const [name, opts, status] of [['missing setup', { setup: false }, 503], ['unavailable provider', { unavailable: true }, 502]]) {
  test('Ticket reservation is released on ' + name, async () => {
    const flow = tickets(opts);
    const result = await flow.run('/checkout', checkout);
    assert.equal(result.status, status);
    assert.deepEqual(flow.calls[1], ['ticket_order_cancel', { p_order: 'abcd' }]);
  });
}
regression('R18', 'A failed checkout persistence step withholds the payment URL',
  'withheld', [200, origin + '/payment'], async () => {
    const flow = tickets({ failedSave: true });
    const result = await flow.run('/checkout', checkout);
    assert.equal(flow.calls[1][0], 'ticket_order_checkout');
    const body = await result.json();
    return result.status >= 400 && !body.url ? 'withheld' : [result.status, body.url];
  });
for (const school of SCHOOLS) {
  const destinations = school => {
    const { webApp, scheme } = tickets({ school });
    return [scheme + '://tickets', new URL('tickets', webApp).href];
  };
  const exercise = async () => {
    const { run } = tickets({ school });
    return Promise.all(['app', 'web'].map(async to => {
      const response = await run('/back?order=abcd&result=paid&to=' + to);
      assert.equal(response.status, 302);
      const location = new URL(response.headers.get('Location'));
      assert.equal(location.searchParams.get('order'), 'abcd');
      assert.equal(location.searchParams.get('result'), 'paid');
      return location.href.split('?')[0];
    }));
  };
  const label = school + ' checkout returns to its own app and web routes';
  if (school === 'wca') regression('R19', label, destinations(school), destinations(DEFAULT), exercise);
  else test(label, async () => assert.deepEqual(await exercise(), destinations(school)));
}

async function dispatch() {
  const calls = [];
  const note = { id: 'one', push_remaining: ['example'], push_claim_id: 'fixture', title: 'Test',
    body: 'Example', data: { alertId: 'drill' } };
  const db = { rpc: async (name, args) => {
    calls.push([name, args]);
    if (name === 'push_claim') return { data: calls.length === 1 ? [note] : [] };
    return { data: true };
  } };
  const delivery = fixture('supabase/functions/send-push/delivery.ts', {}, {
    fetch: async () => Response.json({ data: [{ status: 'ok', id: 'receipt-example' }] }),
  });
  const run = handler('send-push', { db, imports: { './delivery.ts': delivery } });
  const result = await run();
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { processed: 1, sent: 1 });
  return calls;
}
test('The push worker checkpoints and releases the same claimed notification', async () => {
  const calls = await dispatch();
  assert.deepEqual(calls.map(([name]) => name), ['push_claim', 'push_progress', 'push_release', 'push_claim']);
  assert.equal(calls[1][1].p_claim, 'fixture');
  assert.equal(calls[2][1].p_claim, 'fixture');
});
regression('R10', 'Keep the accepted provider ticket ID for later delivery checks', true, false, async () =>
  JSON.stringify(await dispatch()).includes('receipt-example'));
