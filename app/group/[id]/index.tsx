import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, Image, KeyboardAvoidingView, Platform, Pressable, Switch, Text, View, type ViewToken } from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { Ionicons } from '@expo/vector-icons';
import {
  addComment, createPost, errorText, getComments, getGroup, getUser, hideGroup, live, me, moderatePost, myFollows, recordPostViews, setPostFollow,
  subscribeGroup, toggleReaction, votePoll, type GroupView,
} from '../../../src/api/connect';
import { ChatComposer } from '../../../src/comms/ChatBubbles';
import { GroupChat, QUICK_REACTIONS } from '../../../src/comms/GroupChat';
import { MODE_LABELS } from '../../../src/comms/presets';
import type { Comment, Post } from '../../../src/comms/types';
import { Avatar, Button, C, Card, Chip, Input, Loading, P, s, useBottomInset } from '../../../src/ui';

const HeaderIcon = ({ name, label, onPress }: { name: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) => (
  <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={label}>
    <Ionicons name={name} size={22} color="#fff" />
  </Pressable>
);

function Author({ id, anon }: { id: string | null; anon?: boolean }) {
  const u = id ? getUser(id) : null;
  return (
    <View style={s.row}>
      {u && !anon ? <Avatar person={u} size={28} /> : <Text>🕶️</Text>}
      <Text style={{ fontWeight: '600', color: C.ink }}>{u && !anon ? `${u.firstName} ${u.lastName}` : 'Anonymous'}</Text>
      {u && !anon && <Text style={{ color: C.muted, fontSize: 12 }}>{u.schoolRole}</Text>}
    </View>
  );
}

function PostCard({ p, view, onChange, following, onFollow }: {
  p: Post & { anonymous?: boolean }; view: GroupView; onChange: () => void; following: boolean; onFollow: (follow: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reply, setReply] = useState('');
  const [comments, setComments] = useState<Comment[] | null>(null);
  const mod = view.abilities.moderate;
  const myId = me()?.id;
  const loadComments = useCallback(() => getComments(p.id).then(setComments), [p.id]);
  useEffect(() => { if (open) loadComments(); }, [open, loadComments, p]);

  const fail = (e: any) => Alert.alert('Not allowed', e.message);
  const send = () => addComment(p.id, reply).then(() => { setReply(''); loadComments(); onChange(); }).catch(fail);
  const act = (a: Parameters<typeof moderatePost>[1]) => moderatePost(p.id, a).then(onChange).catch(fail);
  const react = (e: string) => toggleReaction(p.id, e).then(onChange).catch(fail);
  const totalVotes = p.poll?.options.reduce((n, o) => n + o.votes.length, 0) ?? 0;

  return (
    <Card>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Author id={p.authorId} anon={p.anonymous} />
        <View style={s.row}>
          {p.pinned && <Chip label="📌 Pinned" />}
          {p.status !== 'published' && <Chip label={p.status} color={p.status === 'pending' ? '#B45309' : C.danger} />}
        </View>
      </View>
      {p.title ? <Text style={{ fontWeight: '700', fontSize: 16, color: C.ink }}>{p.title}</Text> : null}
      {p.body ? <P>{p.body}</P> : null}
      {p.attachments.filter((a) => a.type === 'image').map((a) => <Image key={a.url} source={{ uri: a.url }} style={{ height: 160, borderRadius: 10 }} />)}
      {p.poll && p.poll.options.map((o) => {
        const mine = !!myId && o.votes.includes(myId);
        const pct = totalVotes ? Math.round((o.votes.length / totalVotes) * 100) : 0;
        return (
          <Pressable key={o.id} disabled={!live || !view.abilities.react.allowed} onPress={() => votePoll(o.id).then(onChange).catch(fail)}
            style={{ borderWidth: 1, borderColor: mine ? C.primary : C.line, borderRadius: 10, padding: 10, overflow: 'hidden' }}>
            <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct}%`, backgroundColor: C.primary + '14' }} />
            <Text style={{ color: C.ink, fontWeight: mine ? '700' : '400' }}>{mine ? '✓ ' : ''}{o.label} — {o.votes.length} ({pct}%)</Text>
          </Pressable>
        );
      })}
      <View style={[s.row, { flexWrap: 'wrap' }]}>
        {p.score ? <Text style={{ color: C.muted }}>▲ {p.score}</Text> : null}
        {(live && view.abilities.react.allowed ? QUICK_REACTIONS : Object.keys(p.reactions)).map((e) => {
          const ids = p.reactions[e] ?? [];
          const mine = !!myId && ids.includes(myId);
          return (
            <Text key={e} onPress={live ? () => react(e) : undefined}
              style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden', backgroundColor: mine ? C.primary + '22' : 'transparent' }}>
              {e} {ids.length || ''}
            </Text>
          );
        })}
        <Text style={{ color: C.primary, fontWeight: '600' }} onPress={() => setOpen(!open)}>
          {open ? 'Hide replies' : 'Replies'}{comments ? ` (${comments.length})` : ''}
        </Text>
      </View>
      {live && p.status === 'published' && (
        <View style={[s.row, { flexWrap: 'wrap', gap: 16 }]}>
          <Text style={{ color: following ? C.primary : C.muted, fontWeight: '600' }} accessibilityRole="button"
            onPress={() => onFollow(!following)}>
            {following ? '🔔 Following replies' : '🔕 Follow replies'}
          </Text>
          {(mod || (!!myId && p.authorId === myId)) && (
            <Text style={{ color: C.primary, fontWeight: '600' }} accessibilityRole="button"
              onPress={() => router.push(`/post-stats/${p.id}`)}>📊 Stats</Text>
          )}
        </View>
      )}
      {mod && (
        <View style={[s.row, { flexWrap: 'wrap' }]}>
          {p.status === 'pending' && <Text style={{ color: '#047857', fontWeight: '700' }} onPress={() => act('approve')}>Approve</Text>}
          {p.status === 'pending' && <Text style={{ color: C.danger, fontWeight: '700' }} onPress={() => act('reject')}>Reject</Text>}
          <Text style={{ color: C.muted }} onPress={() => act('pin')}>{p.pinned ? 'Unpin' : 'Pin'}</Text>
          <Text style={{ color: C.muted }} onPress={() => act('lockComments')}>{p.commentsLocked ? 'Open replies' : 'Close replies'}</Text>
          <Text style={{ color: C.danger }} onPress={() => act('remove')}>Remove</Text>
        </View>
      )}
      {open && comments && (
        <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 8 }}>
          {comments.map((c) => (
            <View key={c.id} style={{ gap: 2, paddingLeft: c.parentCommentId ? 16 : 0 }}>
              <Author id={c.authorId} />
              <P>{c.isAnswer ? '✅ ' : ''}{c.body}</P>
            </View>
          ))}
          {view.abilities.comment.allowed && !p.commentsLocked ? (
            <View style={s.row}>
              <Input value={reply} onChangeText={setReply} placeholder="Reply…" style={{ flex: 1, padding: 8 }} />
              <Button label="Send" onPress={send} disabled={!reply.trim()} />
            </View>
          ) : <P muted>{p.commentsLocked ? 'Replies are closed.' : view.abilities.comment.reason}</P>}
        </View>
      )}
    </Card>
  );
}

/** The group's card on top: its picture, name, style and what it's about, with where you stand in it. */
function GroupHeader({ view, onHide }: { view: GroupView; onHide: (hidden: boolean) => void }) {
  const { group, myRole, hidden } = view;
  const archived = !!group.archivedAt;
  return (
    <Card style={{ gap: 10 }}>
      <View style={[s.row, { gap: 14, alignItems: 'center' }]}>
        <View style={{ width: 64, height: 64, borderRadius: 18, backgroundColor: group.color + '22', borderWidth: 2, borderColor: group.color + '55',
          alignItems: 'center', justifyContent: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={{ fontSize: 34 }}>{group.icon}</Text>
        </View>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={{ fontSize: 20, fontWeight: '800', color: C.ink }} accessibilityRole="header">{group.name}</Text>
          <View style={[s.row, { flexWrap: 'wrap' }]}>
            <Chip label={MODE_LABELS[group.settings.mode].title} color={group.color} />
            {group.settings.locked && <Chip label="🔒 Locked" color={C.danger} />}
            {archived && <Chip label="🗄 Archived" color={C.muted} />}
          </View>
        </View>
      </View>
      {!!group.description && <P>{group.description}</P>}
      <View style={[s.row, { flexWrap: 'wrap' }]}>
        <Chip label={`You: ${myRole ?? 'viewer'}`} color={C.muted} />
        {live && <Chip label="● Live" color="#047857" />}
      </View>
      {archived && <P muted>Only its owners see this group. Restore it in Group settings to post again, or delete it there.</P>}
      {!archived && hidden != null && (
        <Text style={{ color: C.primary, fontWeight: '600' }} accessibilityRole="button" onPress={() => onHide(!hidden)}>
          {hidden ? 'Show in my groups' : 'Hide from my groups'}
        </Text>
      )}
      {hidden && <P muted>Hidden from your list. You’re still in the group.</P>}
    </Card>
  );
}

export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [view, setView] = useState<GroupView | null>(null);
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [anon, setAnon] = useState(false);
  const [poll, setPoll] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const bottomInset = useBottomInset();
  const headerHeight = useHeaderHeight();   // so the keyboard leaves the message box showing

  const [follows, setFollows] = useState<Set<string>>(new Set());
  const reload = useCallback(() => getGroup(id).then((v) => {
    setView(v);
    myFollows(v.posts.map((p) => p.id)).then(setFollows).catch(() => {});
  }).catch((e) => Alert.alert('Could not open group', e.message)), [id]);
  useEffect(() => { reload(); return subscribeGroup(id, reload); }, [id, reload]);
  // Count a view when a post is mostly on screen (for its author's stats).
  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) =>
    recordPostViews(viewableItems.map((v) => (v.item as Post).id))).current;
  const follow = (postId: string, on: boolean) => {
    setFollows((f) => { const n = new Set(f); if (on) n.add(postId); else n.delete(postId); return n; });
    setPostFollow(postId, on).catch((e) => { Alert.alert('Not allowed', e.message); reload(); });
  };
  if (!view) return <Loading />;

  const { group, abilities, posts } = view;
  const archived = !!group.archivedAt;
  const hide = (on: boolean) => hideGroup(id, on).then(reload).catch((e) => Alert.alert('Not allowed', errorText(e)));
  const mode = group.settings.mode;
  const isChat = mode === 'chat';
  const asQuestion = !abilities.post.allowed && abilities.askQuestion.allowed;
  const composer = asQuestion ? abilities.askQuestion : abilities.post;
  const pollOptions = poll?.map((o) => o.trim()).filter(Boolean) ?? [];

  const submit = () => {
    setBusy(true);
    createPost(id, {
      kind: asQuestion ? 'question' : poll ? 'poll' : isChat ? 'message' : mode === 'broadcast' ? 'announcement' : 'thread',
      body: text, title: isChat && !poll ? undefined : title, anonymous: anon, pollOptions: poll ? pollOptions : undefined,
    })
      .then((p) => {
        setText(''); setTitle(''); setPoll(null); reload();
        if (p.status === 'pending') Alert.alert('Submitted', 'A moderator will review it before it appears.');
      })
      .catch((e) => Alert.alert('Not allowed', e.message))
      .finally(() => setBusy(false));
  };
  const header = <GroupHeader view={view} onHide={hide} />;

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={headerHeight}>
      <Stack.Screen options={{
        title: group.name,
        // Nothing there for plain members (an empty header button is drawn as a blank circle on iOS).
        headerRight: !(live && abilities.moderate) && !abilities.editSettings ? undefined : () => (
          <View style={[s.row, { gap: 18 }]}>
            {live && abilities.moderate && <HeaderIcon name="stats-chart-outline" label="Group stats" onPress={() => router.push(`/group/${id}/stats`)} />}
            {live && abilities.moderate && <HeaderIcon name="people-outline" label="Members" onPress={() => router.push(`/group/${id}/members`)} />}
            {abilities.editSettings && <HeaderIcon name="settings-outline" label="Group settings" onPress={() => router.push(`/group/${id}/settings`)} />}
          </View>
        ),
      }} />
      {isChat ? (
        <GroupChat view={view} header={header} onChange={reload} follows={follows} onFollow={follow} />
      ) : (
        <FlatList
          data={posts} keyExtractor={(p) => p.id} contentContainerStyle={s.pad}
          onViewableItemsChanged={onViewable} viewabilityConfig={{ itemVisiblePercentThreshold: 60, minimumViewTime: 800 }}
          ListHeaderComponent={header}
          ListEmptyComponent={<P muted>Nothing here yet.</P>}
          renderItem={({ item }) => (
            <PostCard p={item} view={view} onChange={reload} following={follows.has(item.id)} onFollow={(on) => follow(item.id, on)} />
          )}
        />
      )}
      <View style={{ padding: 12, paddingBottom: 12 + bottomInset, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: '#fff', gap: 8 }}>
        {archived ? <P muted>🗄 This group is archived.</P> : composer.allowed ? (
          <>
            {(!isChat || poll) && <Input value={title} onChangeText={setTitle} placeholder={poll ? 'Poll question' : asQuestion ? 'Question title' : 'Title'} />}
            {poll && (
              <View style={{ gap: 6 }}>
                {poll.map((o, i) => (
                  <Input key={i} value={o} placeholder={`Option ${i + 1}`}
                    onChangeText={(t) => setPoll(poll.map((x, j) => (j === i ? t : x)))} />
                ))}
                <View style={s.row}>
                  {poll.length < 6 && <Text style={{ color: C.primary, fontWeight: '600' }} onPress={() => setPoll([...poll, ''])}>+ Option</Text>}
                  <Text style={{ color: C.muted }} onPress={() => setPoll(null)}>Cancel poll</Text>
                </View>
              </View>
            )}
            {isChat && !poll && !asQuestion ? (
              <ChatComposer placeholder={`Message ${group.name}`} value={text} onChange={setText} onSend={submit} busy={busy} maxLength={4000} />
            ) : (
              <View style={s.row}>
                <Input value={text} onChangeText={setText} multiline placeholder={asQuestion ? 'Ask a question…' : isChat ? 'Message' : 'Write a post…'} style={{ flex: 1 }} />
                <Button label={asQuestion ? 'Ask' : 'Post'} onPress={submit}
                  disabled={busy || (poll ? !title.trim() || pollOptions.length < 2 : !text.trim())} />
              </View>
            )}
            {live && !poll && !asQuestion && abilities.createPolls.allowed && (
              <Text style={{ color: C.primary, fontWeight: '600' }} onPress={() => setPoll(['', ''])}>📊 Create a poll</Text>
            )}
            {asQuestion && group.settings.allowAnonymousQuestions && (
              <View style={s.row}><Switch value={anon} onValueChange={setAnon} /><P muted>Ask anonymously</P></View>
            )}
            {composer.needsApproval && <P muted>Posts here are reviewed by a moderator first.</P>}
          </>
        ) : (
          <P muted>🔒 {composer.reason}</P>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}
