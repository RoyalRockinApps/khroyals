import { subscribeChanges } from './realtime';
/** groups: internal API implementation. Screens import the connect facade. */
import { jsonValue } from './validation';
import { abilitiesSchema, chatPlansSchema, groupRole, postExtrasSchema } from './schemas';
import type { ChatPlan, Comment, Group, GroupRole, GroupSettings, Post, PostEvent, RsvpAnswer, SignupSlot } from '../comms/types';
import type { Json } from './database.types';
import * as mock from './mockApi';
import { live, run, sb, rpc } from './client';
import { current } from './session';
import { toComment, toGroup, toPost } from './mappers';
import type { Abilities, GroupView, Member } from './types';

export async function listMyGroups(): Promise<Group[]> {
  if (!live) return mock.listMyGroups();
  return (await rpc('my_groups')).map(toGroup);
}

/** Groups the person can discover but hasn't joined (open/school-visible); not archived or hidden ones. */
export async function listDiscoverableGroups(): Promise<Group[]> {
  if (!live) return [];
  const [my, hidden] = await Promise.all([listMyGroups(), listHiddenGroups()]);
  const mine = new Set([...my, ...hidden].map((g) => g.id));
  return (await run(sb().from('groups').select('*').is('archived_at', null).order('name'))).map(toGroup).filter((g) => !mine.has(g.id));
}

/** Groups the person hid from their own list. */
export async function listHiddenGroups(): Promise<Group[]> {
  if (!live) return [];
  return (await rpc('my_hidden_groups')).map(toGroup);
}

/** Archived groups the person can restore or delete (their owners, and groups.manage). */
export async function listArchivedGroups(): Promise<Group[]> {
  if (!live) return [];
  return (await rpc('archived_groups')).map(toGroup);
}

/** This school year's grade chats, for groups.manage holders, who moderate them without being in them (empty for anyone else). */
export async function listGradeChats(): Promise<Group[]> {
  if (!live) return [];
  return (await rpc('grade_chats')).map(toGroup);
}

/** Take a group out of your own list, or put it back. */
export async function hideGroup(groupId: string, hidden: boolean) { await rpc('group_hide', { p_group: groupId, p_hidden: hidden }); }

/** Owners: archive a group (gone for everyone else, restorable) or restore it. */
export async function archiveGroup(groupId: string, archived: boolean) { await rpc('group_archive', { p_group: groupId, p_archived: archived }); }

/** Owners: delete an archived group for good; `name` is the group's name, typed to confirm. */
export async function deleteGroup(groupId: string, name: string) { await rpc('group_delete', { p_group: groupId, p_name: name }); }

export async function getGroup(id: string): Promise<GroupView> {
  if (!live) {
    const d = await mock.getGroup(id);
    return { group: d.group, myRole: d.myRole, posts: d.posts, abilities: d.abilities as Abilities, pushMutedUntil: d.pushMutedUntil };
  }
  const me = current?.id ?? '';
  const [g, abilities, posts, membership] = await Promise.all([
    run(sb().from('groups').select('*').eq('id', id).single()),
    rpc('group_abilities', { p_group: id }),
    run(sb().from('posts').select('*, reactions(emoji, user_id), poll_options(id, label, position, poll_votes(user_id))')
      .eq('group_id', id).neq('status', 'removed').order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(100)),
    run(sb().from('memberships').select('hidden_at, push_muted_until').eq('group_id', id).eq('user_id', me)),
  ]);
  const { role, ...rest } = abilitiesSchema.parse(abilities);
  const mine = membership[0];
  // Events and sign-up lists keep their details apart from the post; if those don't come, the group still opens.
  const none: ReturnType<typeof postExtrasSchema.parse> = {};
  const extras = posts.length
    ? await rpc('post_extras', { p_posts: posts.map((p) => p.id) }).then((x) => postExtrasSchema.parse(x)).catch(() => none)
    : none;
  return {
    group: toGroup(g), myRole: role, posts: posts.map((p) => ({ ...toPost(p), ...extras[p.id] })), abilities: rest,
    hidden: mine ? !!mine.hidden_at : null, pushMutedUntil: mine ? mine.push_muted_until : undefined,
  };
}

/** Keep the group's notifications off your phone for `minutes` (null: until you turn them back on), or unmute it (0). */
export async function muteGroup(groupId: string, minutes: number | null): Promise<string | null> {
  if (!live) return mock.muteGroup(groupId, minutes);
  return rpc('group_mute', minutes === null ? { p_group: groupId } : { p_group: groupId, p_minutes: minutes });
}

export async function getComments(postId: string): Promise<Comment[]> {
  if (!live) return mock.getComments(postId);
  return (await run(sb().from('comments').select('*').eq('post_id', postId).neq('status', 'removed').order('created_at'))).map(toComment);
}

/** How many replies each post has, for Group Chat's "N replies" (removed ones left out). */
export async function commentCounts(postIds: string[]): Promise<Record<string, number>> {
  if (!postIds.length) return {};
  if (!live) return mock.commentCounts(postIds);
  const rows = await run(sb().from('comments').select('post_id').in('post_id', postIds).neq('status', 'removed'));
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.post_id] = (counts[r.post_id] ?? 0) + 1;
  return counts;
}

/** What makes a post an event (Group Chat's + → Event): its day, and the times and place if given. */
export type NewPostEvent = { startsOn: string; startTime?: string; endTime?: string; location?: string };
/** A sign-up list's line before it's posted. */
export type NewSignupSlot = { label: string; spots: number };

/**
 * Post in a group: a message, or a poll (`pollOptions`), an event (`event`) or a sign-up list (`slots`, for `listDay`
 * if given), each named by `title`; `files` are photos, videos and PDFs already uploaded to the group's chat (sendWithFiles).
 */
export async function createPost(groupId: string, input: {
  kind: Post['kind']; body: string; title?: string; anonymous?: boolean; pollOptions?: string[];
  files?: Json; event?: NewPostEvent; slots?: NewSignupSlot[]; listDay?: string;
}) {
  if (!live) return mock.createPost(groupId, input);
  return toPost(await rpc('create_post', {
    p_group: groupId, p_kind: input.kind, p_body: input.body, p_title: input.title ?? null,
    p_anonymous: !!input.anonymous, p_poll_options: input.pollOptions?.length ? input.pollOptions : null,
    ...(input.files ? { p_files: input.files } : {}),
    ...(input.event ? { p_event: input.event as unknown as Json } : {}),
    ...(input.slots ? { p_slots: input.slots as unknown as Json } : {}),
    ...(input.slots && input.listDay ? { p_list_day: input.listDay } : {}),
  }));
}

/** The Planner's plans from group chats, from `from` to `to` (YYYY-MM-DD): events said Going or Maybe to, and lines taken. */
export async function myChatPlans(from: string, to: string): Promise<ChatPlan[]> {
  if (!live) return mock.myChatPlans(from, to);
  return chatPlansSchema.parse(await rpc('my_chat_plans', { p_from: from, p_to: to }));
}

/** Going, Maybe or Can't go to an event in a group's chat (null takes the answer back). */
export async function eventRsvp(postId: string, answer: RsvpAnswer | null) {
  if (!live) return mock.eventRsvp(postId, answer);
  await rpc('event_rsvp', { p_post: postId, p_answer: answer });
}

/** Take a line on a sign-up list. */
export async function signupClaim(slotId: string) {
  if (!live) return mock.signupClaim(slotId);
  await rpc('signup_claim', { p_slot: slotId });
}

/** Give your line back, or (the list's author, a moderator) take someone off it. */
export async function signupUnclaim(slotId: string, userId?: string) {
  if (!live) return mock.signupUnclaim(slotId, userId);
  await rpc('signup_unclaim', userId ? { p_slot: slotId, p_user: userId } : { p_slot: slotId });
}

export type { ChatPlan, PostEvent, SignupSlot };

export async function addComment(postId: string, body: string) {
  if (!live) return mock.addComment(postId, body);
  return toComment(await rpc('add_comment', { p_post: postId, p_body: body }));
}

export async function moderatePost(postId: string, action: 'approve' | 'reject' | 'remove' | 'pin' | 'lockComments') {
  if (!live) return mock.moderatePost(postId, action);
  await rpc('moderate_post', { p_post: postId, p_action: action });
}

export async function toggleReaction(postId: string, emoji: string) {
  if (!live) return;
  await rpc('toggle_reaction', { p_post: postId, p_emoji: emoji });
}

export async function votePoll(optionId: string) {
  if (!live) return;
  await rpc('vote_poll', { p_option: optionId });
}

export async function updateGroupSettings(groupId: string, patch: Partial<GroupSettings>) {
  if (!live) return mock.updateGroupSettings(groupId, patch);
  await rpc('update_group_settings', { p_group: groupId, p_patch: jsonValue(patch) });
}

export async function createGroup(g: Omit<Group, 'id' | 'createdAt' | 'createdBy'>): Promise<{ id: string }> {
  if (!live) return mock.createGroup(g);
  return rpc('create_group', {
    p_name: g.name, p_description: g.description, p_icon: g.icon, p_color: g.color, p_category: g.category,
    p_settings: jsonValue(g.settings), p_rules: jsonValue(g.assignmentRules), p_parent: g.parentGroupId ?? null,
  });
}

export async function joinGroup(groupId: string) { await rpc('join_group', { p_group: groupId }); }

export async function leaveGroup(groupId: string) { await rpc('leave_group', { p_group: groupId }); }

export async function listMembers(groupId: string): Promise<Member[]> {
  if (!live) return [];
  return (await run(sb().from('memberships').select('*').eq('group_id', groupId))).map((m) => ({
    userId: m.user_id, role: groupRole.parse(m.role), source: m.source, mutedUntil: m.muted_until, canPost: m.can_post,
  }));
}

export async function setMembership(groupId: string, userId: string, change: { role?: GroupRole; mutedUntil?: string | null; canPost?: boolean; remove?: boolean }) {
  await rpc('set_membership', {
    p_group: groupId, p_user: userId, p_role: change.role ?? null,
    p_muted_until: change.mutedUntil === null ? '-infinity' : change.mutedUntil ?? null,
    p_can_post: change.canPost ?? null, p_remove: !!change.remove,
  });
}

/** Live updates for one group: calls back whenever posts, replies or reactions change. */
export function subscribeGroup(groupId: string, onChange: () => void): () => void {
  return subscribeChanges('subscribeGroup', [{ event: '*', table: 'posts', filter: `group_id=eq.${groupId}` }, { event: '*', table: 'comments' }, { event: '*', table: 'reactions' }, { event: '*', table: 'poll_votes' }], onChange);
}
