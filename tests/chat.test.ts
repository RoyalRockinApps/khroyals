/** Chat bubbles (src/comms/chatRuns.ts, src/comms/ChatBubbles.tsx): runs, day lines, the order, and every chat using them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RUN_MINUTES, chatRows, dayLabel, oldestFirst } from '../src/comms/chatRuns';
import { POST_KIND, answered, boxHint, emptyNote, offersFirstReply, repliesLabel } from '../src/comms/groupStyles';
import { notificationHref } from '../src/comms/inbox';
import { aboutOpenChat, setOpenChat } from '../src/comms/openChat';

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

test('every chat draws the same bubbles, and none draws its own', () => {
  const chats = ['src/comms/GroupChat.tsx', 'app/volunteer/[id].tsx', 'app/board/[id]/chat.tsx', 'src/sports/team/TeamChat.tsx',
    'app/teachers/[id].tsx', 'app/questions/[id].tsx'];
  for (const file of chats) {
    const src = readFileSync(file, 'utf8');
    assert.match(src, /<ChatBubbles\b|<ChatRowView\b/, `${file} uses ChatBubbles`);
    assert.doesNotMatch(src, /borderBottom(Right|Left)Radius: mine/, `${file} draws its own bubbles`);
  }
  assert.match(readFileSync('app/group/[id]/index.tsx', 'utf8'), /<GroupChat\b/, 'Group Chat mode is texting style');
});

test('every group style reads like a chat: no post cards, no title box, one message box', () => {
  const screen = readFileSync('app/group/[id]/index.tsx', 'utf8');
  assert.match(screen, /<GroupChat\b/);
  assert.doesNotMatch(screen, /isChat|PostCard|<FlatList\b/, 'no style draws its own list of cards');
  assert.doesNotMatch(screen, /placeholder=\{?[^}]*'(Question )?[Tt]itle'/, 'no title box');
  assert.equal(screen.match(/<ChatComposer\b/g)?.length, 1, 'the same message box for every style');
});

test('what still differs by style: the kind of post, the box hint, the empty note, and Q&A answers', () => {
  assert.deepEqual(POST_KIND, { chat: 'message', forum: 'thread', broadcast: 'announcement', qa: 'thread' });
  assert.equal(boxHint('chat', 'Room Parents', false), 'Message Room Parents');
  assert.equal(boxHint('forum', 'Robotics', false), 'Post to Robotics');
  assert.equal(boxHint('broadcast', 'Royals Announcements', false), 'Announce to Royals Announcements');
  assert.equal(boxHint('qa', 'Ask a Counselor', true), 'Ask a question…');
  assert.equal(emptyNote('qa', true), 'No questions yet. Ask the first one!');
  assert.equal(emptyNote('qa', false), 'No questions yet.', 'no nudge for someone who may not ask');
  assert.equal(emptyNote('broadcast', true), 'No announcements yet.');
  assert.equal(answered('qa', { kind: 'question' }), true);
  assert.equal(answered('qa', { kind: 'thread' }), false, "a moderator's post in Q&A gets replies");
  assert.equal(answered('chat', { kind: 'question' }), false);
  assert.equal(repliesLabel(1, true), '1 answer');
  assert.equal(repliesLabel(3, false), '3 replies');
  assert.equal(offersFirstReply('forum', { kind: 'thread' }), true);
  assert.equal(offersFirstReply('qa', { kind: 'question' }), true);
  assert.equal(offersFirstReply('chat', { kind: 'message' }), false, 'in a chat, replying is in the long press');
  assert.equal(offersFirstReply('broadcast', { kind: 'announcement' }), false);
});

test('every chat has the gold stripe between its messages and its typing area', () => {
  const chats = ['app/group/[id]/index.tsx', 'src/comms/GroupChat.tsx', 'app/volunteer/[id].tsx', 'app/board/[id]/chat.tsx',
    'src/sports/team/TeamChat.tsx', 'app/teachers/[id].tsx', 'app/questions/[id].tsx'];
  for (const file of chats) assert.match(readFileSync(file, 'utf8'), /CHAT_STRIPE/, `${file} has the gold stripe`);
});

test("a chat's notification opens the chat itself, not the board, activity or opportunity around it", () => {
  assert.equal(notificationHref({ chat: 'board', chatId: 'b1' }), '/board/b1/chat');
  assert.equal(notificationHref({ chat: 'team', chatId: 's1' }), '/activities/s1?tab=chat');
  assert.equal(notificationHref({ chat: 'volunteer', chatId: 'o1' }), '/volunteer/o1?chat=1');
});

test('the class, team and Volunteer chats mark what you read and have the mute bell for the people in them', () => {
  for (const file of ['app/board/[id]/chat.tsx', 'app/activities/[id].tsx', 'app/volunteer/[id].tsx']) {
    assert.match(readFileSync(file, 'utf8'), /useChatStatus\('(board|team|volunteer)'/, `${file} marks the chat read`);
  }
  for (const file of ['app/board/[id]/chat.tsx', 'src/sports/team/TeamChat.tsx', 'app/volunteer/[id].tsx']) {
    assert.match(readFileSync(file, 'utf8'), /<ChatMuteButton\b/, `${file} has the mute bell`);
  }
  const migration = readFileSync('supabase/migrations/20261203000099_chat_notifications.sql', 'utf8');
  for (const send of ['board_chat_send', 'sport_chat_send', 'volunteer_send']) {
    assert.match(migration, new RegExp(`function public\\.${send}[\\s\\S]*?perform app\\.chat_notify\\(`), `${send} tells the chat`);
  }
});

test("a push about the chat on screen stays quiet; any other still pops up", () => {
  const leave = setOpenChat('board', 'b1');
  assert.equal(aboutOpenChat({ chat: 'board', chatId: 'b1' }), true);
  assert.equal(aboutOpenChat({ chat: 'board', chatId: 'b2' }), false, 'another class chat');
  assert.equal(aboutOpenChat({ chat: 'team', chatId: 'b1' }), false, 'another kind of chat');
  assert.equal(aboutOpenChat({ groupId: 'b1' }), false, 'not a chat');
  assert.equal(aboutOpenChat(undefined), false);
  const other = setOpenChat('team', 't1');
  leave();   // leaving the first doesn't close the one opened since
  assert.equal(aboutOpenChat({ chat: 'team', chatId: 't1' }), true);
  other();
  assert.equal(aboutOpenChat({ chat: 'team', chatId: 't1' }), false, 'left: it pops up again');
  assert.match(readFileSync('src/comms/push.ts', 'utf8'), /aboutOpenChat\(n\.request\.content\.data\)/, 'the push handler asks');
});

test("a group on screen keeps its new posts quiet, but not replies, notices to its members, alerts or announcements", () => {
  const leave = setOpenChat('group', 'g1');
  assert.equal(aboutOpenChat({ groupId: 'g1', postId: 'p1' }), true, 'a new post');
  assert.equal(aboutOpenChat({ groupId: 'g2', postId: 'p1' }), false, 'another group');
  assert.equal(aboutOpenChat({ groupId: 'g1', postId: 'p1', commentId: 'c1', reply: true }), false, 'a reply is behind a long press');
  assert.equal(aboutOpenChat({ groupId: 'g1' }), false, 'a notice sent to its members');
  assert.equal(aboutOpenChat({ groupId: 'g1', postId: 'p1', announcementId: 'a1' }), false, 'an announcement');
  assert.equal(aboutOpenChat({ groupId: 'g1', postId: 'p1', alertId: 'x1', level: 'critical' }), false, 'an alert');
  assert.equal(aboutOpenChat({ chat: 'group', chatId: 'g1', alertId: 'x1' }), false);
  leave();
  assert.equal(aboutOpenChat({ groupId: 'g1', postId: 'p1' }), false, 'left: it pops up again');
  assert.match(readFileSync('app/group/[id]/index.tsx', 'utf8'), /useFocusEffect\(useCallback\(\(\) => \(id \? setOpenChat\('group', id\)/);
});
