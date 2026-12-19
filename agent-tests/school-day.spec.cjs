const { test } = require('node:test');
const assert = require('node:assert/strict');
const calendar = require('../src/calendar/past.ts');
const dates = require('../src/forms/dates.ts');
const lunch = require('../src/lunch/calendar.ts');
const { pastForms } = require('../src/schoolForms/folderLists.ts');
const { zipEntries, totalMb } = require('../src/assignments/zipNames.ts');
const { timerLabel, minutesLabel } = require('../src/hallPass/timer.ts');
const study = require('../src/study/session.ts');

for (const [date, before, after] of [
  ['2026-03-08T08:00:00Z', 119, 180], ['2026-11-01T07:00:00Z', 119, 60],
]) {
  test('School time follows Central daylight saving change at ' + date, () => {
    assert.equal(calendar.schoolMinutes(new Date(Date.parse(date) - 1)), before);
    assert.equal(calendar.schoolMinutes(new Date(date)), after);
    assert.equal(calendar.schoolToday(new Date(date)), date.slice(0, 10));
  });
}
test('School day rolls over at local midnight in both seasons', () => {
  for (const iso of ['2027-01-01T06:00:00Z', '2027-07-01T05:00:00Z']) {
    const next = iso.slice(0, 10);
    assert.equal(calendar.schoolToday(new Date(iso)), next);
    assert.equal(calendar.schoolToday(new Date(Date.parse(iso) - 1)), lunch.shiftDay(next, -1));
  }
});
test('An all-day event stays current through its last day and a missing end uses three hours', () => {
  const start = '2026-11-01T06:00:00Z';
  assert.equal(calendar.isPastDay('2026-11-01', '2026-11-01'), false);
  assert.equal(calendar.isPastDay('2026-11-01', '2026-11-02'), true);
  const end = Date.parse(start) + 3 * 3600000;
  assert.equal(calendar.isPastTime(start, null, end), false);
  assert.equal(calendar.isPastTime(start, null, end + 1), true);
  assert.equal(calendar.isPastTime(start, '2026-11-01T07:00:00Z', end), true);
});
test('Every day over a four-year cycle survives date entry and lunch navigation', () => {
  const first = Date.UTC(2025, 0, 1);
  for (let i = 0; i < 1461; i++) {
    const iso = new Date(first + i * 86400000).toISOString().slice(0, 10);
    assert.equal(dates.toDateString(dates.parseDate(iso)), iso);
    assert.equal(lunch.shiftDay('2025-01-01', i), iso);
    assert.equal(lunch.isoWeekday(lunch.mondayOf(iso)), 1);
  }
});
test('Invalid dates and clock values stay invalid instead of rolling forward', () => {
  for (const text of ['2027-02-29', '2028-02-30', '2026-04-31', '2026-00-01']) assert.equal(dates.parseDate(text), null);
  for (const text of ['24:00', '7:60', '1:2', '-1:00']) assert.equal(dates.parseTime(text), null);
  assert.equal(dates.toTimeString(dates.parseTime('0:00')), '00:00');
  assert.equal(dates.toTimeString(dates.parseTime('23:59')), '23:59');
});

test('A break leaves an empty lunch week and a weekend visit adds only the relevant weekend day', () => {
  const slot = { day: '2026-12-12', startTime: '11:00', endTime: '12:00', windowId: 'weekend' };
  const weeks = lunch.lunchWeeks([slot], '2026-12-07', 14);
  assert.equal(weeks.length, 2);
  assert.deepEqual(weeks.map(w => w.days.length), [6, 5]);
  assert.deepEqual(weeks[0].slots.get(slot.day), [slot]);
  assert.equal(weeks[1].slots.size, 0);
});
test('Overlapping lunch appointments occupy separate lanes and touching appointments reuse space', () => {
  const blocks = [['11:20', '12:10'], ['11:10', '11:30'], ['11:00', '11:25'], ['11:30', '11:40'], ['12:10', '12:30']];
  const slots = blocks.map(([startTime, endTime], i) => ({ startTime, endTime, windowId: String(i), day: '2026-12-10' }));
  const lanes = lunch.dayLanes(slots);
  assert.deepEqual(lanes.map(l => l.lanes), [3, 3, 3, 3, 1]);
  for (const a of lanes) for (const b of lanes) {
    if (a === b || a.slot.endTime <= b.slot.startTime || b.slot.endTime <= a.slot.startTime) continue;
    assert.notEqual(a.lane, b.lane);
  }
});
const today = '2026-12-14';
const answeredAt = '2026-12-14T02:00:00Z';
const form = { title: 'Field trip', status: 'open', dueOn: today, children: [{ answeredAt }, {}] };
test('A form remains actionable until both siblings answer, including on the due day', () => {
  assert.deepEqual(pastForms([form], today).inFolder, [form]);
  const signed = { ...form, children: [{ answeredAt }, { response: { signedAt: answeredAt } }] };
  const { inFolder, past } = pastForms([signed], today);
  assert.equal(inFolder.length, 0);
  assert.equal(past[0].why, 'signed');
  assert.equal(past[0].on, '2026-12-13');
});
test('Only an open, unexpired form can be restored after removal', () => {
  const removed = { ...form, removedAt: answeredAt };
  for (const [f, expected] of [[removed, true], [{ ...removed, status: 'closed' }, false],
    [{ ...removed, dueOn: '2026-12-13' }, false]]) {
    assert.equal(pastForms([f], today).past[0].canPutBack, expected);
  }
});
test('Form history retains the thirtieth day and removes older entries', () => {
  const old = n => ({ ...form, dueOn: lunch.shiftDay(today, -n) });
  const { past } = pastForms([old(31), old(30)], today);
  assert.deepEqual(past.map(item => item.on), [lunch.shiftDay(today, -30)]);
});
test('Assignment archive separates same-name students and case-insensitive duplicate filenames', () => {
  const file = (id, name) => ({ id, name, path: 'stored-' + id, size: 1024 * 1024 });
  const work = [
    { name: 'Casey Example', files: [file('a', 'Draft.pdf'), file('b', 'DRAFT.PDF')] },
    { name: 'Casey Example', files: [file('c', 'Draft.pdf')] },
    { name: 'Absent', files: [] },
  ];
  const entries = zipEntries(work);
  assert.equal(totalMb(work), 3);
  assert.deepEqual(entries.map(e => e.fileId), ['a', 'b', 'c']);
  assert.equal(new Set(entries.map(e => e.path.toLowerCase())).size, 3);
  assert.equal(new Set(entries.map(e => e.path.split('/')[0])).size, 2);
});
test('A hall pass never goes negative and rounds the arrival message up at a minute boundary', () => {
  assert.equal(timerLabel(-250), '0:00');
  assert.equal(timerLabel(3601000), '1:00:01');
  assert.equal(minutesLabel(59999), 'under a minute');
  assert.equal(minutesLabel(60000), '1 minute');
  assert.equal(minutesLabel(60001), '2 minutes');
});
test('Missed cards cycle until learned without double-counting a repeated miss', () => {
  const cards = [{ id: 'a' }, { id: 'b' }];
  const initial = study.startSession(cards);
  const result = [false, true, false, true].reduce(study.answer, initial);
  assert.deepEqual(result.missed, ['a']);
  assert.deepEqual(result.firstTry, ['b']);
  assert.equal(study.finished(result), cards.length);
  assert.deepEqual(initial.queue, cards);
  assert.equal(study.answer(result, true), result);
});
test('A deterministic shuffle preserves every card and leaves the source order unchanged', () => {
  const source = Array.from({ length: 40 }, (_, i) => i);
  const baseline = [...source];
  const shuffled = study.shuffle(source, () => 0.5);
  assert.notDeepEqual(shuffled, baseline);
  assert.deepEqual(shuffled.sort((a, b) => a - b), baseline);
  assert.deepEqual(source, baseline);
});
