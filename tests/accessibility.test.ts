/**
 * What a screen reader needs from every screen, checked in the code (AGENTS → Screen readers). VoiceOver and TalkBack read
 * something you can tap as one thing: it has to say it's a button and what it does, and nothing inside it can be reached, so
 * a sheet never goes inside its tap-to-close area and a small action in a row is offered with `rowActions` too.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { contrast, readable, tint } from '../src/contrast';

const ROOT = join(__dirname, '..');
type Tag = { where: string; name: string; at: Map<string, string>; spreads: string; inside: { name: string; at: Map<string, string> }[] };

const files: string[] = [];
const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.tsx')) files.push(p); } };
walk(join(ROOT, 'app')); walk(join(ROOT, 'src'));

/** Every element on every screen, with its attributes as written and what's inside it. */
function tags(): Tag[] {
  const out: Tag[] = [];
  for (const f of files) {
    const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const read = (n: ts.JsxOpeningElement | ts.JsxSelfClosingElement) => ({
      name: n.tagName.getText(sf),
      at: new Map(n.attributes.properties.filter(ts.isJsxAttribute).map((a) => [a.name.getText(sf), a.initializer?.getText(sf) ?? 'true'])),
    });
    const isTag = (n: ts.Node): n is ts.JsxOpeningElement | ts.JsxSelfClosingElement => ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n);
    const visit = (n: ts.Node) => {
      if (isTag(n)) {
        const inside: Tag['inside'] = [];
        const under = (m: ts.Node) => { if (isTag(m)) inside.push(read(m)); ts.forEachChild(m, under); };
        if (ts.isJsxOpeningElement(n)) n.parent.children.forEach(under);
        out.push({ ...read(n), inside, spreads: n.attributes.properties.filter(ts.isJsxSpreadAttribute).map((a) => a.getText(sf)).join(' '),
          where: `${relative(ROOT, f)}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}` });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}
const all = tags();
const where = (list: Tag[]) => list.map((t) => `${t.where} <${t.name}>`);
const taps = (t: { at: Map<string, string> }) => t.at.has('onPress');
/** Not one thing to a screen reader: what's inside it is read by itself. */
const open = (t: Tag) => t.at.has('accessible') && t.at.get('accessible') !== 'true' && t.at.get('accessible') !== '{true}';

test('everything you can tap says it can be tapped', () => {
  assert.deepEqual(where(all.filter((t) => /^(Pressable|TouchableOpacity|Text|Animated\.Text)$/.test(t.name) && taps(t) && !t.at.has('accessibilityRole') && !t.spreads)), [],
    'Add accessibilityRole ("link" when it leaves the app, else "button")');
});

test('everything you can tap or fill in has a name', () => {
  const words = (t: Tag) => t.inside.some((x) => /Text$|^(P|H|Chip)$/.test(x.name));
  assert.deepEqual(where(all.filter((t) => t.name === 'Pressable' && taps(t) && !open(t) && !t.at.has('accessibilityLabel') && !words(t) && !t.spreads && !/children/.test(t.at.get('style') ?? '') && t.where.split(':')[0] !== 'src/ui.tsx')), [],
    'A button that is only an icon or a picture needs an accessibilityLabel');
  assert.deepEqual(where(all.filter((t) => /^(TextInput|Switch)$/.test(t.name) && !t.at.has('accessibilityLabel') && !t.spreads)), [],
    'A placeholder goes away as soon as someone types, and a switch says nothing by itself: add an accessibilityLabel');
});

test('nothing you can tap is hidden inside something else you can tap', () => {
  const inner = (t: Tag) => t.inside.some((x) => /^(Pressable|Button|TextInput|Switch|Field|Input|DateField|TimeField)$/.test(x.name) || taps(x));
  const hides = all.filter((t) => (t.name === 'Pressable' || (t.name === 'Card' && taps(t))) && !open(t) && !/rowActions/.test(t.spreads) && inner(t)
    && !/undefined/.test(t.at.get('onPress') ?? ''));   // a card that is only a button while what's inside isn't there
  assert.deepEqual(where(hides), [], 'Use SheetBack for a sheet; for a row, offer the small action with rowActions (src/ui.tsx)');
});

test('text grows with the phone\'s text size', () => {
  // What stays put: the bars' own label and counts (as the phone's own do), the Main Page's STAFF badge and the initials in a
  // photo's circle. Each is in the name of the button it's on, or beside the person's name.
  assert.deepEqual(where(all.filter((t) => t.at.has('allowFontScaling'))).map((w) => w.split(':')[0]).sort(),
    ['app/(tabs)/_layout.tsx', 'app/(tabs)/_layout.tsx', 'app/(tabs)/_layout.tsx', 'app/(tabs)/apps.tsx', 'src/ui.tsx']);
  // Headings and the Main Page's names grow to double at most, which is what the guidelines ask for; everything else grows all the way.
  const held = all.filter((t) => t.at.has('maxFontSizeMultiplier'));
  assert.deepEqual(held.filter((t) => t.at.get('maxFontSizeMultiplier') !== '{HEADING_GROWS}').map((t) => t.where), []);
  assert.ok(Number(/HEADING_GROWS = ([\d.]+)/.exec(readFileSync(join(ROOT, 'src/textSize.ts'), 'utf8'))![1]) >= 2);
});

test('the edge of every box, button and card can be seen', () => {
  const ui = readFileSync(join(ROOT, 'src/ui.tsx'), 'utf8'), outline = /outline: '(#[0-9A-F]{6})'/.exec(ui)![1], bg = /bg: '(#[0-9A-F]{6})'/.exec(ui)![1];
  for (const on of ['#FFFFFF', bg]) assert.ok(contrast(outline, on) >= 3, `${outline} on ${on} is ${contrast(outline, on).toFixed(2)}, less than 3`);
  // The fainter `line` is for thin lines between rows. A message's bubble may use it, and so may something switched off.
  const faint = files.map((f) => relative(ROOT, f)).flatMap((f) => readFileSync(join(ROOT, f), 'utf8').split('\n').map((l, i) => ({ at: `${f}:${i + 1}`, l })))
    .filter(({ at, l }) => /\bborder(Left|Right)?Color: .*?\bC\.line\b/.test(l.replace(/border(Top|Bottom)Color: [^,}]*/g, '').replace(/backgroundColor: [^,}]*/g, '')) && !/disabled \? C\.line/.test(l) && !at.startsWith('src/comms/ChatBubbles.tsx'));
  assert.deepEqual(faint.map((x) => x.at), [], 'Use C.outline (src/ui.tsx) for an edge');
  // Given only the color for on, a browser draws a switch that's off with no track at all.
  assert.deepEqual(where(all.filter((t) => t.name === 'Switch' && t.at.has('trackColor') && !/false: C\.outline/.test(t.at.get('trackColor')!))), []);
});

test('the app\'s own colors can be read on its backgrounds, at every school', () => {
  assert.equal(contrast('#000000', '#FFFFFF'), 21);
  const ui = readFileSync(join(ROOT, 'src/ui.tsx'), 'utf8');
  const color = (name: string) => new RegExp(`${name}(?::| =) '(#[0-9A-F]{6})'`).exec(ui)![1];
  for (const school of readdirSync(join(ROOT, 'schools'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
    const { primary, secondary, ink } = JSON.parse(readFileSync(join(ROOT, 'schools', school, 'content/site/site.json'), 'utf8')).school.colors;
    for (const [what, fg] of Object.entries({ primary, ink, muted: color('muted'), danger: color('danger'), accentText: readable(secondary, color('bg')) })) {
      for (const bg of [color('card'), color('bg')]) assert.ok(contrast(fg, bg) >= 4.5, `${school}: ${what} ${fg} on ${bg} is ${contrast(fg, bg).toFixed(2)}, less than 4.5`);
    }
  }
  assert.ok(contrast(color('PLACEHOLDER'), '#FFFFFF') >= 4.5);
  // A chip's words on its own pale color, whatever the color.
  for (const c of ['#FC1723', '#D97706', '#2563EB', '#0D9488', '#64748B', '#FFD54A']) assert.ok(contrast(readable(c, tint(c, 0.1)), tint(c, 0.1)) >= 4.5, c);
  assert.equal(readable('#00239C'), '#00239C', 'a color that can be read is left alone');
  assert.equal(tint('#000000', 0.5), '#808080');
});
