/**
 * A class's parent chat (teacher boards): the class's parents and the board's teacher or editors talk (snacks, rides,
 * the party), in the app's chat bubbles (src/comms/ChatBubbles.tsx). The teacher's messages stand out. People remove
 * their own messages, and the teacher anyone's, with a long press. Students and other staff aren't in it. New messages
 * notify the people in it (the bell beside the note mutes them on your phone); opening it marks it read. The + sends photos,
 * videos and PDFs (src/chat/useChatAttach.tsx).
 */
import { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { Ionicons } from '@expo/vector-icons';
import {
  boardChat, boardView, deleteBoardChat, getUser, me, sendBoardChat, subscribeBoard, type Board, type BoardChatMessage,
} from '../../../src/api/connect';
import { boardHeading } from '../../../src/boards/decor';
import { CHAT_STRIPE, ChatBubbles, ChatComposer, useStickToBottom } from '../../../src/comms/ChatBubbles';
import { ChatMuteButton, useChatStatus } from '../../../src/comms/ChatMute';
import { useChatAttach } from '../../../src/chat/useChatAttach';
import { confirmThen } from '../../../src/sports/team/parts';
import { oops } from '../../../src/study/ui';
import { C, Card, Loading, P, s, useBottomInset } from '../../../src/ui';

const nameOf = (id: string) => { const p = getUser(id); return p ? `${p.firstName} ${p.lastName}`.trim() : 'A parent'; };

export default function BoardChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [board, setBoard] = useState<Board | null | undefined>(undefined);
  const [messages, setMessages] = useState<BoardChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const { toBottom, ...stick } = useStickToBottom<ScrollView>();
  const bottom = useBottomInset();
  const headerHeight = useHeaderHeight();   // so the keyboard leaves the message box showing
  const load = useCallback(() => Promise.all([boardView(id), boardChat(id)]).then(([b, m]) => { setBoard(b); setMessages(m); }).catch(oops), [id]);
  useFocusEffect(useCallback(() => { load(); return subscribeBoard(id, load); }, [id, load]));
  const [status, setStatus] = useChatStatus('board', id, !!board?.chat, messages[messages.length - 1]?.id);
  const attach = useChatAttach('board', board?.chat ? id : null, { busy });

  const header = <Stack.Screen options={{ title: 'Parent chat' }} />;
  if (board === undefined) return <>{header}<Loading /></>;
  if (!board?.chat) return <View style={[s.screen, s.pad]}>{header}<Card><P muted>The chat is for the class's parents and its teacher.</P></Card></View>;

  const meId = me()?.id ?? null;
  const send = () => {
    const body = draft.trim();
    if (!body && !attach.pending.length) return;
    setBusy(true);
    attach.send((files) => sendBoardChat(board.id, body, files))
      .then(() => { setDraft(''); attach.clear(); toBottom(); return load(); }).catch(oops).finally(() => setBusy(false));
  };
  const remove = (m: BoardChatMessage) => confirmThen('Remove this message?', 'Everyone in the chat stops seeing it.', 'Remove',
    () => deleteBoardChat(m.id).then(load).catch(oops));
  const lead = board.byline || board.teacherName || 'Teacher';

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={headerHeight}>
      {header}
      <ScrollView {...stick} style={{ flex: 1 }} contentContainerStyle={[s.pad, { gap: 10 }]}>
        <View style={[s.row, { gap: 8, alignItems: 'flex-start' }]}>
          <Ionicons name="lock-closed" size={14} color={C.muted} style={{ marginTop: 3 }} />
          <View style={{ flex: 1 }}><P muted>{`${boardHeading(board).title}: just the class's parents and ${lead}. Students don't see it.`}</P></View>
          <ChatMuteButton kind="board" id={board.id} status={status} onChange={setStatus} />
        </View>
        <ChatBubbles messages={messages} empty="No messages yet. Say hello, or ask about the next class party." meId={meId}
          name={(m) => (m.authorId === board.teacherId ? lead : nameOf(m.authorId))} person={(m) => getUser(m.authorId)}
          leader={(m) => (m.authorId === board.teacherId ? 'Teacher' : null)}
          action={(m) => (m.authorId === meId || board.editor ? { label: 'Remove', run: () => remove(m) } : null)} reportAs="board" />
      </ScrollView>
      <View style={{ padding: 12, paddingBottom: 12 + bottom, ...CHAT_STRIPE, backgroundColor: C.card }}>
        <ChatComposer placeholder="Message the class's parents" value={draft} onChange={setDraft} onSend={send} busy={busy} {...attach.composer} />
      </View>
      {attach.sheet}
    </KeyboardAvoidingView>
  );
}
