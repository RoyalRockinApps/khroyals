#!/usr/bin/env node
/**
 * Checks a school's store listing text against the App Store's and Google Play's limits.
 *   node scripts/store_check.mjs <school id>
 * Reads schools/<id>/store/listing.md: each field is a bold label with its limit in brackets, e.g. "**Subtitle** (30)",
 * followed by a fenced block with the text. Apple counts keywords in bytes; everything else is counted in characters.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const school = process.argv[2];
if (!school) { console.error('Usage: node scripts/store_check.mjs <school id>'); process.exit(1); }
const text = readFileSync(join(import.meta.dirname, '..', 'schools', school, 'store', 'listing.md'), 'utf8');

const fields = [...text.matchAll(/\*\*([^*]+)\*\*\s*\(([^)]*)\)[^\n]*\n+```\n([\s\S]*?)\n```/g)];
let bad = 0;
for (const [, label, limits, body] of fields) {
  const max = Math.min(...[...limits.matchAll(/(\d[\d,]*)/g)].map((m) => Number(m[1].replace(/,/g, ''))));
  const n = /keyword/i.test(label) ? Buffer.byteLength(body) : [...body].length;
  const problems = [];
  if (n > max) problems.push(`${n} > ${max}`);
  if (/\p{Extended_Pictographic}/u.test(body)) problems.push('has emoji');
  if (/keyword/i.test(label) && /, | ,/.test(body)) problems.push('spaces around commas waste keyword room');
  if (problems.length) bad++;
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${label}: ${n}/${max}${problems.length ? ` (${problems.join(', ')})` : ''}`);
}
if (!fields.length) { console.error('No fields found.'); process.exit(1); }
process.exit(bad ? 1 : 0);
