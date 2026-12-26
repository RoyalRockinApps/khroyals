/**
 * Reported messages (Apple's guideline 1.2; src/api/moderation.ts): what people reported in any chat, for the people who
 * run Connect (`groups.manage`, an admin power, so behind MfaGate). Open ones first, each with the copy kept when it was
 * reported, where it was, who wrote it and who reported it. Remove the message (it goes for everyone, and every report of
 * it is answered) or dismiss the report; both go in the activity log. Opened from each report's notification and the
 * Admin portal's tools in other apps.
 */
import { useCallback, useState } from 'react';
import { Alert, ScrollView, Text, TextInput, View } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { contentReports, errorText, getUser, live, reasonLabel, resolveReport, type ContentReport } from '../src/api/connect';
import { MfaGate } from '../src/comms/MfaGate';
import { Band, BandTabs, Stat, Stats } from '../src/hub';
import { Button, C, Card, Chip, Loading, P, PLACEHOLDER, s } from '../src/ui';

type Tab = 'open' | 'handled';
const TABS: [Tab, string][] = [['open', 'Open'], ['handled', 'Handled']];
const when = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const who = (id: string | null) => { const u = id ? getUser(id) : null; return u ? `${u.firstName} ${u.lastName}`.trim() : 'Someone no longer here'; };

export default function ReportedMessages() {
  return (
    <>
      <Stack.Screen options={{ title: 'Reported messages' }} />
      {live ? <MfaGate>{() => <Reports />}</MfaGate> : <Reports />}
    </>
  );
}

function Reports() {
  const [list, setList] = useState<ContentReport[] | null>(null);
  const [tab, setTab] = useState<Tab>('open');
  const [noting, setNoting] = useState<{ id: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => contentReports().then(setList).catch((e) => { Alert.alert('Reported messages', errorText(e)); setList([]); }), []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!list) return <Loading />;

  const open = list.filter((r) => r.status === 'open');
  const shown = tab === 'open' ? open : list.filter((r) => r.status !== 'open');
  const act = (id: string, remove: boolean, note = '') => {
    setBusy(true);
    resolveReport(id, remove, note).then(() => { setNoting(null); load(); }).catch((e) => Alert.alert('Not saved', errorText(e))).finally(() => setBusy(false));
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Band>
        <Stats>
          <Stat n={open.length} label="Open" alert={open.length > 0} />
          <Stat n={list.length - open.length} label="Handled, last 30 days" />
        </Stats>
        <BandTabs tabs={TABS} value={tab} onChange={setTab} />
      </Band>
      <P muted>Messages people reported in the app's chats. Look at each within a day: remove it if it breaks the school's rules, or dismiss the report. The person who wrote it isn't told who reported it.</P>
      {shown.length === 0 && <Card><P muted>{tab === 'open' ? 'Nothing waiting.' : 'Nothing handled in the last 30 days.'}</P></Card>}
      {shown.map((r) => (
        <View key={r.id} style={{ backgroundColor: C.card, borderRadius: 16, borderWidth: r.reason === 'unsafe' ? 2 : 1, borderColor: r.reason === 'unsafe' ? C.danger : C.outline, padding: 14, gap: 8 }}>
          <View style={[s.row, { gap: 8 }]}>
            <Text style={{ flex: 1, fontWeight: '900', color: r.reason === 'unsafe' ? C.danger : C.ink, fontSize: 16 }}>{reasonLabel(r.reason)}</Text>
            <Text style={{ color: C.muted, fontSize: 12 }}>{when(r.createdAt)}</Text>
          </View>
          <View style={[s.row, { gap: 6, flexWrap: 'wrap' }]}>
            <Chip label={r.place || 'A chat'} />
            {r.gone && <Chip label="Already gone" color={C.muted} />}
          </View>
          <Text style={{ color: C.ink }}><Text style={{ fontWeight: '800' }}>Written by: </Text>{who(r.authorId)}</Text>
          <Text style={{ color: C.ink, fontSize: 16, lineHeight: 23, backgroundColor: C.bg, padding: 10, borderRadius: 10 }} selectable>{r.body || '(photos or files only)'}</Text>
          <Text style={{ color: C.muted }}><Text style={{ fontWeight: '800' }}>Reported by: </Text>{who(r.reporterId)}{r.note ? ` · “${r.note}”` : ''}</Text>
          {r.status !== 'open' && (
            <Text style={{ color: C.muted }}>
              {r.status === 'removed' ? 'Removed' : 'Dismissed'} by {who(r.handledBy)}{r.handledAt ? `, ${when(r.handledAt)}` : ''}{r.handledNote ? `: ${r.handledNote}` : ''}
            </Text>
          )}
          {r.status === 'open' && (noting?.id === r.id ? (
            <View style={{ gap: 8 }}>
              <TextInput value={noting.note} onChangeText={(note) => setNoting({ id: r.id, note })} multiline maxLength={500}
                placeholder="A note for the activity log (optional)" placeholderTextColor={PLACEHOLDER} accessibilityLabel="Note"
                style={{ minHeight: 60, fontSize: 16, color: C.ink, backgroundColor: C.bg, borderRadius: 12, borderWidth: 1, borderColor: C.outline, padding: 12, textAlignVertical: 'top' }} />
              <Button label={busy ? 'Saving…' : r.gone ? 'Mark handled' : 'Remove the message'} disabled={busy} onPress={() => act(r.id, !r.gone, noting.note)} />
              <Button label="Dismiss the report" kind="ghost" disabled={busy} onPress={() => act(r.id, false, noting.note)} />
              <Button label="Cancel" kind="ghost" onPress={() => setNoting(null)} />
            </View>
          ) : <Button label="Handle it" onPress={() => setNoting({ id: r.id, note: '' })} />)}
        </View>
      ))}
    </ScrollView>
  );
}
