/**
 * Making a poll (the message box's + → Create a poll): a question and two to six answers, sent as the group's next
 * message or post. The group votes on it where it lands.
 */
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button, C, Input, P, s, useBottomInset } from '../ui';

export const POLL_MAX_ANSWERS = 6;

export function PollSheet({ onClose, onSend, note }: {
  onClose: () => void; onSend: (question: string, answers: string[]) => Promise<unknown>; note?: string;
}) {
  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState(['', '']);
  const [busy, setBusy] = useState(false);
  const bottom = useBottomInset();
  const filled = answers.map((a) => a.trim()).filter(Boolean);
  const ready = !!question.trim() && filled.length >= 2 && !busy;
  const send = () => { setBusy(true); onSend(question.trim(), filled).finally(() => setBusy(false)); };
  const change = (i: number, text: string) => setAnswers(answers.map((a, j) => (j === i ? text : a)));
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: '#0008' }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable accessibilityRole="button" style={{ flex: 1, minHeight: 60 }} onPress={onClose} accessibilityLabel="Close" />
        <View style={[s.sheet, { maxHeight: '90%', backgroundColor: C.card, borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden' }]}>
          <View style={[s.row, { justifyContent: 'space-between', padding: 16, paddingBottom: 8 }]}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }} accessibilityRole="header">New poll</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Cancel the poll">
              <Ionicons name="close" size={24} color={C.muted} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
            <Input value={question} onChangeText={setQuestion} placeholder="Ask a question" maxLength={200} autoFocus
              accessibilityLabel="Question" />
            <Text style={{ fontSize: 13, fontWeight: '800', color: C.muted, marginTop: 6 }}>ANSWERS</Text>
            {answers.map((a, i) => (
              <View key={i} style={[s.row, { gap: 8 }]}>
                <Input value={a} onChangeText={(t) => change(i, t)} placeholder={`Answer ${i + 1}`} maxLength={100}
                  accessibilityLabel={`Answer ${i + 1}`} style={{ flex: 1 }} />
                {answers.length > 2 && (
                  <Pressable onPress={() => setAnswers(answers.filter((_, j) => j !== i))} hitSlop={8} accessibilityRole="button"
                    accessibilityLabel={`Remove answer ${i + 1}`}>
                    <Ionicons name="close-circle" size={22} color={C.muted} />
                  </Pressable>
                )}
              </View>
            ))}
            {answers.length < POLL_MAX_ANSWERS && (
              <Pressable onPress={() => setAnswers([...answers, ''])} accessibilityRole="button" style={[s.row, { gap: 6, paddingVertical: 6 }]}>
                <Ionicons name="add-circle-outline" size={20} color={C.primary} />
                <Text style={{ color: C.primary, fontWeight: '700' }}>Add an answer</Text>
              </Pressable>
            )}
          </ScrollView>
          <View style={{ padding: 16, paddingTop: 8, paddingBottom: 16 + bottom, gap: 6, borderTopWidth: 1, borderTopColor: C.line }}>
            <Button label={busy ? 'Sending…' : 'Send poll'} onPress={send} disabled={!ready} />
            {!!note && <P muted>{note}</P>}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
