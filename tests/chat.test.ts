/** Chat bubbles (src/comms/chatRuns.ts, src/comms/ChatBubbles.tsx): runs, day lines, the order, and every chat using them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RUN_MINUTES, chatRows, dayLabel, oldestFirst } from '../src/comms/chatRuns';

const at = (day: number, h: number, min: number, month = 11, year = 2026) => new Date(year, month, day, h, min).toISOString();
const msg = (id: string, authorId: string | null, createdAt: string) => ({ id, authorId, createdAt });
const NOW = new Date(2026, 11, 2, 15, 0);
const marks = (rows: ReturnType<typeof chatRows>) =>
  rows.map((r) => (r.kind === 'day' ? `[${r.label}]` : `${r.key}:${r.first ? 'F' : ''}${r.last ? 'L' : ''}`));

test("a person's messages close together are one run: name and time on its first, picture and tail on its last", () => {
  const rows = chatRows([
    msg('a', 'ann', at(2, 9, 0)),
    msg('b', 'ann', at(2, 9, 3)),
    msg('c', 'ann', at(2, 9, 3 + RUN_MINUTES + 1)),   // too long after: a new run
    msg('d', 'bob', at(2, 9, 10)),
    msg('e', 'ann', at(2, 9, 11)),                     // someone else wrote in between: a new run
  ], NOW);
  assert.deepEqual(marks(rows), ['[Today]', 'a:F', 'b:L', 'c:FL', 'd:FL', 'e:FL']);
});

test('a new day gets its own line and starts a new run', () => {
  const rows = chatRows([msg('a', 'ann', at(1, 23, 58)), msg('b', 'ann', at(2, 0, 1))], NOW);
  assert.deepEqual(marks(rows), ['[Yesterday]', 'a:FL', '[Today]', 'b:FL']);
});

test('anonymous messages never run together (they may be different people)', () => {
  const rows = chatRows([msg('a', null, at(2, 9, 0)), msg('b', null, at(2, 9, 1))], NOW);
  assert.deepEqual(marks(rows), ['[Today]', 'a:FL', 'b:FL']);
});

test('day lines read Today, Yesterday, the weekday this week, then the date', () => {
  assert.equal(dayLabel(at(2, 8, 0), NOW), 'Today');
  assert.equal(dayLabel(at(1, 8, 0), NOW), 'Yesterday');
  const weekday = new Date(2026, 10, 29).toLocaleDateString('en-US', { weekday: 'long' });
  assert.equal(dayLabel(at(29, 8, 0, 10), NOW), weekday);
  assert.match(dayLabel(at(20, 8, 0, 10), NOW), /^[A-Z][a-z]{2}, Nov 20$/);
  assert.match(dayLabel(at(20, 8, 0, 10, 2025), NOW), /Nov 20, 2025$/);
});

test("a group's posts (pinned first, newest first) are shown oldest first, pinned ones in their place", () => {
  const posts = [
    { ...msg('pinned-old', 'ann', at(1, 9, 0)), pinned: true },
    { ...msg('new', 'bob', at(2, 10, 0)), pinned: false },
    { ...msg('mid', 'ann', at(2, 9, 0)), pinned: false },
  ];
  assert.deepEqual(oldestFirst(posts).map((p) => p.id), ['pinned-old', 'mid', 'new']);
  assert.deepEqual(posts.map((p) => p.id), ['pinned-old', 'new', 'mid'], 'the list it was given stays as it was');
});

test('every group chat draws the same bubbles, and none draws its own', () => {
  const chats = ['src/comms/GroupChat.tsx', 'app/volunteer/[id].tsx', 'app/board/[id]/chat.tsx', 'src/sports/team/TeamChat.tsx'];
  for (const file of chats) {
    const src = readFileSync(file, 'utf8');
    assert.match(src, /<ChatBubbles\b|<ChatRowView\b/, `${file} uses ChatBubbles`);
    assert.doesNotMatch(src, /borderBottom(Right|Left)Radius: mine/, `${file} draws its own bubbles`);
  }
  assert.match(readFileSync('app/group/[id]/index.tsx', 'utf8'), /<GroupChat\b/, 'Group Chat mode is texting style');
});

test('every chat has the gold stripe between its messages and its typing area', () => {
  const chats = ['app/group/[id]/index.tsx', 'src/comms/GroupChat.tsx', 'app/volunteer/[id].tsx', 'app/board/[id]/chat.tsx',
    'src/sports/team/TeamChat.tsx'];
  for (const file of chats) assert.match(readFileSync(file, 'utf8'), /CHAT_STRIPE/, `${file} has the gold stripe`);
});
