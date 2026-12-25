const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./support/fixture.cjs');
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
    'npm:@supabase/supabase-js@2.118.0': sdk, ...imports,
  }, { Deno: { env: { get: key => config[key] }, serve: fn => { serve = fn; } }, fetch, console: { ...console, error() {} } });
  assert.equal(typeof serve, 'function');
  return (path = '', body, signedIn = true) => serve(new Request(origin + '/' + name + path, {
    method: body ? 'POST' : 'GET', body: typeof body === 'object' ? JSON.stringify(body) : body,
    headers: typeof signedIn === 'object' ? signedIn : signedIn ? { Authorization: 'Fixture', 'x-device-proof': 'local' } : {},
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
test('[R20] Calendar text escapes semicolons along with commas and newlines', () => {
  assert.equal(ics.escapeText('A; B, C\nD'), 'A\\; B\\, C\\nD');
});

const checkout = { eventId: 'game', items: [{ typeId: 'seat', quantity: 2 }], back: 'app' };
// The buyer's and the service's database, and Stripe with one payment page (`page`: how it stands when asked).
function tickets({ school = DEFAULT, free = false, setup = true, failing = [], refuses = [], unavailable = false, page = 'open', earlier = [], due = [], env = {} } = {}) {
  const calls = [], forms = [], asked = [];
  const expo = require(schoolDir(school) + '/app.json').expo;
  const webApp = require(schoolDir(school) + '/school.ts').SCHOOL.webApp;
  const order = { orderId: 'abcd', title: 'Exhibition', totalCents: free ? 0 : 1000, free,
    lines: [{ name: 'Seat', priceCents: free ? 0 : 500, quantity: 2 }] };
  let settled = null;
  const db = { rpc: async (name, args) => {
    calls.push([name, args]);
    if (failing.includes(name)) return { error: { message: 'Save failed' } };
    if (name === 'ticket_order_paid') settled = 'paid';
    if (name === 'ticket_order_expired') settled = 'cancelled';
    return { data: { ticket_order_start: order, ticket_orders_let_go: earlier, ticket_order_checkout: !refuses.includes(name),
      ticket_orders_unsettled: args?.p_order ? [{ order_id: args.p_order, session: 'cs_' + args.p_order }] : due,
      ticket_order_status: { status: settled ?? 'pending' } }[name] ?? null };
  } };
  const run = handler('tickets', {
    imports: { './pkpass.ts': {}, './stripe.ts': stripe, './wallet.ts': {} }, db,
    env: { WEB_APP: webApp, APP_SCHEME: expo.scheme,
      ...(setup ? { STRIPE_SECRET_KEY: 'example', STRIPE_WEBHOOK_SECRET: 'example' } : {}), ...env },
    fetch: async (url, init) => {
      asked.push((init.method ?? 'GET') + ' ' + new URL(url).pathname.split('/sessions')[1]);
      if (unavailable) return Response.json({ error: { message: 'Unavailable' } }, { status: 503 });
      const about = /sessions\/([^/]+)/.exec(url);
      if (about) {
        const state = typeof page === 'function' ? page(about[1]) : page;
        if (state === 'missing') return Response.json({ error: { code: 'resource_missing' } }, { status: 404 });
        if (url.endsWith('/expire')) return state === 'open' ? Response.json({ status: 'expired', payment_status: 'unpaid' }) : Response.json({ error: { message: 'Not open' } }, { status: 400 });
        return Response.json({ paid: { status: 'complete', payment_status: 'paid', payment_intent: 'pi' }, processing: { status: 'complete', payment_status: 'unpaid' }, expired: { status: 'expired', payment_status: 'unpaid' } }[state]);
      }
      forms.push(init.body);
      return Response.json({ id: 'example', expires_at: 1900000000, url: origin + '/payment' });
    },
  });
  const names = () => calls.map(c => c[0]);
  return { run, calls, names, forms, asked, webApp, scheme: expo.scheme };
}
test('Free tickets bypass the payment provider and paid session creation', async () => {
  const flow = tickets({ free: true });
  const result = await flow.run('/checkout', checkout);
  assert.deepEqual(await result.json(), { free: true, orderId: 'abcd' });
  assert.equal(flow.forms.length, 0);
  assert.deepEqual(flow.names(), ['ticket_orders_let_go', 'ticket_order_start']);
});
test('Paid checkout passes the ordered quantity and records the returned provider session', async () => {
  const flow = tickets();
  const result = await flow.run('/checkout', checkout);
  assert.equal(result.status, 200);
  assert.equal(flow.forms[0].get('line_items[0][quantity]'), '2');
  assert.equal(flow.forms[0].get('line_items[0][price_data][unit_amount]'), '500');
  assert.deepEqual(flow.names(), ['ticket_orders_let_go', 'ticket_order_start', 'ticket_order_checkout']);
  assert.equal(flow.calls[2][1].p_session, 'example');
});
for (const [name, opts, status] of [['missing setup', { setup: false }, 503], ['unavailable provider', { unavailable: true }, 502]]) {
  test('Ticket reservation is released on ' + name, async () => {
    const flow = tickets(opts);
    const result = await flow.run('/checkout', checkout);
    assert.equal(result.status, status);
    assert.deepEqual(flow.calls.at(-1), ['ticket_order_cancel', { p_order: 'abcd' }]);
  });
}
for (const [name, opts] of [['fails', { failing: ['ticket_order_checkout'] }], ['finds the order let go', { refuses: ['ticket_order_checkout'] }]]) {
  test('[R18] A checkout persistence step that ' + name + ' withholds the payment URL and closes the page', async () => {
    const flow = tickets(opts);
    const result = await flow.run('/checkout', checkout);
    assert.equal(result.status, 503);
    assert.equal((await result.json()).url, undefined);
    assert.deepEqual(flow.asked, ['POST ', 'POST /example/expire']);
    assert.equal(flow.names().at(-1), 'ticket_order_cancel');
  });
}
test('Starting over closes the earlier payment page before any seats are chosen again', async () => {
  const flow = tickets({ earlier: ['first'] });
  assert.equal((await flow.run('/checkout', checkout)).status, 200);
  assert.deepEqual(flow.asked, ['POST /cs_first/expire', 'POST ']);
  assert.deepEqual(flow.names(), ['ticket_orders_let_go', 'ticket_orders_unsettled', 'ticket_order_expired', 'ticket_order_start', 'ticket_order_checkout']);
});
test('Starting over after an earlier payment went through does not charge again', async () => {
  const flow = tickets({ earlier: ['first'], page: 'paid' });
  const result = await flow.run('/checkout', checkout);
  assert.equal(result.status, 409);
  assert.match((await result.json()).error, /earlier payment.*My Tickets/);
  assert.equal(flow.forms.length, 0);
  assert.equal(flow.calls.at(-1)[1].p_payment, 'pi');
});
for (const [page, status, wrote] of [['open', 'cancelled', 'ticket_order_expired'], ['expired', 'cancelled', 'ticket_order_expired'], ['missing', 'cancelled', 'ticket_order_expired'],
  ['paid', 'paid', 'ticket_order_paid'], ['processing', 'pending', null]]) {
  test('Leaving a payment page that is ' + page + ' leaves the order ' + status, async () => {
    const flow = tickets({ page });
    const result = await flow.run('/cancel', { orderId: 'abcd' });
    assert.deepEqual(await result.json(), { status });
    assert.deepEqual(flow.names().filter(n => /paid|expired/.test(n)), wrote ? [wrote] : []);
  });
}
test('Leaving while the provider is unavailable keeps the seats held', async () => {
  const flow = tickets({ unavailable: true });
  assert.deepEqual(await (await flow.run('/cancel', { orderId: 'abcd' })).json(), { status: 'pending' });
  assert.ok(!flow.names().includes('ticket_order_expired'));
});
test('The regular check settles every overdue page and reports one it could not', async () => {
  const due = ['a', 'b', 'c'].map(x => ({ order_id: x, session: 'cs_' + x }));
  const page = id => ({ cs_a: 'paid', cs_b: 'expired', cs_c: 'processing' })[id];
  const flow = tickets({ due, page });
  const result = await flow.run('/settle', {});
  assert.deepEqual([result.status, await result.json()], [200, { settled: 2, of: 3 }]);
  assert.equal((await tickets({ due, page, failing: ['ticket_order_expired'] }).run('/settle', {})).status, 500);
  assert.deepEqual((await (await tickets({ setup: false, due }).run('/settle', {})).json()), { settled: 0 });
});
// Refunds: Stripe's side is `had` (what it already has) and `answer` (what it says to a new one).
function refunds({ all = ['r1'], again = false, had = [], answer = () => Response.json({ id: 're', status: 'succeeded' }), denied = null, failing = [], listing = 200, setup = true } = {}) {
  const calls = [], asked = [];
  const db = { rpc: async (name, args) => {
    calls.push([name, args]);
    if (failing.includes(name)) return { error: { message: 'Save failed' } };
    if (/^ticket_refund_(start|event)$/.test(name)) return denied ? { error: { message: denied } } : { data: name === 'ticket_refund_start' ? all[0] ?? null : all };
    if (name === 'ticket_refunds_due') return { data: (args.p_refunds ?? all).map(id => ({ refund_id: id, payment: 'pi_' + id, amount_cents: 750, again })) };
    return { data: name === 'ticket_orders_unsettled' ? [] : null };
  } };
  const run = handler('tickets', { imports: { './pkpass.ts': {}, './stripe.ts': stripe, './wallet.ts': {} }, db, env: setup ? { STRIPE_SECRET_KEY: 'example', STRIPE_WEBHOOK_SECRET: 'example' } : {},
    fetch: async (url, init) => {
      const u = new URL(url);
      asked.push([init.method ?? 'GET', u.pathname, init.body ? Object.fromEntries(init.body) : Object.fromEntries(u.searchParams), init.headers['Idempotency-Key']]);
      return init.method === 'POST' ? answer(init.body.get('metadata[refund_id]')) : Response.json({ data: had }, { status: listing });
    } });
  return { run, asked, calls, wrote: () => calls.filter(c => /_(sent|refused)$/.test(c[0])).map(c => [c[0], c[1].p_refund]) };
}
const no = (status, error) => () => Response.json({ error }, { status });
test('A leader refunds an order: written down first, sent once under its own id, then recorded', async () => {
  const flow = refunds();
  assert.deepEqual(await (await flow.run('/refund', { orderId: 'o', ticketIds: ['t'] })).json(), { sent: 1, refused: 0, waiting: 0 });
  assert.deepEqual(flow.calls.map(c => c[0]), ['ticket_refund_start', 'ticket_refunds_due', 'ticket_refund_sent']);
  assert.deepEqual(flow.calls[0][1], { p_order: 'o', p_tickets: ['t'] });
  assert.deepEqual(flow.asked, [['POST', '/v1/refunds', { payment_intent: 'pi_r1', amount: '750', reason: 'requested_by_customer', 'metadata[refund_id]': 'r1' }, 'refund-r1']]);
});
test('No refund is sent without the database allowing it, or without choosing what', async () => {
  const flow = refunds({ denied: 'Only the activity\'s coaches and directors can refund its tickets.' });
  assert.equal((await flow.run('/refund', { orderId: 'o' })).status, 400);
  for (const body of [{}, { orderId: 'o', ticketIds: [] }, { orderId: 'o', ticketIds: 'all' }]) assert.equal((await flow.run('/refund', body)).status, 400);
  assert.deepEqual([flow.asked, flow.calls.length], [[], 1]);
});
test('Free tickets are cancelled without the payment provider', async () => {
  const flow = refunds({ all: [] });
  for (const body of [{ orderId: 'o' }, { eventId: 'e' }]) assert.deepEqual(await (await flow.run('/refund', body)).json(), { sent: 0, refused: 0, waiting: 0 });
  assert.deepEqual(flow.asked, []);
});
for (const [name, answer, result, wrote] of [
  ['a plain no', no(400, { message: 'Insufficient funds' }), { sent: 0, refused: 1, waiting: 0 }, [['ticket_refund_refused', 'r1']]],
  ['one that failed at once', () => Response.json({ id: 're', status: 'failed', failure_reason: 'declined' }), { sent: 0, refused: 1, waiting: 0 }, [['ticket_refund_refused', 'r1']]],
  ['refunded in its dashboard already', no(400, { code: 'charge_already_refunded' }), { sent: 1, refused: 0, waiting: 0 }, [['ticket_refund_sent', 'r1']]],
  ['an outage', no(503, { message: 'Down' }), { sent: 0, refused: 0, waiting: 1 }, []],
  ['another try under way', no(409, { message: 'Busy' }), { sent: 0, refused: 0, waiting: 1 }, []],
  ['a key that stopped working', no(401, { message: 'Key' }), { sent: 0, refused: 0, waiting: 1 }, []],
  ['no answer', () => { throw new Error('timeout'); }, { sent: 0, refused: 0, waiting: 1 }, []]]) {
  test('The payment provider says ' + name + ' to a refund', async () => {
    const flow = refunds({ answer });
    assert.deepEqual(await (await flow.run('/refund', { orderId: 'o' })).json(), result);
    assert.deepEqual(flow.wrote(), wrote);
  });
}
test('A refund tried before is looked for first, and never sent twice', async () => {
  const sent = refunds({ again: true, had: [{ id: 're_old', status: 'succeeded', metadata: { refund_id: 'r1' } }] });
  assert.equal((await sent.run('/settle', {})).status, 200);
  assert.deepEqual([sent.asked.map(a => a[0]), sent.calls.at(-1)[1]], [['GET'], { p_refund: 'r1', p_stripe: 're_old' }]);
  const not = refunds({ again: true, had: [{ id: 'other', metadata: { refund_id: 'r9' } }, { id: 'dashboard' }] });
  await not.run('/settle', {});
  assert.deepEqual(not.asked.map(a => a[0]), ['GET', 'POST']);
  const unsure = refunds({ again: true, listing: 500 });
  assert.equal((await unsure.run('/settle', {})).status, 500);
  assert.deepEqual([unsure.asked.map(a => a[0]), unsure.wrote()], [['GET'], []]);
});
test('A cancelled event refunds the first forty now and leaves the rest to the regular check', async () => {
  const flow = refunds({ all: Array.from({ length: 45 }, (_, i) => 'r' + i) });
  assert.deepEqual(await (await flow.run('/refund', { eventId: 'e' })).json(), { sent: 40, refused: 0, waiting: 5 });
  assert.equal(new Set(flow.asked.map(a => a[3])).size, 40);
});
test('A refund that went out but could not be saved stays open, to be looked up again', async () => {
  const flow = refunds({ failing: ['ticket_refund_sent'] });
  assert.deepEqual(await (await flow.run('/refund', { orderId: 'o' })).json(), { sent: 0, refused: 0, waiting: 1 });
});
for (const [name, type, object, wrote] of [
  ['a payment refunded whole in the dashboard', 'charge.refunded', { refunded: true, payment_intent: 'pi' }, ['ticket_refunded_outside']],
  ['a payment refunded in part', 'charge.refunded', { refunded: false, payment_intent: 'pi' }, []],
  ['a refund the bank sent back', 'refund.failed', { metadata: { refund_id: 'r1' }, failure_reason: 'lost_or_stolen_card' }, ['ticket_refund_failed']],
  ['a refund made elsewhere that failed', 'refund.failed', { metadata: {} }, []]]) {
  test('A webhook about ' + name + ' writes ' + (wrote[0] ?? 'nothing'), async () => {
    assert.deepEqual(await webhook({ type, data: { object } }), { status: 200, names: wrote });
  });
}
async function webhook(event, opts) {
  const flow = tickets(opts), body = JSON.stringify(event), t = Math.floor(Date.now() / 1000);
  const result = await flow.run('/stripe', body, { 'Stripe-Signature': 't=' + t + ',v1=' + await stripe.hmacHex('example', t + '.' + body) });
  return { status: result.status, names: flow.names() };
}
for (const [type, payment, name] of [['expired', 'unpaid', 'ticket_order_expired'], ['async_payment_failed', 'unpaid', 'ticket_order_expired'], ['completed', 'paid', 'ticket_order_paid'], ['async_payment_succeeded', 'paid', 'ticket_order_paid']]) {
  test('A webhook that could not be saved is sent again: ' + type, async () => {
    const event = { type: 'checkout.session.' + type, data: { object: { id: 'example', payment_status: payment, metadata: { order_id: 'abcd' } } } };
    assert.deepEqual(await webhook(event), { status: 200, names: [name] });
    assert.deepEqual(await webhook(event, { failing: [name] }), { status: 500, names: [name] });
  });
}
for (const school of SCHOOLS) {
  test((school === 'wca' ? '[R19] ' : '') + school + ' checkout returns to its own app and web routes', async () => {
    const { run, webApp, scheme } = tickets({ school });
    for (const [to, own] of [['app', scheme + '://tickets'], ['web', new URL('tickets', webApp).href]]) {
      for (const result of ['paid', 'cancel']) {
        const response = await run('/back?order=abcd&result=' + result + '&to=' + to);
        assert.equal(response.status, 302);
        assert.equal(response.headers.get('Location'), own + '?order=abcd&result=' + result);
      }
    }
  });
}
test('A school without its addresses set never sends a buyer to another school', async () => {
  const { run } = tickets({ env: { WEB_APP: '', APP_SCHEME: '' } });
  for (const to of ['app', 'web']) {
    const response = await run('/back?order=abcd&result=paid&to=' + to);
    assert.deepEqual([response.status, response.headers.get('Location')], [200, null]);
    assert.match(await response.text(), /My Tickets/);
  }
});

async function dispatch() {
  const calls = [];
  const note = { id: 'one', push_remaining: ['example'], push_claim_id: 'fixture', title: 'Test',
    body: 'Example', data: { alertId: 'drill' } };
  const db = { rpc: async (name, args) => {
    calls.push([name, args]);
    if (name === 'push_claim') return { data: calls.length === 1 ? [note] : [] };
    if (name === 'push_receipts_claim') return { data: [] };
    return { data: true };
  } };
  const delivery = fixture('supabase/functions/send-push/delivery.ts', {}, {
    fetch: async () => Response.json({ data: [{ status: 'ok', id: 'receipt-example' }] }),
  });
  const run = handler('send-push', { db, imports: { './delivery.ts': delivery } });
  const result = await run();
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { processed: 1, sent: 1, answered: 0 });
  return calls;
}
test('The push worker checkpoints and releases the same claimed notification', async () => {
  const calls = await dispatch();
  assert.deepEqual(calls.map(([name]) => name), ['push_claim', 'push_progress', 'push_release', 'push_claim', 'push_receipts_claim']);
  assert.equal(calls[1][1].p_claim, 'fixture');
  assert.equal(calls[2][1].p_claim, 'fixture');
});
test('[R10] Keep the accepted provider ticket ID for later delivery checks', async () => {
  assert.deepEqual((await dispatch())[1][1].p_results, [{ token: 'example', ticket: 'receipt-example', error: null }]);
});

// remove-files: the database's list, claimed a batch at a time; Storage deletes what it can.
function sweeper(batches, { broken = [], stays = [], throws = false } = {}) {
  const removed = [], failed = [], claims = [];
  const run = handler('remove-files', { db: {
    rpc: async (name, args) => {
      if (name === 'unused_files_failed') { failed.push(args); return { data: null }; }
      assert.equal(name, 'unused_files_claim');
      claims.push(args);
      return batches === 'down' ? { error: { message: 'secret path in the error' } } : { data: batches.shift() ?? [] };
    },
    storage: { from: bucket => ({ remove: async paths => {
      if (throws) throw new TypeError('fetch failed');
      if (broken.includes(bucket)) return { data: null, error: { message: 'Storage is down' } };
      const gone = paths.filter(p => !stays.includes(p));
      removed.push(...gone.map(p => bucket + '/' + p));
      return { data: gone.map(name => ({ name })), error: null };
    } }) },
  } });
  return { run, removed, failed, claims };
}
const file = (bucket, path) => ({ bucket, path });
test('remove-files deletes just what the database hands it, batch by batch, for any caller', async () => {
  const s = sweeper([[file('gallery', 'a.jpg'), file('absence-notes', 'n.pdf')], [file('gallery', 'b.jpg')]]);
  const answer = await s.run('', { bucket: 'gallery', path: 'someone-elses.jpg' }, false);
  assert.deepEqual([answer.status, await answer.json()], [200, { removed: 3, failed: 0 }]);
  assert.deepEqual(s.removed, ['gallery/a.jpg', 'absence-notes/n.pdf', 'gallery/b.jpg']);
  assert.deepEqual(s.failed, []);
});
test('remove-files goes on past a bucket it cannot delete from, and the database hears why', async () => {
  const s = sweeper([[file('gallery', 'a.jpg'), file('absence-notes', 'n.pdf'), file('gallery', 'b.jpg')]], { broken: ['gallery'] });
  assert.deepEqual(await (await s.run()).json(), { removed: 1, failed: 2 });
  assert.deepEqual(s.removed, ['absence-notes/n.pdf']);
  assert.deepEqual(s.failed, [{ p_bucket: 'gallery', p_paths: ['a.jpg', 'b.jpg'], p_error: 'Storage is down' }]);
});
test('remove-files counts only files Storage says are gone, and no answer as not gone', async () => {
  const s = sweeper([[file('gallery', 'a.jpg'), file('gallery', 'b.jpg')]], { stays: ['b.jpg'] });
  assert.deepEqual(await (await s.run()).json(), { removed: 1, failed: 1 });
  const none = sweeper([[file('gallery', 'a.jpg')]], { throws: true });
  assert.deepEqual(await (await none.run()).json(), { removed: 0, failed: 1 });
  assert.match(none.failed[0].p_error, /fetch failed/);
});
test('remove-files stops after ten batches and never repeats a database error to its caller', async () => {
  const s = sweeper(Array.from({ length: 30 }, (_, i) => [file('gallery', i + '.jpg')]));
  assert.deepEqual(await (await s.run()).json(), { removed: 10, failed: 0 });
  assert.equal(s.claims.length, 10);
  const down = await sweeper('down').run();
  assert.equal(down.status, 503);
  assert.ok(!(await down.text()).includes('secret'));
});
