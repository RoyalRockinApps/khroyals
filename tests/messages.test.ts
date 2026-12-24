/** Messages (src/comms/conversations.ts, src/comms/messages.ts, app/messages): links, counts, times and the way in. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { conversationHref, KIND_ICON, KIND_LABEL, newConversations, newMessageChoices, whenLabel } from '../src/comms/conversations';
import type { Conversation, ConversationKind } from '../src/api/chats';

const KINDS: ConversationKind[] = ['group', 'board', 'team', 'volunteer', 'teacher', 'parents', 'question'];

/** The app/ file a link opens, or null: each segment is either a folder or a [param]. */
function routeFile(href: string): string | null {
  let dir = 'app';
  const parts = href.split('?')[0].split('/').filter(Boolean);
  for (const [i, part] of parts.entries()) {
    const last = i === parts.length - 1;
    const named = last && existsSync(`${dir}/${part}.tsx`) ? `${dir}/${part}.tsx` : null;
    if (named) return named;
    if (existsSync(`${dir}/${part}`)) { dir = `${dir}/${part}`; continue; }
    if (last && existsSync(`${dir}/[id].tsx`)) return `${dir}/[id].tsx`;
    if (existsSync(`${dir}/[id]`)) { dir = `${dir}/[id]`; continue; }
    return null;
  }
  return existsSync(`${dir}/index.tsx`) ? `${dir}/index.tsx` : null;
}

test('every kind of conversation opens the chat, thread or question itself', () => {
  for (const kind of KINDS) {
    const href = conversationHref({ kind, id: 'x1' });
    assert.ok(routeFile(href), `${kind}: ${href} is a screen`);
    assert.ok(KIND_LABEL[kind] && KIND_ICON[kind], kind);
  }
  assert.equal(routeFile(conversationHref({ kind: 'board', id: 'b' })), 'app/board/[id]/chat.tsx');
  assert.equal(routeFile(conversationHref({ kind: 'group', id: 'g' })), 'app/group/[id]/index.tsx');
  assert.equal(conversationHref({ kind: 'parents', id: 't' }), '/teachers/t?family=1');
  // The database's kinds are the app's.
  const sql = readFileSync('supabase/migrations/20261203000100_messages_inbox.sql', 'utf8');
  const fromSql = new Set([...sql.matchAll(/select '(\w+)'(?:::text as kind)?, /g)].map((m) => m[1]));
  assert.deepEqual([...fromSql].sort(), [...KINDS].sort());
});

test("the chat icon counts conversations with something new, leaving out muted ones", () => {
  const c = (unread: number, muted = false) => ({ unread, muted }) as Conversation;
  assert.equal(newConversations(null), 0);
  assert.equal(newConversations([c(3), c(0), c(1), c(5, true)]), 2);
});

test('times: today\'s by the clock, then Yesterday, the weekday, the date', () => {
  const now = new Date(2026, 11, 3, 15, 0);
  assert.match(whenLabel(new Date(2026, 11, 3, 9, 5).toISOString(), now), /^9:05\s?AM$/);
  assert.equal(whenLabel(new Date(2026, 11, 2, 20, 0).toISOString(), now), 'Yesterday');
  assert.equal(whenLabel(new Date(2026, 11, 1, 8, 0).toISOString(), now), 'Tue');
  assert.equal(whenLabel(new Date(2026, 10, 20, 8, 0).toISOString(), now), 'Nov 20');
  assert.equal(whenLabel(new Date(2025, 10, 20, 8, 0).toISOString(), now), 'Nov 20, 2025');
});

test('the way in: a chat icon beside every tab\'s bell, and opening a group or question marks it read', () => {
  const tabs = readFileSync('app/(tabs)/_layout.tsx', 'utf8');
  assert.match(tabs, /headerRight: \(\) => <HeaderButtons \/>/);
  assert.match(tabs, /<MessagesButton \/><NotificationsButton \/>/);
  assert.match(tabs, /router\.push\('\/messages'\)/);
  assert.match(tabs, /useFocusEffect\(useCallback\(\(\) => \{ loadMessages\(\); \}/, 'back from a conversation, the count is fresh');
  assert.match(readFileSync('app/group/[id]/index.tsx', 'utf8'), /useMarkRead\('group', id,/);
  assert.match(readFileSync('app/questions/[id].tsx', 'utf8'), /useMarkRead\('question', /);
  assert.match(readFileSync('src/comms/unread.ts', 'utf8'), /refreshMessages\(\)/, 'what refreshes the bell refreshes Messages');
  assert.match(readFileSync('src/comms/unread.ts', 'utf8'), /onAuthChange\(\(\) => \{[\s\S]*?loadMessages\(\)/, 'signing in loads theirs');
  assert.match(readFileSync('src/accountCleanup.ts', 'utf8'), /const inMemory = \[[^\]]*\bclearMessages\b/, 'the account leaving forgets the last list');
  assert.match(readFileSync('src/api/chats.ts', 'utf8'), /if \(!current\) return \[\];\n  const rows = await rpc\('my_conversations'/, 'signed out: nothing');
});

test("the + on Messages offers only the ways this person can start a conversation, each opening a screen", () => {
  const keys = (role: string, children = 0, sections = 0, pending = false) =>
    newMessageChoices({ schoolRole: role, pending }, { children, sections }).map((c) => c.key);
  assert.deepEqual(keys('student'), ['teacher', 'school']);
  assert.deepEqual(keys('parent', 2), ['children', 'school']);
  assert.deepEqual(keys('teacher', 0, 3), ['students', 'parents', 'school']);
  assert.deepEqual(keys('teacher', 1, 3), ['students', 'parents', 'children', 'school'], 'a teacher who is a parent too');
  assert.deepEqual(keys('staff'), ['school'], 'no classes, no children: just Ask the School');
  assert.deepEqual(keys('family', 2), [], 'Family accounts write to nobody here');
  assert.deepEqual(keys('substitute', 0, 2), [], 'nor do substitutes');
  assert.deepEqual(keys('parent', 1, 0, true), [], 'nor accounts waiting for approval');
  assert.deepEqual(newMessageChoices(null, { children: 0, sections: 0 }), []);
  for (const c of newMessageChoices({ schoolRole: 'teacher' }, { children: 1, sections: 1 })) assert.ok(routeFile(c.href), `${c.key}: ${c.href}`);
  assert.match(readFileSync('app/messages/index.tsx', 'utf8'), /headerRight: choices\.length \?/, 'no + when there is nothing to offer');
});

test("the Folder's + messages a teacher in Ask the Teacher; old Note to a teacher links land there", () => {
  assert.match(readFileSync('src/schoolForms/MainFolder.tsx', 'utf8'), /label="Message a teacher" onPress=\{\(\) => go\('\/teachers\?show=children'/);
  assert.match(readFileSync('app/forms/to-teacher.tsx', 'utf8'), /<Redirect href=\{\{ pathname: '\/teachers', params: \{ show: 'children' \} \}\} \/>/);
  // A teacher answers an old note in the conversation with the child's parents, not with a note into the Folder.
  const from = readFileSync('app/forms/from-parent/[id].tsx', 'utf8');
  assert.match(from, /pathname: '\/teachers\/\[id\]', params: \{ id: 'new', student: note\.studentId, teacher: me\.id, family: '1'/);
  assert.doesNotMatch(from, /\/forms\/write/);
  assert.match(readFileSync('src/schoolForms/StaffFolder.tsx', 'utf8'), /familyConversations\(\)/, 'From parents lists the conversations');
});
