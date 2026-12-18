/**
 * Report and block from a chat message's long press (Apple's guideline 1.2; src/api/moderation.ts). `reportItems` adds
 * Report and Block to a message's menu; `ReportSheet` asks why and sends it to the people who run Connect.
 * `MessageOptions` is the whole menu for chats that have no menu of their own (ChatBubbles uses it).
 */
import { useRef, useState } from 'react';
import { Alert, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { blockPerson, errorText, REPORT_REASONS, reportMessage, type ReportKind, type ReportReason } from '../api/connect';
import { Button, C, Field, H, P } from '../ui';
import { MenuSheet, type MenuItem } from './MenuSheet';

export type Reportable = { kind: ReportKind; id: string; authorId: string | null; authorName: string };

function confirm(title: string, message: string, ok: string, go: () => void) {
  if (Platform.OS === 'web') { if (globalThis.confirm?.(`${title}\n\n${message}`)) go(); return; }
  Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: ok, style: 'destructive', onPress: go }]);
}

/** iOS won't show a sheet while another is still sliding away: open the next one once the menu has gone. */
export const afterSheet = (go: () => void) => setTimeout(go, Platform.OS === 'ios' ? 400 : 0);

const say = (title: string, message: string) => (Platform.OS === 'web' ? globalThis.alert?.(`${title}\n\n${message}`) : Alert.alert(title, message));

/** Block someone, after asking: their messages go away here, and nothing they send reaches this person. */
export function confirmBlock(personId: string, name: string, done?: () => void) {
  confirm(`Block ${name}?`, `You won't see ${name}'s messages in any chat, and you won't be notified about them. They aren't told. Unblock them from My profile → Blocked people.`,
    'Block', () => blockPerson(personId, true).then(() => done?.(), (e) => say('Couldn\'t block', errorText(e))));
}

/** Report and Block, for a message someone else wrote (`onReport` opens the ReportSheet). */
export function reportItems(m: Reportable, meId: string | null, onReport: () => void): MenuItem[] {
  if (meId && m.authorId === meId) return [];
  const items: MenuItem[] = [{ icon: 'flag-outline', label: 'Report', danger: true, run: onReport }];
  // An anonymous post has no author to block (and the reporter never learns who wrote it).
  if (m.authorId) items.push({ icon: 'remove-circle-outline', label: `Block ${m.authorName}`, danger: true, run: () => confirmBlock(m.authorId!, m.authorName) });
  return items;
}

export function ReportSheet({ m, onClose }: { m: Reportable; onClose: () => void }) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const send = async () => {
    if (!reason) return;
    setBusy(true); setError(null);
    try { await reportMessage(m.kind, m.id, reason, note); setSent(true); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: '#0008', justifyContent: 'flex-end' }} onPress={onClose} accessibilityLabel="Close">
        <Pressable style={{ backgroundColor: C.card, borderTopLeftRadius: 18, borderTopRightRadius: 18, maxHeight: '90%' }}>
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 36, gap: 10 }} keyboardShouldPersistTaps="handled">
            {sent ? (
              <>
                <H>Thanks for telling us</H>
                <P>The people who look after the school's chats will look at it. Your name isn't shown to {m.authorName}.</P>
                {reason === 'unsafe' && <P>If someone is in danger now, tell a teacher or call 911.</P>}
                {!!m.authorId && <Button kind="ghost" label={`Block ${m.authorName} too`} onPress={() => { onClose(); confirmBlock(m.authorId!, m.authorName); }} />}
                <Button label="Done" onPress={onClose} />
              </>
            ) : (
              <>
                <H>Report this message</H>
                <P muted>What's wrong with it? The school's moderators get it; {m.authorName} isn't told who reported it.</P>
                {REPORT_REASONS.map((r) => (
                  <Text key={r.key} onPress={() => setReason(r.key)} accessibilityRole="radio" accessibilityState={{ selected: reason === r.key }}
                    style={{ padding: 12, borderRadius: 10, borderWidth: 2, borderColor: reason === r.key ? C.primary : C.line, color: C.ink, fontWeight: '700',
                      backgroundColor: reason === r.key ? '#EEF2FF' : '#fff' }}>
                    {r.label}
                  </Text>
                ))}
                <Field label="Anything else (optional)" value={note} onChangeText={setNote} maxLength={500} multiline error={error} />
                <View style={{ gap: 6 }}>
                  <Button label={busy ? 'Sending…' : 'Send report'} disabled={busy || !reason} onPress={send} />
                  <Button kind="ghost" label="Cancel" onPress={onClose} />
                </View>
              </>
            )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** A message's long press in chats without a menu of their own: their one action (Remove, say), Report and Block. */
export function MessageOptions({ m, meId, base, onClose }: {
  m: Reportable; meId: string | null; base: { label: string; run: () => void } | null; onClose: () => void;
}) {
  // The menu, then nothing while it slides away (iOS), then the report sheet.
  const [stage, setStage] = useState<'menu' | 'gap' | 'report'>('menu');
  const chose = useRef(false);
  if (stage === 'report') return <ReportSheet m={m} onClose={onClose} />;
  if (stage === 'gap') return null;
  const items: MenuItem[] = [
    ...(base ? [{ icon: 'trash-outline' as const, label: base.label, run: base.run }] : []),
    ...reportItems(m, meId, () => { chose.current = true; setStage('gap'); afterSheet(() => setStage('report')); }),
  ];
  // The menu closes itself before running a choice: wait a moment so choosing Report opens its sheet instead.
  return <MenuSheet items={items} empty="Nothing to do with this message." onClose={() => setTimeout(() => { if (!chose.current) onClose(); }, 0)} />;
}
