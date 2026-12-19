/**
 * Text boxes never set letterSpacing. The iPhone reuses a text box's native view for the next one it draws, and
 * the spacing went with it: after the sign-in code box (letterSpacing 8), the waiting screen's "Your children's
 * names and grades" placeholder came out spread letter by letter (Dec 18, 2026). Space text in a Text, not a box.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..');
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : [];
});

test('no text box (Field or TextInput) sets letterSpacing', () => {
  const found: string[] = [];
  for (const file of [...files(join(ROOT, 'app')), ...files(join(ROOT, 'src'))]) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/<(Field|TextInput)\b/g)) {
      const end = src.indexOf('/>', m.index);
      const tag = src.slice(m.index, end < 0 ? undefined : end);
      if (/letterSpacing/.test(tag)) found.push(`${relative(ROOT, file)}:${src.slice(0, m.index).split('\n').length}`);
    }
  }
  assert.deepEqual(found, [], 'text boxes with letterSpacing');
});

test('the check catches a text box with letterSpacing', () => {
  const src = `<Field label="Code" style={{ fontSize: 24, letterSpacing: 8 }} onChangeText={(t) => set(t)} />`;
  const m = /<(Field|TextInput)\b/.exec(src)!;
  assert.match(src.slice(m.index, src.indexOf('/>', m.index)), /letterSpacing/);
});
