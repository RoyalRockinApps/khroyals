/**
 * A Connect group, in every style (Group Chat, Discussion Board, Announcements, Q&A), texting style (ChatBubbles): the
 * newest message at the bottom, the group's card on top. Everything a post card offered is here: a title, a poll, an
 * event, a sign-up list, photos, videos and PDFs inside the bubble; pinned, waiting for approval, reactions and "N replies"
 * under it; and a long press for the rest (react, reply, follow replies, stats, and the moderators' approve, reject, pin,
 * close replies and remove). Replies open in a sheet. Discussion Boards and Q&A are about the replies, so a post there
 * with none yet shows Reply (Answer, for a question in Q&A) to whoever may write one; a Q&A question's replies are its
 * answers.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  Alert, FlatList, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View, type ViewToken,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  addComment, commentCounts, getComments, getUser, live, me, moderatePost, recordPostViews, toggleReaction, useBlocked, votePoll, type GroupView,
} from '../api/connect';
import { previewText } from '../chat/files';
import { confirmThen } from '../sports/team/parts';
import { C, Chip, P, s, useBottomInset, HEADING_GROWS } from '../ui';
import { CHAT_STRIPE, ChatBubbles, ChatComposer, ChatRowView, useStickToBottom, type ChatLook } from './ChatBubbles';
import { MenuSheet, type MenuItem } from './MenuSheet';
import { afterSheet, ReportSheet, reportItems, type Reportable } from './ReportSheet';
import { EventCard, SignupList } from './PostExtras';
import { chatRows, oldestFirst, type ChatRow } from './chatRuns';
import { answered, emptyNote, offersFirstReply, repliesLabel } from './groupStyles';
import type { Comment, Post } from './types';

export const QUICK_REACTIONS = ['👍', '❤️', '🎉', '🙏'];

type ChatPost = Post & { anonymous?: boolean };

const fail = (e: unknown) => Alert.alert('Not allowed', e instanceof Error ? e.message : String(e));
const nameOf = (p: { authorId: string | null; anonymous?: boolean }) => {
  if (!p.authorId || p.anonymous) return 'Anonymous';
  const u = getUser(p.authorId);
  return u ? `${u.firstName} ${u.lastName}`.trim() : 'Someone';
};
const personOf = (p: { authorId: string | null; anonymous?: boolean }) => (p.authorId && !p.anonymous ? getUser(p.authorId) : null);

export function GroupChat({ view, header, onChange, follows, onFollow }: {
  view: GroupView; header: ReactElement; onChange: () => void; follows: Set<string>; onFollow: (postId: string, on: boolean) => void;
}) {
  const { abilities } = view;
  const mode = view.group.settings.mode;
  const meId = me()?.id ?? null;
  // Messages from people this person blocked are left out (an anonymous one stays: hiding it would tell who wrote it).
  const blocked = useBlocked();
  const messages = useMemo(() => oldestFirst(view.posts as ChatPost[]).filter((p) => p.anonymous || !p.authorId || !blocked.has(p.authorId)),
    [view.posts, blocked]);
  const rows = useMemo(() => chatRows(messages), [messages]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [menu, setMenu] = useState<ChatPost | null>(null);
  const [thread, setThread] = useState<ChatPost | null>(null);
  const [reporting, setReporting] = useState<Reportable | null>(null);
  const { toBottom, ...stick } = useStickToBottom<FlatList<ChatRow<ChatPost>>>();

  const loadCounts = useCallback(() => commentCounts(messages.map((p) => p.id)).then(setCounts).catch(() => {}), [messages]);
  useEffect(() => { loadCounts(); }, [loadCounts]);

  // When your own message comes in, go down to it even if you'd scrolled up to read.
  const newest = messages.at(-1);
  const lastNewest = useRef(newest?.id);
  useEffect(() => {
    if (newest && newest.id !== lastNewest.current && newest.authorId === meId) toBottom();
    lastNewest.current = newest?.id;
  }, [newest, meId, toBottom]);

  // Count a view when a message is mostly on screen (for its author's stats).
  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => recordPostViews(
    viewableItems.flatMap((v) => { const row = v.item as ChatRow<ChatPost>; return row.kind === 'message' ? [row.m.id] : []; }),
  )).current;

  const canReact = live && abilities.react.allowed;
  const react = (p: ChatPost, emoji: string) => toggleReaction(p.id, emoji).then(onChange).catch(fail);
  const act = (p: ChatPost, a: Parameters<typeof moderatePost>[1]) => moderatePost(p.id, a).then(onChange).catch(fail);

  const look: ChatLook<ChatPost> = {
    meId,
    name: nameOf,
    person: personOf,
    action: (p) => ({ label: 'Message options', run: () => setMenu(p) }),
    heading: (p) => p.title,
    inside: (p) => {
      const pictures = p.attachments.filter((a) => a.type === 'image');
      if (!p.poll && !p.event && !p.slots && !pictures.length) return null;
      // Answering and taking lines work on demo data too (unlike reactions).
      const open = abilities.react.allowed && p.status === 'published';
      return (
        <View style={{ gap: 8 }}>
          {pictures.map((a) => <Image key={a.url} source={{ uri: a.url }} style={{ width: 220, height: 160, borderRadius: 12 }} accessibilityLabel="Picture" />)}
          {p.poll && <Poll p={p} canVote={canReact} onChange={onChange} />}
          {p.event && <EventCard p={p} event={p.event} canAnswer={open} onChange={onChange} />}
          {p.slots && (
            <SignupList p={p} slots={p.slots} meId={meId} canTake={open} canManage={abilities.moderate || (!!meId && p.authorId === meId)}
              onChange={onChange} />
          )}
        </View>
      );
    },
    below: (p, mine) => {
      const replies = counts[p.id] ?? 0;
      const reactions = Object.entries(p.reactions).filter(([, ids]) => ids.length);
      const pending = p.status === 'pending';
      const answers = answered(mode, p);
      const offer = !replies && abilities.comment.allowed && !p.commentsLocked && p.status === 'published' && offersFirstReply(mode, p);
      if (!replies && !offer && !reactions.length && !pending && p.status !== 'rejected' && !p.pinned) return null;
      return (
        <View style={[s.row, { flexWrap: 'wrap', gap: 6, paddingHorizontal: 4, justifyContent: mine ? 'flex-end' : 'flex-start' }]}>
          {p.pinned && <Text style={{ fontSize: 12, color: C.muted, fontWeight: '700' }}>📌 Pinned</Text>}
          {pending && <Chip label="Waiting for approval" color="#B45309" />}
          {p.status === 'rejected' && <Chip label="Rejected" color={C.danger} />}
          {pending && abilities.moderate && (
            <>
              <Text style={{ color: '#047857', fontWeight: '800' }} accessibilityRole="button" onPress={() => act(p, 'approve')}>Approve</Text>
              <Text style={{ color: C.danger, fontWeight: '800' }} accessibilityRole="button" onPress={() => act(p, 'reject')}>Reject</Text>
            </>
          )}
          {reactions.map(([emoji, ids]) => {
            const yours = !!meId && ids.includes(meId);
            return (
              <Pressable key={emoji} disabled={!canReact} onPress={() => react(p, emoji)} accessibilityRole="button"
                accessibilityLabel={`${emoji} ${ids.length}${yours ? ', yours' : ''}`}
                style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, borderWidth: 1,
                  borderColor: yours ? C.primary : C.outline, backgroundColor: yours ? `${C.primary}1A` : C.card }}>
                <Text style={{ fontSize: 13, color: C.ink }}>{emoji} {ids.length}</Text>
              </Pressable>
            );
          })}
          {(replies > 0 || offer) && (
            <Text style={{ color: C.primary, fontWeight: '700', fontSize: 13 }} accessibilityRole="button" onPress={() => setThread(p)}>
              💬 {replies ? repliesLabel(replies, answers) : answers ? 'Answer' : 'Reply'}
            </Text>
          )}
        </View>
      );
    },
  };

  const pinned = messages.filter((p) => p.pinned && p.status === 'published');
  return (
    <>
      <FlatList data={rows} keyExtractor={(r) => r.key} extraData={counts} {...stick} initialNumToRender={40}
        contentContainerStyle={[s.pad, { paddingBottom: 16 }]}
        onViewableItemsChanged={onViewable} viewabilityConfig={{ itemVisiblePercentThreshold: 60, minimumViewTime: 800 }}
        ListHeaderComponent={
          <View style={{ gap: 10, marginBottom: 4 }}>
            {header}
            {pinned.length > 0 && (
              <View style={{ gap: 6, padding: 12, borderRadius: 14, backgroundColor: '#FFF8E1', borderWidth: 1, borderColor: '#F5DFA0' }}>
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#8A6100', letterSpacing: 0.5 }}>📌 PINNED</Text>
                {pinned.map((p) => (
                  <Text key={p.id} style={{ color: C.ink }} numberOfLines={2}>
                    <Text style={{ fontWeight: '800' }}>{nameOf(p)}: </Text>{p.title ? `${p.title}. ` : ''}{previewText(p.body, p.files)}
                  </Text>
                ))}
              </View>
            )}
          </View>
        }
        ListEmptyComponent={<P muted>{emptyNote(mode, !view.group.archivedAt && (abilities.post.allowed || abilities.askQuestion.allowed))}</P>}
        renderItem={({ item }) => <ChatRowView row={item} look={look} />}
      />
      {menu && (
        <MessageMenu p={menu} view={view} replies={counts[menu.id] ?? 0} following={follows.has(menu.id)} onClose={() => setMenu(null)}
          onReact={(emoji) => react(menu, emoji)} onAct={(a) => act(menu, a)} onFollow={(on) => onFollow(menu.id, on)}
          onReplies={() => setThread(menu)} onReport={(r) => afterSheet(() => setReporting(r))} />
      )}
      {reporting && <ReportSheet m={reporting} onClose={() => setReporting(null)} />}
      {thread && <RepliesSheet p={thread} view={view} onClose={() => setThread(null)} onChange={() => { loadCounts(); onChange(); }} />}
    </>
  );
}

function Poll({ p, canVote, onChange }: { p: ChatPost; canVote: boolean; onChange: () => void }) {
  const myId = me()?.id;
  const options = p.poll?.options ?? [];
  const total = options.reduce((n, o) => n + o.votes.length, 0);
  return (
    <View style={{ gap: 6, minWidth: 220 }}>
      {options.map((o) => {
        const mine = !!myId && o.votes.includes(myId);
        const pct = total ? Math.round((o.votes.length / total) * 100) : 0;
        return (
          <Pressable key={o.id} disabled={!canVote} onPress={() => votePoll(o.id).then(onChange).catch(fail)} accessibilityRole="button"
            accessibilityLabel={`${o.label}: ${o.votes.length} ${o.votes.length === 1 ? 'vote' : 'votes'}${mine ? ', your vote' : ''}`}
            style={{ borderWidth: 1, borderColor: mine ? C.primary : C.outline, borderRadius: 10, padding: 9, overflow: 'hidden', backgroundColor: '#fff' }}>
            <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct}%`, backgroundColor: `${C.primary}1A` }} />
            <Text style={{ color: C.ink, fontWeight: mine ? '700' : '400' }}>{mine ? '✓ ' : ''}{o.label} · {o.votes.length} ({pct}%)</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A message's long press: react, reply, follow, stats, and the moderators' tools. */
function MessageMenu({ p, view, replies, following, onClose, onReact, onAct, onFollow, onReplies, onReport }: {
  p: ChatPost; view: GroupView; replies: number; following: boolean; onClose: () => void; onReact: (emoji: string) => void;
  onAct: (a: Parameters<typeof moderatePost>[1]) => void; onFollow: (on: boolean) => void; onReplies: () => void;
  onReport: (r: Reportable) => void;
}) {
  const { abilities } = view;
  const myId = me()?.id;
  const mod = abilities.moderate;
  const published = p.status === 'published';
  const canReply = abilities.comment.allowed && !p.commentsLocked && published;
  const answers = answered(view.group.settings.mode, p);
  const items: MenuItem[] = [];
  if (canReply || replies > 0) {
    items.push({ icon: 'chatbubble-outline', run: onReplies,
      label: replies ? `${answers ? 'Answers' : 'Replies'} (${replies})` : answers ? 'Answer' : 'Reply' });
  }
  if (live && published) items.push({ icon: following ? 'notifications' : 'notifications-off-outline', label: following ? 'Stop following replies' : 'Follow replies', run: () => onFollow(!following) });
  if (live && published && (mod || (!!myId && p.authorId === myId))) items.push({ icon: 'stats-chart-outline', label: 'Stats', run: () => router.push(`/post-stats/${p.id}`) });
  if (mod && p.status === 'pending') {
    items.push({ icon: 'checkmark-circle-outline', label: 'Approve', run: () => onAct('approve') });
    items.push({ icon: 'close-circle-outline', label: 'Reject', danger: true, run: () => onAct('reject') });
  }
  if (mod) {
    items.push({ icon: 'pin-outline', label: p.pinned ? 'Unpin' : 'Pin', run: () => onAct('pin') });
    items.push({ icon: p.commentsLocked ? 'lock-open-outline' : 'lock-closed-outline', label: p.commentsLocked ? 'Open replies' : 'Close replies', run: () => onAct('lockComments') });
    items.push({ icon: 'trash-outline', label: 'Remove', danger: true,
      run: () => confirmThen('Remove this message?', 'Everyone in the group stops seeing it.', 'Remove', () => onAct('remove')) });
  }
  // Report and Block, on someone else's message (an anonymous one is reported without its author, and can't be blocked).
  if (live && published) {
    const r: Reportable = { kind: 'post', id: p.id, authorId: p.anonymous ? null : p.authorId, authorName: nameOf(p) };
    items.push(...reportItems(r, myId ?? null, () => onReport(r)));
  }
  const canReact = live && abilities.react.allowed && published;
  const top = (
    <>
      <Text style={{ color: C.muted, marginBottom: 6 }} numberOfLines={2}>
        <Text style={{ fontWeight: '800', color: C.ink }}>{nameOf(p)}: </Text>{p.title ? `${p.title}. ` : ''}{previewText(p.body, p.files)}
      </Text>
      {canReact && (
        <View style={[s.row, { gap: 10, marginBottom: 6 }]}>
          {QUICK_REACTIONS.map((emoji) => {
            const yours = !!myId && (p.reactions[emoji] ?? []).includes(myId);
            return (
              <Pressable key={emoji} onPress={() => { onClose(); onReact(emoji); }} accessibilityRole="button"
                accessibilityLabel={yours ? `Take back ${emoji}` : `React ${emoji}`}
                style={({ pressed }) => ({ width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: yours ? `${C.primary}22` : C.bg, opacity: pressed ? 0.7 : 1 })}>
                <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ fontSize: 24 }}>{emoji}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </>
  );
  return <MenuSheet top={top} items={items} empty={canReact ? undefined : 'Nothing to do with this message.'} onClose={onClose} />;
}

/** A message's replies, in a sheet over the chat, with a box to reply when the group allows it. */
function RepliesSheet({ p, view, onClose, onChange }: { p: ChatPost; view: GroupView; onClose: () => void; onChange: () => void }) {
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const bottom = useBottomInset();
  const { toBottom, ...stick } = useStickToBottom<ScrollView>();
  const load = useCallback(() => getComments(p.id).then(setComments).catch(fail), [p.id]);
  useEffect(() => { load(); }, [load]);
  const comment = view.abilities.comment;
  const canReply = comment.allowed && !p.commentsLocked && p.status === 'published';
  const answers = answered(view.group.settings.mode, p);
  const send = () => {
    if (!draft.trim()) return;
    setBusy(true);
    addComment(p.id, draft.trim()).then(() => { setDraft(''); toBottom(); onChange(); return load(); }).catch(fail).finally(() => setBusy(false));
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: '#0008' }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable accessibilityRole="button" style={{ flex: 1, minHeight: 60 }} onPress={onClose} accessibilityLabel="Close" />
        <View style={[s.sheet, { maxHeight: '85%', backgroundColor: C.bg, borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden' }]}>
          <View style={[s.row, { justifyContent: 'space-between', padding: 14, paddingBottom: 8 }]}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }} accessibilityRole="header">{answers ? 'Answers' : 'Replies'}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={answers ? 'Close answers' : 'Close replies'}>
              <Ionicons name="close" size={24} color={C.muted} />
            </Pressable>
          </View>
          <ScrollView {...stick} contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 12 }}>
            <View style={{ padding: 12, borderRadius: 14, backgroundColor: C.card, borderWidth: 1, borderColor: C.outline, gap: 4 }}>
              <Text style={{ fontWeight: '800', color: C.ink }}>{nameOf(p)}</Text>
              {!!p.title && <Text style={{ fontWeight: '700', color: C.ink }}>{p.title}</Text>}
              {!!p.body && <Text style={{ fontSize: 15, lineHeight: 21, color: C.ink }}>{p.body}</Text>}
            </View>
            {comments === null ? <P muted>Loading…</P> : (
              <ChatBubbles messages={comments} empty={answers ? 'No answers yet.' : 'No replies yet.'} meId={me()?.id ?? null}
                name={nameOf} person={personOf} heading={(c) => (c.isAnswer ? '✅ Answer' : null)} reportAs="comment" />
            )}
          </ScrollView>
          <View style={{ padding: 12, paddingBottom: 12 + bottom, ...CHAT_STRIPE, backgroundColor: C.card }}>
            {canReply
              ? <ChatComposer placeholder={answers ? 'Answer…' : 'Reply…'} value={draft} onChange={setDraft} onSend={send} busy={busy} />
              : <P muted>{p.commentsLocked ? 'Replies are closed.' : comment.reason ?? 'You can read the replies here.'}</P>}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
