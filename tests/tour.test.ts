/** The app tour (src/tour/): its steps for each kind of person, and how it's mounted. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { visibleTiles, type TileRules, type Viewer } from '../src/appTiles';
import { TAB_COUNT, TAB_SLOTS, tileText, tourSteps, type TourViewer } from '../src/tour/steps';

const NAMES = { app: 'The App', news: 'The News' };

/** The Main Page's tiles as app/(tabs)/apps.tsx lists them, with their rules. */
function pageTiles(): (TileRules & { label: string })[] {
  const src = readFileSync('app/(tabs)/apps.tsx', 'utf8');
  return [...src.matchAll(/\{ label: '([^']+)'([^}]*)\}/g)].map(([, label, rest]) => {
    const t: TileRules & { label: string } = { label };
    for (const k of ['family', 'student', 'inStaffView'] as const) if (new RegExp(`\\b${k}: false`).test(rest)) (t as Record<string, unknown>)[k] = false;
    for (const k of ['staffOnly', 'adminOnly', 'staffVersion', 'studentApp', 'sub', 'subOnly', 'announce', 'parents', 'withChildren'] as const) {
      if (new RegExp(`\\b${k}: true`).test(rest)) (t as Record<string, unknown>)[k] = true;
    }
    const grade = rest.match(/minGrade: (\d+)/);
    if (grade) t.minGrade = Number(grade[1]);
    return t;
  });
}

const PEOPLE: { name: string; viewer: Viewer; tour: TourViewer }[] = [
  { name: 'a parent', viewer: { staffView: false, family: false, admin: false, parent: true },
    tour: { staff: false, staffView: false, student: false, family: false, substitute: false, parent: true } },
  { name: 'a high schooler', viewer: { staffView: false, family: false, admin: false, student: true, grade: 11 },
    tour: { staff: false, staffView: false, student: true, family: false, substitute: false, parent: false } },
  { name: 'a teacher on the Standard view', viewer: { staffView: false, family: false, admin: false, parent: true },
    tour: { staff: true, staffView: false, student: false, family: false, substitute: false, parent: true } },
  { name: 'an admin on the Staff view', viewer: { staffView: true, family: false, admin: true, announce: true },
    tour: { staff: true, staffView: true, student: false, family: false, substitute: false, parent: false } },
  { name: 'a Family account', viewer: { staffView: false, family: true, admin: false },
    tour: { staff: false, staffView: false, student: false, family: true, substitute: false, parent: false } },
  { name: 'a substitute', viewer: { staffView: false, family: false, admin: false, substitute: true },
    tour: { staff: false, staffView: false, student: false, family: false, substitute: true, parent: false } },
];

test('every Main Page tile has its sentence in the tour, for everyone who sees it', () => {
  const tiles = pageTiles();
  assert.ok(tiles.length > 15, 'the tiles were read from apps.tsx');
  for (const p of PEOPLE) {
    const seen = visibleTiles(tiles, p.viewer);
    for (const t of seen) assert.ok(tileText(t.label, p.tour, t.elevated, NAMES), `${t.label} has no tour sentence (${p.name})`);
  }
});

test("the tour points only at the tiles a person sees, in the page's order", () => {
  const tiles = pageTiles();
  for (const p of PEOPLE) {
    const seen = visibleTiles(tiles, p.viewer).map((t) => ({ label: t.label, elevated: t.elevated }));
    const steps = tourSteps(p.tour, seen, NAMES);
    assert.deepEqual(steps.filter((s) => s.target?.startsWith('tile:')).map((s) => s.target), seen.map((t) => `tile:${t.label}`), p.name);
    assert.equal(steps[0].id, 'welcome');
    assert.equal(steps.at(-1)?.id, 'done');
    assert.equal(new Set(steps.map((s) => s.id)).size, steps.length, `${p.name}: every step once`);
  }
});

test('each step is for the people who have that thing', () => {
  const ids = (v: TourViewer) => tourSteps(v, [], NAMES).map((s) => s.id);
  const [parent, student, teacher, admin, family, sub] = PEOPLE.map((p) => ids(p.tour));
  assert.ok(teacher.includes('switch') && admin.includes('switch'), 'staff have the Standard / Staff switch');
  assert.ok(!parent.includes('switch') && !student.includes('switch') && !family.includes('switch'));
  assert.ok(admin.includes('admin') && !teacher.includes('admin'), 'the Admin portal card is on the Staff view');
  assert.ok(parent.includes('folder') && student.includes('folder') && teacher.includes('folder'));
  assert.ok(!sub.includes('folder') && !admin.includes('folder'), 'no Folder for subs, nor on the Staff view');
  assert.ok(!family.includes('boards') && !sub.includes('boards'), 'Family accounts and subs have no boards');
  assert.ok(!family.includes('connect') && !sub.includes('connect'), 'nor groups');
  assert.ok(parent.includes('boards') && student.includes('boards') && parent.includes('connect') && student.includes('connect'));
  for (const v of [parent, student, teacher, admin, family, sub]) {
    for (const id of ['home', 'planner', 'profile', 'messages', 'bell']) assert.ok(v.includes(id), id);
  }
});

test('each thing pointed at is explained in one sentence, without naming a school', () => {
  for (const p of PEOPLE) {
    const seen = visibleTiles(pageTiles(), p.viewer).map((t) => ({ label: t.label, elevated: t.elevated }));
    for (const s of tourSteps(p.tour, seen, NAMES).filter((x) => x.target)) {
      assert.equal(s.text.match(/[.!?](?=\s|$)/g)?.length, 1, `${s.id}: "${s.text}"`);
    }
  }
  assert.doesNotMatch(readFileSync('src/tour/steps.ts', 'utf8'), /Kingdom|Royal|Westminster|WCA/);
});

test("the tab bar's slots match the tabs' order", () => {
  const layout = readFileSync('app/(tabs)/_layout.tsx', 'utf8');
  const tabs = [...layout.matchAll(/<Tabs\.Screen name="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(tabs.length, TAB_COUNT);
  assert.deepEqual(TAB_SLOTS, { planner: tabs.indexOf('index'), connect: tabs.indexOf('groups'), boards: tabs.indexOf('connect'), profile: tabs.indexOf('profile') });
});

test('every target the tour points at is marked on screen', () => {
  const src = ['app/(tabs)/_layout.tsx', 'app/(tabs)/apps.tsx', 'src/schoolForms/MainFolder.tsx'].map((f) => readFileSync(f, 'utf8')).join('\n');
  for (const id of ['home', 'switch', 'admin', 'folder', 'messages', 'bell', 'tabbar']) {
    assert.ok(src.includes(`registerTourTarget('${id}'`) || src.includes(`TourSpot id="${id}"`), id);
  }
  assert.ok(src.includes('TourSpot id={`tile:${a.label}`}'), 'each tile');
});

test('the tour never covers a critical alert or a splash page', () => {
  const root = readFileSync('app/_layout.tsx', 'utf8');
  const at = (tag: string) => root.indexOf(`<${tag}`);
  assert.ok(at('TourOverlay') > 0 && at('TourOverlay') < at('SplashGate') && at('SplashGate') < at('AlertTakeover'),
    'mounted before the splash page and the alert takeover, whose Modals cover it');
  assert.doesNotMatch(readFileSync('src/tour/TourOverlay.tsx', 'utf8'), /<Modal\b/, 'a plain view, not a Modal');
  assert.match(readFileSync('src/tour/TourOverlay.tsx', 'utf8'), /if \(!live \|\|/, 'never by itself in demo builds (the web smoke test)');
  // The alert's details are a plain screen, which the tour would cover, answer buttons and all.
  assert.match(readFileSync('src/tour/TourOverlay.tsx', 'utf8'), /useFirstTour\(canStart && alertsClear\(alerts\), path\);\s*useEffect\(\(\) => \{ if \(alerting\) stopTour\(\); \}, \[alerting\]\);/,
    'never by itself during a critical alert, and one that starts puts it away');
});
