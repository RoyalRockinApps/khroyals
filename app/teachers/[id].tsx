/**
 * One Ask the Teacher conversation, in the app's chat bubbles (src/comms/ChatBubbles.tsx). `id` 'new' with
 * `student` and `teacher` starts one: the first message creates it. A student's conversation:
 * the student and the teacher write, their parents and reviewers read. With `family=1`, a
 * conversation between the child's parents and the teacher (the child isn't in it): both
 * parents and the teacher write, each message under its writer's name. `who` names the other
 * side of one not started yet. Once it has started, the + sends photos, videos and PDFs (src/chat/useChatAttach.tsx).
 */
import { useCallback, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { Ionicons } from '@expo/vector-icons';
import {
  familySend, familyThread, familyThreadFor, familyThreadRead, getUser, live, session, subscribeTeacherMessages, teacherSend, teacherThread,
  teacherThreadFor, teacherThreadRead, type FamilyMessage, type FamilyThread, type Person, type TeacherMessage, type TeacherThread,
} from '../../src/api/connect';
import { CHAT_STRIPE, ChatBubbles, ChatComposer, useStickToBottom } from '../../src/comms/ChatBubbles';
import { useChatAttach } from '../../src/chat/useChatAttach';
import { C, Card, Loading, P, s, useBottomInset } from '../../src/ui';

const nameOf = (id: string) => { const p = getUser(id); return p ? `${p.firstName} ${p.lastName}`.trim() : ''; };

export default function Conversation() {
  const { id, student, teacher, family: familyParam, who } = useLocalSearchParams<{
    id: string; student?: string; teacher?: string; family?: string; who?: string;
  }>();
  const fresh = id === 'new';
  const family = familyParam === '1';
  const at = (threadId: string) => `/teachers/${threadId}${family ? '?family=1' : ''}` as const;
  const [me, setMe] = useState<Person | null>(null);
  const [thread, setThread] = useState<TeacherThread | FamilyThread | null | undefined>(undefined);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const { toBottom, ...stick } = useStickToBottom<ScrollView>();
  const bottomInset = useBottomInset();
  const headerHeight = useHeaderHeight();   // so the keyboard leaves the message box showing

  const load = useCallback(async () => {
    if (!live) return setThread(null);
    const p = await session().catch(() => null);
    setMe(p);
    // A conversation opened as "new" may already exist (someone wrote first): go to it.
    if (fresh && student && teacher) {
      const existing = await (family ? familyThreadFor : teacherThreadFor)(student, teacher).catch(() => null);
      if (existing) return router.replace(at(existing));
      return setThread(null);
    }
    const t = await (family ? familyThread : teacherThread)(id).catch(() => null);
    setThread(t);
    if (t && family && t.canWrite) familyThreadRead(t.id).catch(() => {});
    if (t && !family && p && (p.id === t.studentId || p.id === t.teacherId)) teacherThreadRead(t.id).catch(() => {});
  }, [id, fresh, student, teacher, family]);
  useFocusEffect(useCallback(() => { load(); return subscribeTeacherMessages(load); }, [load]));

  const studentId = thread?.studentId ?? student;
  const teacherId = thread?.teacherId ?? teacher;
  const familyThread_ = family ? (thread as FamilyThread | null | undefined) : null;
  const other = family
    ? (me && teacherId && me.id === teacherId ? (thread ? `${thread.studentName}'s parents` : who) : thread?.teacherName ?? who ?? null)
    : me && studentId && teacherId ? (me.id === studentId ? thread?.teacherName ?? nameOf(teacherId) : me.id === teacherId ? thread?.studentName ?? nameOf(studentId) : null) : null;
  const title = other ?? (thread ? (family ? `${thread.studentName}'s parents · ${thread.teacherName}` : `${thread.studentName} · ${thread.teacherName}`) : 'Ask the Teacher');
  // A parent–teacher conversation not started yet: the parent or the teacher who opened it (the server checks).
  const canWrite = fresh ? !!me && (family || me.id === student || me.id === teacher) : !!thread?.canWrite;
  // Files are kept under the conversation, so the + offers them once it has started.
  const attach = useChatAttach(family ? 'parents' : 'teacher', !fresh && thread?.canWrite ? thread.id : null, { busy });

  const send = async () => {
    const body = draft.trim();
    if ((!body && !attach.pending.length) || !studentId || !teacherId) return;
    setBusy(true);
    try {
      const threadId = await attach.send((files) => (family ? familySend : teacherSend)(studentId, teacherId, body, files));
      setDraft('');
      attach.clear();
      toBottom();
      if (fresh) router.replace(at(threadId)); else await load();
    } catch (e: any) {
      Alert.alert('Ask the Teacher', e.message);
    } finally { setBusy(false); }
  };

  const header = <Stack.Screen options={{ title }} />;
  if (thread === undefined) return <>{header}<Loading /></>;
  if (!fresh && !thread) return <View style={[s.screen, s.pad]}>{header}<Card><P muted>This conversation isn't available.</P></Card></View>;
  const messages = thread?.messages ?? [];

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={headerHeight}>
      {header}
      <ScrollView {...stick} style={{ flex: 1 }} contentContainerStyle={[s.pad, { gap: 10 }]} keyboardShouldPersistTaps="handled">
        {!canWrite && thread && (
          <Card style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            <Ionicons name="eye-outline" size={20} color={C.muted} />
            <Text style={{ flex: 1, color: C.muted }}>
              You can read this conversation. Only {family ? `${thread.studentName}'s parents` : thread.studentName} and {thread.teacherName} write here.
            </Text>
          </Card>
        )}
        {family && canWrite && (
          <Card style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            <Ionicons name="people-outline" size={20} color={C.muted} />
            <Text style={{ flex: 1, color: C.muted }}>
              {familyThread_ ? `About ${familyThread_.studentName.split(' ')[0]}. ${me?.id === familyThread_.teacherId
                ? `With ${familyThread_.parents ?? 'the parents'}`
                : `Between ${familyThread_.teacherName} and ${familyThread_.studentName.split(' ')[0]}'s parents`}; ${familyThread_.studentName.split(' ')[0]} doesn't see it.`
                : me?.id === teacherId ? 'The student doesn\'t see this conversation; their parents and you do.'
                : 'Your child doesn\'t see this conversation; you, their other parent and the teacher do.'}
            </Text>
          </Card>
        )}
        <ChatBubbles<TeacherMessage | FamilyMessage> messages={messages} meId={me?.id ?? null}
          empty={canWrite ? `Write your first message${other ? ` to ${other}` : ''}.` : 'No messages yet.'}
          name={(m) => ('authorName' in m && m.authorName) || (m.authorId === teacherId ? thread?.teacherName : thread?.studentName) || ''}
          person={(m) => (m.authorId ? getUser(m.authorId) : null)}
          leader={(m) => (m.authorId === teacherId ? 'Teacher' : null)} reportAs={family ? 'family' : 'teacher'} />
      </ScrollView>
      {canWrite && (
        <View style={{ padding: 12, paddingBottom: 12 + bottomInset, ...CHAT_STRIPE, backgroundColor: C.card }}>
          <ChatComposer placeholder="Message…" value={draft} onChange={setDraft} onSend={send} busy={busy} maxLength={2000} {...attach.composer} />
        </View>
      )}
      {attach.sheet}
    </KeyboardAvoidingView>
  );
}
