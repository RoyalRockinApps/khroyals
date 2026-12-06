/**
 * App data API. Every screen talks to this module only, so swapping in a live
 * backend later means replacing these function bodies with fetch() calls —
 * screens don't change.
 *
 * Site content (content/site) is the real khroyals.com content, imported by
 * `npm run import-site`. Royals Connect (mock-db/comms) is still demo data.
 */
import site from '@school/content/site/site.json';
import home from '@school/content/site/home.json';
import news from '@school/content/site/news.json';
import calendar from '@school/content/site/calendar.json';
import pageIndex from '@school/content/site/pages/index.json';
import { pages } from '@school/content/site/pages';

import usersDb from '../../mock-db/comms/users.json';
import groupsDb from '../../mock-db/comms/groups.json';
import membershipsDb from '../../mock-db/comms/memberships.json';
import postsDb from '../../mock-db/comms/posts.json';
import commentsDb from '../../mock-db/comms/comments.json';
import auditDb from '../../mock-db/comms/audit-log.json';

import type { ChatPlan, Comment, Group, GroupSettings, Membership, Post, RsvpAnswer, User } from '../comms/types';
import type { Article, CalendarEvent, NavItem, SitePage } from '../site/types';
import { can, canComment, canEditSettings, canModerate, type Context } from '../comms/permissions';
import { muteUntil } from '../comms/mute';

export const USE_MOCK = true;
export const API_BASE = 'https://api.khroyals.example/v1';
const LATENCY_MS = 250;
const delay = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(structuredClone(v)), LATENCY_MS));

// ---------------- Site content ----------------
const aliases: Record<string, string> = pageIndex.aliases;
/** Resolve a site path segment ("plan-a-visit") to a page id, following redirects. */
export const resolvePageId = (slug: string): string | null => {
  const id = aliases[slug] ?? slug;
  return pages[id] ? id : null;
};

export const getSite = () => delay({ ...site, navigation: site.navigation as NavItem[] });
export const getHome = () => delay(home as unknown as SitePage);
export function getPage(id: string) {
  const pid = resolvePageId(id);
  return pid ? delay(pages[pid]) : Promise.reject(new Error('Page not found.'));
}
export const getNews = () => delay({ categories: news.categories, articles: news.articles as unknown as Article[] });
export const getArticle = (slug: string) =>
  delay((news.articles as unknown as Article[]).find((a) => a.slug === slug) ?? null);
export const getCalendar = () => delay({ ...calendar, events: calendar.events as CalendarEvent[] });

// ---------------- Comms (in-memory, mutable) ----------------
const db = {
  users: usersDb.users as User[],
  groups: groupsDb.groups as unknown as Group[],
  memberships: membershipsDb.memberships as Membership[],
  posts: postsDb.posts as unknown as Post[],
  comments: commentsDb.comments as Comment[],
  audit: auditDb.events as { id: string; groupId?: string; actorId?: string; action: string; targetId?: string; at: string; detail?: unknown }[],
};
let currentUserId = 'u-eng';
export const setCurrentUser = (id: string) => { currentUserId = id; };
export const me = () => db.users.find((u) => u.id === currentUserId)!;

function ctx(groupId: string): Context {
  const group = db.groups.find((g) => g.id === groupId)!;
  const membership = db.memberships.find((m) => m.groupId === groupId && m.userId === currentUserId) ?? null;
  const last = db.posts.filter((p) => p.groupId === groupId && p.authorId === currentUserId)
    .map((p) => new Date(p.createdAt)).sort((a, b) => +b - +a)[0];
  return { user: me(), group, membership, lastPostAt: last ?? null };
}

export const listUsers = () => delay(db.users);
export const getUser = (id: string) => db.users.find((u) => u.id === id);

export function listMyGroups() {
  const mine = new Set(db.memberships.filter((m) => m.userId === currentUserId).map((m) => m.groupId));
  const admin = me().schoolRole === 'admin';
  return delay(db.groups.filter((g) => admin || mine.has(g.id)));
}

export function getGroup(groupId: string) {
  const c = ctx(groupId);
  const mod = canModerate(c);
  const posts = db.posts
    .filter((p) => p.groupId === groupId && (p.status === 'published' || (mod && p.status !== 'removed') || p.authorId === currentUserId))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || +new Date(b.createdAt) - +new Date(a.createdAt));
  return delay({
    group: c.group,
    myRole: c.membership?.role ?? (me().schoolRole === 'admin' ? 'owner' : null),
    pushMutedUntil: c.membership ? c.membership.pushMutedUntil ?? null : undefined,
    posts,
    members: db.memberships.filter((m) => m.groupId === groupId),
    abilities: {
      post: can(c, 'post'), askQuestion: can(c, 'askQuestion'), react: can(c, 'react'), comment: can(c, 'comment'),
      createPolls: can(c, 'createPolls'), attachFiles: can(c, 'attachFiles'), pin: can(c, 'pin'),
      moderate: mod, editSettings: canEditSettings(c), createEvents: false,
    },
  });
}

export const getComments = (postId: string) => delay(db.comments.filter((c) => c.postId === postId));
export const commentCounts = (postIds: string[]) => {
  const counts: Record<string, number> = {};
  for (const c of db.comments) if (postIds.includes(c.postId) && c.status !== 'removed') counts[c.postId] = (counts[c.postId] ?? 0) + 1;
  return delay(counts);
};

export function createPost(groupId: string, input: Pick<Post, 'kind' | 'body' | 'title'> & {
  anonymous?: boolean; pollOptions?: string[];
  event?: { startsOn: string; startTime?: string; endTime?: string; location?: string }; slots?: { label: string; spots: number }[];
  listDay?: string;
}) {
  const c = ctx(groupId);
  const d = input.kind === 'question' ? can(c, 'askQuestion') : can(c, 'post');
  if (!d.allowed) return Promise.reject(new Error(d.reason));
  if ((input.pollOptions || input.event || input.slots) && !can(c, 'createPolls').allowed) return Promise.reject(new Error(can(c, 'createPolls').reason));
  const id = `p-${Date.now()}`;
  const post: Post = {
    id, groupId, authorId: input.anonymous && c.group.settings.allowAnonymousQuestions ? null : currentUserId,
    kind: input.pollOptions ? 'poll' : input.kind, title: input.title, body: input.body, attachments: [], status: d.needsApproval ? 'pending' : 'published',
    pinned: false, commentsLocked: false, score: 0, reactions: {}, createdAt: new Date().toISOString(),
    poll: input.pollOptions ? { question: input.title ?? '', options: input.pollOptions.map((label, i) => ({ id: `${id}-o${i}`, label, votes: [] })) } : undefined,
    event: input.event ? { ...input.event, going: 0, maybe: 0, no: 0, goingNames: [] } : undefined,
    slots: input.slots?.map((s, i) => ({ id: `${id}-s${i}`, label: s.label, spots: s.spots, people: [] })),
    listDay: input.slots ? input.listDay : undefined,
  };
  db.posts.push(post);
  return delay(post);
}

// The demo's answers to events, by post and person.
const demoRsvps = new Map<string, Map<string, RsvpAnswer>>();
const shortName = (id: string) => { const u = db.users.find((x) => x.id === id); return u ? `${u.firstName} ${u.lastName.slice(0, 1)}.` : 'Someone'; };

/** The demo's event_rsvp. */
export function eventRsvp(postId: string, answer: RsvpAnswer | null) {
  const post = db.posts.find((p) => p.id === postId);
  if (!post?.event) return Promise.reject(new Error('Event not found.'));
  const answers = demoRsvps.get(postId) ?? new Map<string, RsvpAnswer>();
  demoRsvps.set(postId, answers);
  if (answer) answers.set(currentUserId, answer); else answers.delete(currentUserId);
  const all = [...answers.entries()];
  post.event = { ...post.event, going: all.filter(([, a]) => a === 'going').length, maybe: all.filter(([, a]) => a === 'maybe').length,
    no: all.filter(([, a]) => a === 'no').length, goingNames: all.filter(([, a]) => a === 'going').map(([u]) => shortName(u)),
    mine: answers.get(currentUserId) };
  return delay(undefined);
}

const slotOf = (slotId: string) => db.posts.flatMap((p) => p.slots ?? []).find((s) => s.id === slotId);

/** The demo's signup_claim. */
export function signupClaim(slotId: string) {
  const slot = slotOf(slotId);
  if (!slot) return Promise.reject(new Error('That line isn’t on the list anymore.'));
  if (slot.people.some((p) => p.id === currentUserId)) return delay(undefined);
  const day = db.posts.find((p) => p.slots?.includes(slot))?.listDay;
  if (day && day < new Date().toISOString().slice(0, 10)) return Promise.reject(new Error('This list’s day has passed.'));
  if (slot.people.length >= slot.spots) return Promise.reject(new Error('Somebody just took the last spot.'));
  slot.people = [...slot.people, { id: currentUserId, name: shortName(currentUserId) }];
  return delay(undefined);
}

/** The demo's my_chat_plans: the events said Going or Maybe to, and the lines taken, in the groups the demo person is in. */
export function myChatPlans(from: string, to: string): Promise<ChatPlan[]> {
  const month = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const plans: ChatPlan[] = [];
  for (const p of db.posts) {
    const group = db.groups.find((g) => g.id === p.groupId);
    if (!group || p.status !== 'published' || !db.memberships.some((m) => m.groupId === p.groupId && m.userId === currentUserId)) continue;
    const base = { postId: p.id, groupId: group.id, group: group.name, title: p.title };
    const mine = p.event?.mine;
    if (p.event && (mine === 'going' || mine === 'maybe') && p.event.startsOn >= from && p.event.startsOn <= to) {
      plans.push({ ...base, kind: 'event', key: `e:${p.id}`, day: p.event.startsOn, startTime: p.event.startTime, endTime: p.event.endTime,
        location: p.event.location, answer: mine });
    }
    const inRange = p.listDay ? p.listDay >= from && p.listDay <= to : p.createdAt > month;
    for (const sl of inRange ? p.slots ?? [] : []) {
      if (sl.people.some((x) => x.id === currentUserId)) plans.push({ ...base, kind: 'line', key: `l:${sl.id}`, day: p.listDay, label: sl.label });
    }
  }
  return delay(plans.sort((a, b) => (a.day ?? '').localeCompare(b.day ?? '') || (a.startTime ?? '').localeCompare(b.startTime ?? '')));
}

/** The demo's signup_unclaim. */
export function signupUnclaim(slotId: string, userId?: string) {
  const slot = slotOf(slotId);
  if (slot) slot.people = slot.people.filter((p) => p.id !== (userId ?? currentUserId));
  return delay(undefined);
}

/** The demo's group_mute: keep a group's notifications off your phone for a while (src/comms/mute.ts). */
export function muteGroup(groupId: string, minutes: number | null) {
  const m = db.memberships.find((x) => x.groupId === groupId && x.userId === currentUserId);
  if (!m) return Promise.reject(new Error("You're not in this group."));
  m.pushMutedUntil = muteUntil(minutes);
  return delay(m.pushMutedUntil);
}

export function addComment(postId: string, body: string) {
  const post = db.posts.find((p) => p.id === postId)!;
  const d = canComment(ctx(post.groupId), post);
  if (!d.allowed) return Promise.reject(new Error(d.reason));
  const c: Comment = { id: `c-${Date.now()}`, postId, parentCommentId: null, authorId: currentUserId, body, status: 'published', isAnswer: false, score: 0, createdAt: new Date().toISOString() };
  db.comments.push(c);
  return delay(c);
}

export function moderatePost(postId: string, action: 'approve' | 'reject' | 'remove' | 'pin' | 'lockComments') {
  const post = db.posts.find((p) => p.id === postId)!;
  if (!canModerate(ctx(post.groupId))) return Promise.reject(new Error('Not a moderator.'));
  if (action === 'approve') post.status = 'published';
  if (action === 'reject') post.status = 'rejected';
  if (action === 'remove') post.status = 'removed';
  if (action === 'pin') post.pinned = !post.pinned;
  if (action === 'lockComments') post.commentsLocked = !post.commentsLocked;
  db.audit.push({ id: `a-${Date.now()}`, groupId: post.groupId, actorId: currentUserId, action: `post.${action}`, targetId: postId, at: new Date().toISOString() });
  return delay(post);
}

export function updateGroupSettings(groupId: string, patch: Partial<GroupSettings>) {
  const c = ctx(groupId);
  if (!canEditSettings(c)) return Promise.reject(new Error('Only owners can change settings.'));
  c.group.settings = { ...c.group.settings, ...patch, permissions: { ...c.group.settings.permissions, ...(patch.permissions ?? {}) } };
  db.audit.push({ id: `a-${Date.now()}`, groupId, actorId: currentUserId, action: patch.locked !== undefined ? (patch.locked ? 'group.locked' : 'group.unlocked') : 'settings.updated', detail: patch, at: new Date().toISOString() });
  return delay(c.group);
}

export function createGroup(g: Omit<Group, 'id' | 'createdAt' | 'createdBy'>) {
  const group: Group = { ...g, id: `g-${Date.now()}`, createdAt: new Date().toISOString(), createdBy: currentUserId };
  db.groups.push(group);
  db.memberships.push({ groupId: group.id, userId: currentUserId, role: 'owner', source: 'manual', joinedAt: group.createdAt });
  return delay(group);
}
