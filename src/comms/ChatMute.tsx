/**
 * What's new in a chat and keeping it off your phone, for the class, team and Volunteer chats (src/api/chats.ts) and
 * Connect groups:
 * - `useChatStatus` loads a chat's status and, while it's open, marks it read (its notifications count as opened too),
 *   again as new messages come in; `useMarkRead` does the marking for a group or Ask the School question. A chat's
 *   notifications buzz the phone but stay off the bell page: Messages counts them.
 * - `ChatMuteButton` is the bell beside a chat's note, for the people in it; `MuteSheet` is its menu (a group's too).
 * - `NewMessages` is the "3 new" on the way into a chat; `useChatUnread` says how many for the lists of them.
 */
import { useCallback, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { chatStatus, errorText, markChatRead, muteChat, myChatUnread, type ChatKind, type ChatStatus, type ChatUnread } from '../api/connect';
import { C, s } from '../ui';
import { MenuSheet } from './MenuSheet';
import { MUTE_CHOICES, isMuted, muteLabel } from './mute';
import { refreshUnread } from './unread';
import { setOpenChat } from './openChat';

/** A chat's status; while `open`, reading it marks it read (again whenever `latest`, the newest message, changes). */
export function useChatStatus(kind: ChatKind, id: string | undefined, open: boolean, latest?: string | null) {
  const [status, setStatus] = useState<ChatStatus | null>(null);
  useFocusEffect(useCallback(() => {
    if (!id) { setStatus(null); return undefined; }
    let on = true;
    const read = open ? markChatRead(kind, id).then(() => refreshUnread()).catch(() => {}) : Promise.resolve();
    read.then(() => chatStatus(kind, id)).then((st) => { if (on) setStatus(st); }).catch(() => {});
    return () => { on = false; };
  }, [kind, id, open, latest]));
  // While it's open, its pushes don't pop up (src/comms/push.ts).
  useFocusEffect(useCallback(() => (id && open ? setOpenChat(kind, id) : undefined), [kind, id, open]));
  return [status, setStatus] as const;
}

/** A group or Ask the School question is read while it's open (again whenever `latest`, its newest message, changes). */
export function useMarkRead(kind: 'group' | 'question', id: string | undefined, latest?: string | null) {
  useFocusEffect(useCallback(() => {
    if (id) markChatRead(kind, id).then(() => refreshUnread()).catch(() => {});
  }, [kind, id, latest]));
}

/** How many new messages each chat the person is in has, for the lists (the Boards tab, Volunteer); again when back in view. */
export function useChatUnread() {
  const [rows, setRows] = useState<ChatUnread[]>([]);
  useFocusEffect(useCallback(() => {
    let on = true;
    myChatUnread().then((r) => { if (on) setRows(r); }).catch(() => {});
    return () => { on = false; };
  }, []));
  return useCallback((kind: ChatKind, id: string) => rows.find((r) => r.kind === kind && r.chatId === id)?.unread ?? 0, [rows]);
}

/** How long to keep a group or chat off your phone, or Unmute when it's muted. */
export function MuteSheet({ name, until, about, shownIn = 'here and under the bell', onMute, onClose }: {
  name: string; until: string | null | undefined; about: string; shownIn?: string;
  onMute: (minutes: number | null) => void; onClose: () => void;
}) {
  const muted = isMuted(until);
  return (
    <MenuSheet title={muted ? muteLabel(until) ?? 'Muted' : `Mute ${name}?`}
      note={`${about} ${muted ? 'aren\'t reaching' : 'won\'t reach'} your phone. They still show ${shownIn}.`}
      items={muted
        ? [{ icon: 'notifications-outline', label: 'Unmute', run: () => onMute(0) }]
        : MUTE_CHOICES.map((c) => ({ icon: 'notifications-off-outline' as const, label: c.label, run: () => onMute(c.minutes) }))}
      onClose={onClose} />
  );
}

/** The bell beside a chat's note: only the people in the chat get its notifications, so only they see it. */
export function ChatMuteButton({ kind, id, status, onChange }: {
  kind: ChatKind; id: string; status: ChatStatus | null; onChange: (status: ChatStatus) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!status?.member) return null;
  const muted = isMuted(status.mutedUntil);
  const label = muteLabel(status.mutedUntil);
  const mute = (minutes: number | null) => muteChat(kind, id, minutes)
    .then((until) => onChange({ ...status, mutedUntil: until }))
    .catch((e) => Alert.alert('Mute', errorText(e)));
  return (
    <>
      <Pressable onPress={() => setOpen(true)} hitSlop={10} accessibilityRole="button"
        accessibilityLabel={muted ? `${label}. Unmute` : 'Mute notifications'}
        style={({ pressed }) => [s.row, { gap: 4 }, pressed && { opacity: 0.6 }]}>
        <Ionicons name={muted ? 'notifications-off' : 'notifications-outline'} size={20} color={muted ? C.muted : C.primary} />
        {muted && <Text style={{ color: C.muted, fontSize: 12, fontWeight: '700' }}>Muted</Text>}
      </Pressable>
      {open && <MuteSheet name="this chat" until={status.mutedUntil} about="Its new messages" shownIn="here and in Messages" onMute={mute} onClose={() => setOpen(false)} />}
    </>
  );
}

/** "💬 3 new" on the way into a chat. */
export function NewMessages({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.danger, borderRadius: 999,
      paddingHorizontal: 8, paddingVertical: 3 }} accessibilityLabel={`${n} new message${n === 1 ? '' : 's'}`}>
      <Ionicons name="chatbubble" size={11} color="#fff" />
      <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>{n > 99 ? '99+' : n} new</Text>
    </View>
  );
}
