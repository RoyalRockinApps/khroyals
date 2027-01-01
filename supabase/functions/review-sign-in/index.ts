/**
 * The app stores' reviewers can't read our email, so one made-up, confined account (app.review_accounts) has a fixed
 * 8-digit code: { email, code } → { token }, a one-time code the app signs in with like an emailed one. The database
 * says whether the code is right (review_sign_in: that account only, until its day, ten wrong tries an hour).
 * Every refusal reads the same. Deployed without JWT verification: nobody is signed in yet.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-device-proof',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  let body: { email?: unknown; code?: unknown } = {};
  try { body = await req.json(); } catch { /* refused below */ }
  const { email, code } = body ?? {};
  if (typeof email !== 'string' || email.length > 320 || typeof code !== 'string' || !/^\d{8}$/.test(code)) return reply(403, { error: 'refused' });
  const { data: right, error } = await admin.rpc('review_sign_in', { p_email: email, p_code: code });
  if (error || right !== true) return reply(403, { error: 'refused' });
  // Makes the one-time code without emailing it.
  const { data, error: failed } = await admin.auth.admin.generateLink({ type: 'magiclink', email: email.trim().toLowerCase() });
  if (failed || !data.properties?.email_otp) return reply(500, { error: 'failed' });
  return reply(200, { token: data.properties.email_otp });
});
