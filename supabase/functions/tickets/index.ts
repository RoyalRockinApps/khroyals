/**
 * Event tickets: paying by card through Stripe Checkout, and Apple and Google Wallet passes.
 * Deployed without JWT verification (Stripe's webhook and a phone's pass download carry none), so
 * each route checks for itself; the database decides who may buy and whose ticket is whose.
 *
 *   GET  /tickets/setup       which of Stripe, Apple Wallet and Google Wallet the school has set up
 *   POST /tickets/checkout    { eventId, items, back: 'app' | 'web' } as the buyer → { url } (or { free, orderId })
 *   GET  /tickets/back        Stripe sends the buyer here after paying or cancelling; on to the app or the web app
 *   POST /tickets/cancel      { orderId } as the buyer, who left without paying: closes the payment page, then lets the seats go
 *   POST /tickets/refund      { orderId, ticketIds? } or { eventId } (a cancelled event) as its leader: sends the money back
 *   POST /tickets/stripe      Stripe's webhook: checkout.session.completed / expired, charge.refunded, refund.failed
 *   POST /tickets/settle      the database, every few minutes: asks Stripe about payment pages past their time, and sends refunds
 *                             an earlier try didn't settle
 *   POST /tickets/wallet      { ticketId, kind: 'apple' | 'google' } as the buyer → { url }
 *   GET  /tickets/pass        ?token=… → the signed .pkpass (the token came from /wallet and lasts ten minutes)
 *
 * Secrets (DEVELOPING.md): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET; APPLE_PASS_TYPE_ID, APPLE_TEAM_ID,
 * APPLE_PASS_CERT, APPLE_PASS_KEY, APPLE_PASS_KEY_PASSWORD (if the key has one), APPLE_WWDR_CERT;
 * GOOGLE_WALLET_ISSUER_ID, GOOGLE_WALLET_SERVICE_ACCOUNT (the service account's JSON key).
 * WEB_APP and APP_SCHEME, the school's own web address and app link, are set by every deploy (scripts/supabase_setup.mjs).
 *
 * An order's seats are let go only when Stripe says its payment page is closed, and every outcome is written down before
 * anyone is told: a page whose order couldn't be saved is never handed out, and a webhook that couldn't be saved is refused,
 * so Stripe sends it again.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { makePkpass } from './pkpass.ts';
import { checkoutForm, verifyStripeSignature, type Order } from './stripe.ts';
import { googleClaims, passJson, passLink, readPassLink, signJwt, type PassTicket } from './wallet.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-device-proof',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const env = (k: string) => Deno.env.get(k) ?? '';
const SUPABASE = env('SUPABASE_URL');
const FUNCTIONS = `${SUPABASE}/functions/v1`;
const admin = createClient(SUPABASE, env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });

const setup = () => ({
  stripe: !!env('STRIPE_SECRET_KEY') && !!env('STRIPE_WEBHOOK_SECRET'),
  apple: ['APPLE_PASS_TYPE_ID', 'APPLE_TEAM_ID', 'APPLE_PASS_CERT', 'APPLE_PASS_KEY', 'APPLE_WWDR_CERT'].every((k) => !!env(k)),
  google: !!env('GOOGLE_WALLET_ISSUER_ID') && !!env('GOOGLE_WALLET_SERVICE_ACCOUNT'),
});

/** The signed-in caller's database client: their permissions apply. */
function asCaller(req: Request) {
  const auth = req.headers.get('Authorization');
  const apikey = req.headers.get('apikey') ?? env('SUPABASE_ANON_KEY');
  if (!auth || !apikey) return null;
  return createClient(SUPABASE, apikey, { auth: { persistSession: false }, global: { headers: { Authorization: auth, 'x-device-proof': req.headers.get('x-device-proof') ?? '' } } });
}

const stripeApi = (path: string, init: RequestInit = {}) => fetch(`https://api.stripe.com/v1${path}`, {
  ...init, headers: { Authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`, ...init.headers }, signal: AbortSignal.timeout(15_000),
});
const stripe = (path: string, init: RequestInit = {}) => stripeApi(`/checkout/sessions${path}`, init);

/** A database change that has to have happened before going on. */
async function saved(name: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}

type Outcome = 'paid' | 'cancelled' | 'waiting';

/** How an order's payment page ended, written down. A page that's still open is closed first, so it can't be paid later. */
async function settle(order: string, session: string): Promise<Outcome> {
  const page = `/${encodeURIComponent(session)}`;
  let r = await stripe(`${page}/expire`, { method: 'POST' });
  if (!r.ok) r = await stripe(page);   // it wasn't open any more: paid, being paid, or closed already
  const s = await r.json();
  if (!r.ok && s?.error?.code !== 'resource_missing') throw new Error(`Stripe didn't say how the payment ended (${r.status}).`);
  if (r.ok && s.payment_status === 'paid') {
    await saved('ticket_order_paid', { p_order: order, p_session: session, p_payment: s.payment_intent ?? null });
    return 'paid';
  }
  if (r.ok && s.status !== 'expired') return 'waiting';
  await saved('ticket_order_expired', { p_order: order });
  return 'cancelled';
}

/** One order's payment page, or every one past its time. */
async function settleAll(order: string | null) {
  const due = (await saved('ticket_orders_unsettled', { p_order: order }) ?? []) as { order_id: string; session: string }[];
  const outcomes = await Promise.all(due.map((d) => settle(d.order_id, d.session).catch((e) => {
    console.error('Ticket order not settled:', d.order_id, String(e));
    return null;   // asked again in a few minutes; its seats stay held
  })));
  return outcomes;
}

type StripeRefund = { id: string; status?: string; failure_reason?: string; metadata?: { refund_id?: string } };
type Refund = { refund_id: string; payment: string; amount_cents: number; again: boolean };

/**
 * Sends one refund, and writes down how it went. With no clear answer it throws, and is tried again later under the same id;
 * a later try first looks whether Stripe has it (Stripe forgets ids after a day), so it's never paid twice.
 */
async function sendRefund(d: Refund): Promise<'sent' | 'refused'> {
  const sent = async (x: { id: string | null; status?: string; failure_reason?: string }) => {
    if (x.status === 'failed' || x.status === 'canceled') return refused(`The bank didn't take it (${x.failure_reason ?? x.status}).`);
    await saved('ticket_refund_sent', { p_refund: d.refund_id, p_stripe: x.id });
    return 'sent' as const;
  };
  const refused = async (why: string) => {
    await saved('ticket_refund_refused', { p_refund: d.refund_id, p_why: why });
    return 'refused' as const;
  };
  if (d.again) {
    const r = await stripeApi(`/refunds?limit=100&payment_intent=${encodeURIComponent(d.payment)}`);
    if (!r.ok) throw new Error(`Stripe didn't say whether it has the refund (${r.status}).`);
    const had = ((await r.json()).data as StripeRefund[] ?? []).find((x) => x.metadata?.refund_id === d.refund_id);
    if (had) return sent(had);
  }
  const r = await stripeApi('/refunds', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': `refund-${d.refund_id}` },
    body: new URLSearchParams({ payment_intent: d.payment, amount: String(d.amount_cents), reason: 'requested_by_customer', 'metadata[refund_id]': d.refund_id }),
  });
  const s = await r.json().catch(() => null);
  if (r.ok && s?.id) return sent(s);
  // Someone refunded it in Stripe's dashboard first: it has gone back all the same.
  if (s?.error?.code === 'charge_already_refunded') return sent({ id: null });
  // Only a plain no counts as one: a wrong key, too many requests or a try still under way says nothing about the refund.
  if (r.status !== 400 && r.status !== 402 && r.status !== 404) throw new Error(`Stripe didn't take the refund (${r.status}).`);
  return refused(s?.error?.message ?? 'Stripe refused it.');
}

/** These refunds, or the ones earlier tries didn't settle; a few at a time, as Stripe asks. Null: no clear answer yet. */
async function sendRefunds(ids: string[] | null) {
  const due = (await saved('ticket_refunds_due', { p_refunds: ids }) ?? []) as Refund[];
  const outcomes: ('sent' | 'refused' | null)[] = [];
  for (let i = 0; i < due.length; i += 8) {
    outcomes.push(...await Promise.all(due.slice(i, i + 8).map((d) => sendRefund(d).catch((e) => {
      console.error('Refund not settled:', d.refund_id, String(e));
      return null;
    }))));
  }
  return outcomes;
}

/** An event's leader refunds an order's tickets, or everyone's when the event was cancelled. */
async function refund(req: Request) {
  const db = asCaller(req);
  if (!db) return reply(401, { error: 'Sign in first.' });
  const { orderId, ticketIds, eventId } = await req.json().catch(() => ({})) as { orderId?: string; ticketIds?: string[]; eventId?: string };
  if (!orderId && !eventId) return reply(400, { error: 'Which order?' });
  if (ticketIds !== undefined && !(Array.isArray(ticketIds) && ticketIds.length)) return reply(400, { error: 'Choose the tickets to refund.' });
  // The database decides whether the caller may, and writes the refund down before any money moves.
  const { data, error } = orderId
    ? await db.rpc('ticket_refund_start', { p_order: orderId, p_tickets: ticketIds ?? null })
    : await db.rpc('ticket_refund_event', { p_event: eventId });
  if (error) return reply(400, { error: error.message });
  // A cancelled event may have hundreds: the first ones now, the rest by the regular check.
  const all = (orderId ? data ? [data] : [] : data ?? []) as string[], now = all.slice(0, 40);
  const outcomes = now.length && setup().stripe ? await sendRefunds(now) : [];
  const count = (x: string) => outcomes.filter((o) => o === x).length;
  const sent = count('sent'), refused = count('refused');
  return reply(200, { sent, refused, waiting: all.length - sent - refused });
}

async function checkout(req: Request) {
  const db = asCaller(req);
  if (!db) return reply(401, { error: 'Sign in first.' });
  let body: { eventId?: string; items?: unknown; back?: string } = {};
  try { body = await req.json(); } catch { /* checked below */ }
  if (!body.eventId || !Array.isArray(body.items)) return reply(400, { error: 'Choose the tickets first.' });
  // An earlier try's payment page is closed first, so it can't be paid as well, and its seats are free to choose again.
  if (setup().stripe) {
    const { data: earlier, error: notYet } = await db.rpc('ticket_orders_let_go', { p_event: body.eventId });
    if (notYet) return reply(400, { error: notYet.message });
    for (const id of (earlier ?? []) as string[]) {
      if ((await settleAll(id)).includes('paid')) return reply(409, { error: 'Your earlier payment for this event went through. Look in My Tickets before buying more.' });
    }
  }
  const { data: order, error } = await db.rpc('ticket_order_start', { p_event: body.eventId, p_items: body.items });
  if (error) return reply(400, { error: error.message });
  const o = order as Order & { free: boolean };
  if (o.free) return reply(200, { free: true, orderId: o.orderId });
  if (!setup().stripe) {
    await db.rpc('ticket_order_cancel', { p_order: o.orderId });
    return reply(503, { error: "Card payments aren't set up yet. The school office can tell you how to get tickets." });
  }
  const to = body.back === 'web' ? 'web' : 'app';
  const back = (result: string) => `${FUNCTIONS}/tickets/back?to=${to}&order=${o.orderId}&result=${result}`;
  const letGo = () => db.rpc('ticket_order_cancel', { p_order: o.orderId });
  let session;
  try {
    const r = await stripe('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': `order-${o.orderId}` },
      body: checkoutForm(o, { success: back('paid'), cancel: back('cancel') }),
    });
    session = await r.json();
    if (!r.ok) throw new Error(session?.error?.message ?? String(r.status));
  } catch (e) {
    await letGo();
    return reply(502, { error: `The payment page couldn't be opened: ${e instanceof Error ? e.message : e}` });
  }
  // The buyer gets the link only once the order knows its payment page; otherwise nobody can pay on it.
  const kept = await admin.rpc('ticket_order_checkout', { p_order: o.orderId, p_session: session.id, p_expires_at: new Date(session.expires_at * 1000).toISOString() });
  if (kept.error || kept.data !== true) {
    await stripe(`/${encodeURIComponent(session.id)}/expire`, { method: 'POST' }).catch(() => null);
    await letGo();
    return reply(503, { error: "Your tickets couldn't be held just now. Nothing was charged; please try again." });
  }
  return reply(200, { url: session.url, orderId: o.orderId });
}

async function cancel(req: Request) {
  const db = asCaller(req);
  if (!db) return reply(401, { error: 'Sign in first.' });
  const { orderId } = await req.json().catch(() => ({})) as { orderId?: string };
  if (!orderId) return reply(400, { error: 'Which order?' });
  const { error } = await db.rpc('ticket_order_cancel', { p_order: orderId });   // only ever the caller's own
  if (error) return reply(400, { error: error.message });
  const { data: mine } = await db.rpc('ticket_order_status', { p_order: orderId });
  if (mine?.status === 'pending') await settleAll(orderId);
  const { data } = await db.rpc('ticket_order_status', { p_order: orderId });
  return reply(200, { status: data?.status ?? null });
}

/** After Stripe: back into the school's own app (its link) or web app, saying how it went. */
function back(url: URL) {
  const order = (url.searchParams.get('order') ?? '').replace(/[^0-9a-f-]/gi, '');
  const result = url.searchParams.get('result') === 'paid' ? 'paid' : 'cancel';
  const web = env('WEB_APP').replace(/\/$/, ''), scheme = env('APP_SCHEME');
  const base = url.searchParams.get('to') === 'web' ? web && `${web}/tickets` : scheme && `${scheme}://tickets`;
  // Not set up for this school: say where to look, never open another school's app.
  if (!base) return new Response(result === 'paid' ? 'Thank you. Open the app: your tickets are in My Tickets.' : 'You can close this page and go back to the app.');
  return new Response(null, { status: 302, headers: { Location: `${base}?order=${order}&result=${result}` } });
}

async function webhook(req: Request) {
  const payload = await req.text();
  if (!(await verifyStripeSignature(payload, req.headers.get('Stripe-Signature'), env('STRIPE_WEBHOOK_SECRET')))) {
    return reply(400, { error: 'Bad signature.' });
  }
  const event = JSON.parse(payload);
  const s = event.data?.object ?? {};
  if (event.type === 'charge.refunded') {
    // The whole payment went back: refunded here (then there's nothing left to do) or in Stripe's own dashboard.
    if (s.refunded === true && s.payment_intent) await saved('ticket_refunded_outside', { p_payment: s.payment_intent });
    return reply(200, { received: true });
  }
  if (event.type === 'refund.failed') {
    if (s.metadata?.refund_id) await saved('ticket_refund_failed', { p_refund: s.metadata.refund_id, p_why: s.failure_reason ?? null });
    return reply(200, { received: true });
  }
  const order = s.metadata?.order_id ?? s.client_reference_id;
  if (!order) return reply(200, { ignored: true });
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    if (s.payment_status !== 'paid') return reply(200, { waiting: true });
    await saved('ticket_order_paid', { p_order: order, p_session: s.id, p_payment: s.payment_intent ?? null });
  } else if (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed') {
    await saved('ticket_order_expired', { p_order: order });
  }
  return reply(200, { received: true });   // only now: an error above answers 500, and Stripe sends the event again
}

async function wallet(req: Request) {
  const db = asCaller(req);
  if (!db) return reply(401, { error: 'Sign in first.' });
  let body: { ticketId?: string; kind?: string } = {};
  try { body = await req.json(); } catch { /* checked below */ }
  const { data, error } = await db.rpc('ticket_for_wallet', { p_ticket: body.ticketId ?? '' });
  if (error) return reply(400, { error: error.message });
  const t = data as PassTicket;
  const ready = setup();
  if (body.kind === 'google') {
    if (!ready.google) return reply(503, { error: "Google Wallet isn't set up yet." });
    const account = JSON.parse(env('GOOGLE_WALLET_SERVICE_ACCOUNT'));
    const jwt = await signJwt(googleClaims(t, { issuerId: env('GOOGLE_WALLET_ISSUER_ID'), serviceEmail: account.client_email }), account.private_key);
    return reply(200, { url: `https://pay.google.com/gp/v/save/${jwt}` });
  }
  if (!ready.apple) return reply(503, { error: "Apple Wallet isn't set up yet." });
  return reply(200, { url: `${FUNCTIONS}/tickets/pass?token=${await passLink(t.id, env('SUPABASE_SERVICE_ROLE_KEY'))}` });
}

async function pass(url: URL) {
  const ticket = await readPassLink(url.searchParams.get('token') ?? '', env('SUPABASE_SERVICE_ROLE_KEY'));
  if (!ticket || !setup().apple) return new Response('This link has expired. Open the ticket in the app and tap Add to Apple Wallet again.', { status: 410 });
  const { data, error } = await admin.rpc('ticket_pass', { p_ticket: ticket });
  if (error || !data) return new Response('That ticket is no longer valid.', { status: 404 });
  const file = await makePkpass(passJson(data as PassTicket, { passTypeId: env('APPLE_PASS_TYPE_ID'), teamId: env('APPLE_TEAM_ID') }), {
    certPem: env('APPLE_PASS_CERT'), keyPem: env('APPLE_PASS_KEY'), keyPassword: env('APPLE_PASS_KEY_PASSWORD') || undefined, wwdrPem: env('APPLE_WWDR_CERT'),
  });
  return new Response(new Blob([file as BlobPart]), { headers: { 'Content-Type': 'application/vnd.apple.pkpass', 'Content-Disposition': 'attachment; filename="ticket.pkpass"' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = new URL(req.url);
  const route = url.pathname.split('/').filter(Boolean).pop();
  try {
    if (route === 'setup') return reply(200, setup());
    if (route === 'back') return back(url);
    if (route === 'pass') return await pass(url);
    if (req.method !== 'POST') return reply(405, { error: 'Not here.' });
    if (route === 'checkout') return await checkout(req);
    if (route === 'cancel') return await cancel(req);
    if (route === 'refund') return await refund(req);
    if (route === 'stripe') return await webhook(req);
    if (route === 'settle') {
      if (!setup().stripe) return reply(200, { settled: 0 });
      const outcomes = await settleAll(null), refunds = await sendRefunds(null);
      return reply(outcomes.includes(null) || refunds.includes(null) ? 500 : 200,
        { settled: outcomes.filter((x) => x && x !== 'waiting').length, of: outcomes.length, ...(refunds.length ? { refunds: refunds.length } : {}) });
    }
    if (route === 'wallet') return await wallet(req);
    return reply(404, { error: 'Not here.' });
  } catch (e) {
    return reply(500, { error: e instanceof Error ? e.message : String(e) });
  }
});
