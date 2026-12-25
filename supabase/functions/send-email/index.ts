/**
 * Sends queued emails (app.email_queue) through Resend: today, car line pickup
 * emails to parents. pg_cron wakes it every minute when something is due
 * (app.kick_email). It needs no caller secret: it only sends what the
 * database already queued, so calling it can't create or change an email.
 *
 * An email may be tried more than once (a try cut short, a busy email service), always under
 * the queue's id as Resend's Idempotency-Key: Resend sends one message per key for a day, so
 * a repeat never reaches the family twice.
 *
 * Secrets (Supabase → Edge Functions → Secrets, never in the repo):
 *   RESEND_API_KEY  a Resend API key for a domain verified in Resend
 * The sender address is app.settings 'email_from'.
 * Deploy with JWT verification off:  supabase functions deploy send-email --no-verify-jwt
 */
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const RESEND_KEY = Deno.env.get('RESEND_API_KEY');

type Mail = { id: string; to_email: string; subject: string; body: string; sender: string; claim: string };
/** `error`: null when it's sent. `final`: trying again can't help. */
type Outcome = { error: string | null; final?: boolean };

const BATCH = 10;               // sent within the claim's five minutes even when every one is slow
const RUN_MS = 90_000;          // the next minute's run takes what's left

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Plain text → simple HTML: blank lines make paragraphs, single newlines line breaks. */
function html(body: string) {
  const paras = body.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${escape(p).replace(/\n/g, '<br>')}</p>`).join('');
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#111827;max-width:560px">${paras}</div>`;
}

async function send(m: Mail, again = true): Promise<Outcome> {
  if (!RESEND_KEY) return { error: 'RESEND_API_KEY is not set' };
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': m.id },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ from: m.sender, to: [m.to_email], subject: m.subject, text: m.body, html: html(m.body) }),
  });
  if (r.ok) return { error: null };
  const why = (await r.text()).slice(0, 300);
  // An earlier try got there, and the email's look has changed since (this function was updated between the two).
  if (r.status === 409 && why.includes('invalid_idempotent_request')) return { error: null };
  // Too many a second: wait as long as it asks. (A used-up daily or monthly allowance takes longer: a later try.)
  if (r.status === 429 && again && !why.includes('quota')) {
    await new Promise((done) => setTimeout(done, Math.min(5, Number(r.headers.get('retry-after')) || 1) * 1000));
    return send(m, false);
  }
  // Refused for what it is, like an address that can't exist. A wrong sender or key is the school's to fix, then it goes.
  return { error: `${r.status} ${why}`, final: (r.status === 400 || r.status === 422) && !/\bfrom\b/i.test(why) };
}

Deno.serve(async () => {
  const started = Date.now();
  let claimed = 0, sent = 0, unsaved = 0;
  while (Date.now() - started < RUN_MS) {
    const { data, error } = await db.rpc('email_claim', { p_limit: BATCH });
    if (error) return Response.json({ error: error.message, claimed, sent }, { status: 500 });
    if (!data?.length) break;
    for (const m of data as Mail[]) {
      claimed++;
      const { error: problem, final } = await send(m).catch((e): Outcome => ({ error: String(e) }));
      if (!problem) sent++;
      const done = await db.rpc('email_done', { p_id: m.id, p_error: problem, p_claim: m.claim, p_final: !!final });
      if (done.error) unsaved++;
    }
    if (unsaved) break;   // the database is in trouble: what's claimed comes back when its claim runs out
  }
  if (unsaved) {
    console.error(`Emails: ${unsaved} tries couldn't be written down; they'll be tried again.`);
    return Response.json({ error: 'Some results were not saved.', claimed, sent, unsaved }, { status: 500 });
  }
  return Response.json({ claimed, sent });
});
