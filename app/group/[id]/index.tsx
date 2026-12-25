/**
 * A Connect group. Every style reads like a chat (src/comms/GroupChat.tsx: bubbles, the newest at the bottom, the group's
 * card on top); the style only sets who may post, reply, ask and answer (src/comms/presets.ts). Below the messages is the
 * message box with its +, or the reason someone can't write here.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, Switch, Text, View } from 'react-native';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { Ionicons } from '@expo/vector-icons';
import {
  createPost, errorText, getGroup, hideGroup, live, muteGroup, myFollows, setPostFollow, subscribeGroup,
  type GroupView, type NewPostEvent, type NewSignupSlot,
} from '../../../src/api/connect';
import { useChatAttach } from '../../../src/chat/useChatAttach';
import { CHAT_STRIPE, ChatComposer } from '../../../src/comms/ChatBubbles';
import { GroupChat } from '../../../src/comms/GroupChat';
import type { MenuItem } from '../../../src/comms/MenuSheet';
import { MuteSheet, useMarkRead } from '../../../src/comms/ChatMute';
import { setOpenChat } from '../../../src/comms/openChat';
import { isMuted, muteLabel } from '../../../src/comms/mute';
import { PollSheet } from '../../../src/comms/PollSheet';
import { EventSheet, SignupSheet } from '../../../src/comms/PostExtraSheets';
import { POST_KIND, boxHint } from '../../../src/comms/groupStyles';
import { MODE_LABELS } from '../../../src/comms/presets';
import type { Post } from '../../../src/comms/types';
import { C, Card, Chip, Loading, P, s, useBottomInset, HEADING_GROWS } from '../../../src/ui';

const HeaderIcon = ({ name, label, onPress }: { name: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) => (
  <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={label}>
    <Ionicons name={name} size={22} color="#fff" />
  </Pressable>
);

/** The group's card on top: its picture, name, style and what it's about, with where you stand in it. */
function GroupHeader({ view, onHide }: { view: GroupView; onHide: (hidden: boolean) => void }) {
  const { group, myRole, hidden } = view;
  const archived = !!group.archivedAt;
  const muted = muteLabel(view.pushMutedUntil);
  return (
    <Card style={{ gap: 10 }}>
      <View style={[s.row, { gap: 14, alignItems: 'center' }]}>
        <View style={{ width: 64, height: 64, borderRadius: 18, backgroundColor: group.color + '22', borderWidth: 2, borderColor: group.color + '55',
          alignItems: 'center', justifyContent: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ fontSize: 34 }}>{group.icon}</Text>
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
        {!!muted && <Chip label={`🔕 ${muted}`} color={C.muted} />}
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
  const [anon, setAnon] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<'mute' | 'poll' | 'event' | 'signup' | null>(null);
  const bottomInset = useBottomInset();
  const headerHeight = useHeaderHeight();   // so the keyboard leaves the message box showing

  const [follows, setFollows] = useState<Set<string>>(new Set());
  const reload = useCallback(() => getGroup(id).then((v) => {
    setView(v);
    myFollows(v.posts.map((p) => p.id)).then(setFollows).catch(() => {});
  }).catch((e) => Alert.alert('Could not open group', e.message)), [id]);
  useEffect(() => { reload(); return subscribeGroup(id, reload); }, [id, reload]);
  const follow = (postId: string, on: boolean) => {
    setFollows((f) => { const n = new Set(f); if (on) n.add(postId); else n.delete(postId); return n; });
    setPostFollow(postId, on).catch((e) => { Alert.alert('Not allowed', e.message); reload(); });
  };
  // Open, it's read (for Messages), again as new posts come in, and its new posts don't pop up as pushes.
  useFocusEffect(useCallback(() => (id ? setOpenChat('group', id) : undefined), [id]));
  useMarkRead('group', id, view?.posts.reduce<string | null>((at, p) => (!at || p.createdAt > at ? p.createdAt : at), null));
  // The message box's +: photos, videos and PDFs where the group lets you attach them (never on a question, which may be
  // anonymous), then an event, a sign-up list and a poll where you may make polls.
  const asking = !!view && !view.abilities.post.allowed && view.abilities.askQuestion.allowed;
  const extra: MenuItem[] = view && !asking && view.abilities.createPolls.allowed ? [
    { icon: 'calendar-outline', label: 'Event', run: () => setSheet('event') },
    { icon: 'list-outline', label: 'Sign-up list', run: () => setSheet('signup') },
    { icon: 'stats-chart-outline', label: 'Create a poll', run: () => setSheet('poll') },
  ] : [];
  const attach = useChatAttach('group', id, { canAttach: !!view && !asking && view.abilities.attachFiles.allowed, extra, busy });
  if (!view) return <Loading />;

  const { group, abilities } = view;
  const archived = !!group.archivedAt;
  const hide = (on: boolean) => hideGroup(id, on).then(reload).catch((e) => Alert.alert('Not allowed', errorText(e)));
  const mode = group.settings.mode;
  const composer = asking ? abilities.askQuestion : abilities.post;
  // Only people in the group get its notifications, so only they mute it.
  const member = view.pushMutedUntil !== undefined;
  const muted = isMuted(view.pushMutedUntil);
  const mute = (minutes: number | null) => muteGroup(id, minutes)
    .then((until) => { setView((v) => (v ? { ...v, pushMutedUntil: until } : v)); })
    .catch((e) => Alert.alert('Not allowed', errorText(e)));
  const kind = asking ? 'question' : POST_KIND[mode];

  const posted = (p: Post) => {
    reload();
    if (p.status === 'pending') Alert.alert('Submitted', 'A moderator will review it before it appears.');
  };
  const submit = () => {
    if (!text.trim() && !attach.pending.length) return;
    setBusy(true);
    attach.send((files) => createPost(id, { kind, body: text, anonymous: asking && anon, files }))
      .then((p) => { setText(''); attach.clear(); posted(p); })
      .catch((e) => Alert.alert('Not allowed', errorText(e)))
      .finally(() => setBusy(false));
  };
  const sent = (p: Post) => { setSheet(null); posted(p); };
  const refused = (e: unknown) => Alert.alert('Not allowed', errorText(e));
  const sendPoll = (question: string, answers: string[]) => createPost(id, { kind: 'poll', body: '', title: question, pollOptions: answers })
    .then(sent).catch(refused);
  const sendEvent = (name: string, event: NewPostEvent, details: string) => createPost(id, { kind, body: details, title: name, event })
    .then(sent).catch(refused);
  const sendList = (name: string, slots: NewSignupSlot[], listDay?: string) => createPost(id, { kind, body: '', title: name, slots, listDay })
    .then(sent).catch(refused);
  const reviewed = composer.needsApproval ? 'A moderator reviews it before it appears.' : undefined;
  const header = <GroupHeader view={view} onHide={hide} />;
  const icons = member || (live && abilities.moderate) || abilities.editSettings;

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={headerHeight}>
      <Stack.Screen options={{
        title: group.name,
        // Nothing there for people outside the group (an empty header button is drawn as a blank circle on iOS).
        headerRight: !icons ? undefined : () => (
          <View style={[s.row, { gap: 18 }]}>
            {member && <HeaderIcon name={muted ? 'notifications-off' : 'notifications-outline'}
              label={muted ? `${muteLabel(view.pushMutedUntil)}. Unmute` : 'Mute notifications'} onPress={() => setSheet('mute')} />}
            {live && abilities.moderate && <HeaderIcon name="stats-chart-outline" label="Group stats" onPress={() => router.push(`/group/${id}/stats`)} />}
            {live && abilities.moderate && <HeaderIcon name="people-outline" label="Members" onPress={() => router.push(`/group/${id}/members`)} />}
            {abilities.editSettings && <HeaderIcon name="settings-outline" label="Group settings" onPress={() => router.push(`/group/${id}/settings`)} />}
          </View>
        ),
      }} />
      <GroupChat view={view} header={header} onChange={reload} follows={follows} onFollow={follow} />
      {/* A gold stripe between the messages and the typing area. */}
      <View style={{ padding: 12, paddingBottom: 12 + bottomInset, ...CHAT_STRIPE, backgroundColor: '#fff', gap: 8 }}>
        {archived ? <P muted>🗄 This group is archived.</P> : composer.allowed ? (
          <>
            <ChatComposer placeholder={boxHint(mode, group.name, asking)} value={text} onChange={setText} onSend={submit}
              busy={busy} maxLength={4000} {...attach.composer} />
            {asking && group.settings.allowAnonymousQuestions && (
              <View style={s.row}><Switch value={anon} onValueChange={setAnon} accessibilityLabel="Ask anonymously" /><P muted>Ask anonymously</P></View>
            )}
            {composer.needsApproval && <P muted>{asking ? 'Questions' : 'Posts'} here are reviewed by a moderator first.</P>}
          </>
        ) : (
          <P muted>🔒 {composer.reason}</P>
        )}
      </View>
      {attach.sheet}
      {sheet === 'poll' && <PollSheet onClose={() => setSheet(null)} onSend={sendPoll} note={reviewed} />}
      {sheet === 'event' && <EventSheet onClose={() => setSheet(null)} onSend={sendEvent} note={reviewed} />}
      {sheet === 'signup' && <SignupSheet onClose={() => setSheet(null)} onSend={sendList} note={reviewed} />}
      {sheet === 'mute' && (
        <MuteSheet name={group.name} until={view.pushMutedUntil} about="Its new messages and replies" onMute={mute}
          onClose={() => setSheet(null)} />
      )}
    </KeyboardAvoidingView>
  );
}
