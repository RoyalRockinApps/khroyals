/** One sign-in per account, held by its device (src/api/deviceProof.ts; the server's check is in tests/db.test.ts). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hmacHex, proofMessage, proofValue, sessionIdOf, signedOutReason } from '../src/api/deviceProof';

const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

test("proofs are RFC 4231's HMAC-SHA256 over the session and the time", () => {
  // RFC 4231 test case 2.
  assert.equal(hmacHex(Buffer.from('Jefe').toString('hex'), 'what do ya want for nothing?'),
    '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  assert.equal(proofMessage('abc', 1700000000), 'abc.1700000000');
  assert.match(proofValue(1700000000, hmacHex('00'.repeat(32), 'abc.1700000000')), /^1700000000\.[0-9a-f]{64}$/);
});

test("a token's sign-in: Supabase's session_id or Cognito's origin_jti, never the publishable key's", () => {
  assert.equal(sessionIdOf(jwt({ sub: 'u', session_id: 's-1' })), 's-1');
  assert.equal(sessionIdOf(jwt({ sub: 'u', origin_jti: 'o-1' })), 'o-1');
  assert.equal(sessionIdOf(jwt({ role: 'anon' })), null);
  assert.equal(sessionIdOf('sb_publishable_xyz'), null);
  assert.equal(sessionIdOf(null), null);
});

test('only the check\'s own 401s sign a device out', () => {
  assert.equal(signedOutReason(401, JSON.stringify({ code: 'PT401', message: 'session_replaced' })), 'session_replaced');
  assert.equal(signedOutReason(401, JSON.stringify({ code: 'PT401', message: 'device_proof' })), 'device_proof');
  assert.equal(signedOutReason(401, JSON.stringify({ code: 'PT401', message: 'link_ended' })), 'link_ended');
  assert.equal(signedOutReason(401, JSON.stringify({ message: 'JWT expired' })), null);
  assert.equal(signedOutReason(403, JSON.stringify({ message: 'session_replaced' })), null);
  assert.equal(signedOutReason(401, 'not json'), null);
});

test('every Edge Function that calls the database as the caller passes the proof on, and lets browsers send it', () => {
  for (const f of ['student-login', 'import-newsletter', 'student-records', 'tickets']) {
    const src = readFileSync(join(__dirname, '..', 'supabase/functions', f, 'index.ts'), 'utf8');
    for (const m of src.matchAll(/headers: \{ Authorization: auth[^}]*\}/g)) assert.match(m[0], /x-device-proof/, f);
    assert.match(src, /Access-Control-Allow-Headers': '[^']*x-device-proof/, f);
  }
});
