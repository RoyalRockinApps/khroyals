/**
 * An activity's parent chat (the Chat tab): the team's parents and its coaches or directors talk (rides, snacks, who's
 * bringing what), in the app's chat bubbles (src/comms/ChatBubbles.tsx). The leaders' messages stand out. People remove
 * their own messages, and the leaders anyone's, with a long press. Students aren't in it. The + sends photos, videos and
 * PDFs (src/chat/useChatAttach.tsx).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { deleteSportChat, getUser, sendSportChat, type ChatStatus, type SportChatMessage } from '../../api/connect';
import { CHAT_STRIPE, ChatBubbles, ChatComposer } from '../../comms/ChatBubbles';
import { ChatMuteButton } from '../../comms/ChatMute';
import { useChatAttach } from '../../chat/useChatAttach';
import { C, P, s } from '../../ui';
import { confirmThen, fail, nameOf } from './parts';

/** `title` is what one leader is called ("Coach"), `leaders` all of them ("coaches"). */
export function TeamChat({ sportId, messages, meId, leaderIds, leader, title, leaders, onChange, status, onStatus }: {
  sportId: string; messages: SportChatMessage[]; meId: string | null; leaderIds: string[]; leader: boolean; title: string; leaders: string; onChange: () => void;
  /** Its read mark and mute (the activity page keeps it, for the Chat tab's dot). */
  status: ChatStatus | null; onStatus: (status: ChatStatus) => void;
}) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const attach = useChatAttach('team', sportId, { busy });
  const send = () => {
    const body = draft.trim();
    if (!body && !attach.pending.length) return;
    setBusy(true);
    attach.send((files) => sendSportChat(sportId, body, files))
      .then(() => { setDraft(''); attach.clear(); onChange(); }).catch(fail).finally(() => setBusy(false));
  };
  const remove = (m: SportChatMessage) => confirmThen('Remove this message?', 'Everyone in the chat stops seeing it.', 'Remove',
    () => deleteSportChat(m.id).then(onChange).catch(fail));

  return (
    <View style={{ gap: 10 }}>
      <View style={[s.row, { gap: 8, alignItems: 'flex-start' }]}>
        <Ionicons name="lock-closed" size={14} color={C.muted} style={{ marginTop: 3 }} />
        <View style={{ flex: 1 }}><P muted>{`For the team's parents and its ${leaders}. Students don't see it.`}</P></View>
        <ChatMuteButton kind="team" id={sportId} status={status} onChange={onStatus} />
      </View>
      <ChatBubbles messages={messages} empty="No messages yet. Say hello, or ask about rides to the next game." meId={meId}
        name={(m) => nameOf(m.authorId)} person={(m) => getUser(m.authorId)}
        leader={(m) => (leaderIds.includes(m.authorId) ? title : null)}
        action={(m) => (m.authorId === meId || leader ? { label: 'Remove', run: () => remove(m) } : null)} reportAs="team" />
      <View style={[CHAT_STRIPE, { paddingTop: 10 }]}>
        <ChatComposer placeholder="Message the team's parents" value={draft} onChange={setDraft} onSend={send} busy={busy} {...attach.composer} />
      </View>
      {attach.sheet}
    </View>
  );
}
