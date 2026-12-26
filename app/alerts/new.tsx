/**
 * Send a critical alert (admins with alerts.send): pick the kind, check the title and
 * instructions (each kind starts with a template), and send it to every teacher and staff
 * member at once. Above the button, how many of them have a phone set up to get it with the app closed (`alert_reach`),
 * or that it couldn't be checked; sending never waits for it.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Stack, router } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { alertReach, errorText, isSchoolStaff, myAccess, sendCriticalAlert, session, wasRefused, type Access } from '../../src/api/connect';
import { ALERT_KINDS, alertKind, type AlertKind } from '../../src/alerts/kinds';
import { confirmText, reachLine, sendTrouble, toReach, type ReachState } from '../../src/alerts/reach';
import { needsCodeFor } from '../../src/comms/mfa';
import { VerifyCard } from '../../src/comms/MfaGate';
import { Button, C, Card, Field, Loading, P, s } from '../../src/ui';

/** The reach line's color when some staff phones aren't set up. */
const AMBER = '#B45309';

/** The count, kept current while the screen is open: again every minute, on every return to the app, and 5 seconds after a
 *  try that failed. */
function useReach(on: boolean): ReachState {
  const [reach, setReach] = useState<ReachState>('checking');
  useEffect(() => {
    if (!on) return;
    let looks = 0;
    let next: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const mine = ++looks;
      clearTimeout(next);
      const got = (r: ReachState) => {
        if (mine !== looks) return;
        setReach(r);
        next = setTimeout(look, r === 'unknown' ? 5000 : 60_000);
      };
      alertReach().then((r) => got(toReach(r)), () => got('unknown'));
    };
    look();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') look(); });
    return () => { looks++; clearTimeout(next); sub.remove(); };
  }, [on]);
  return reach;
}

export default function NewAlert() {
  const [access, setAccess] = useState<Access | null | undefined>(undefined);
  const [kind, setKind] = useState<AlertKind | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const loadAccess = useCallback(() => {
    session().then((p) => (isSchoolStaff(p) ? myAccess() : null)).then(setAccess).catch(() => setAccess(null));
  }, []);
  useEffect(() => { loadAccess(); }, [loadAccess]);
  const sender = !!access?.permissions.includes('alerts.send');
  const reach = useReach(sender);

  const header = <Stack.Screen options={{ title: 'Send a critical alert' }} />;
  if (access === undefined) return <>{header}<Loading /></>;
  if (!access?.permissions.includes('alerts.send')) return (
    <View style={[s.screen, s.pad]}>{header}
      {needsCodeFor(access, 'alerts.send')
        ? <VerifyCard why="Admins who send critical alerts verify first." onVerified={loadAccess} />
        : <Card><P>Only admins with "Send critical alerts" can send them.</P></Card>}
    </View>
  );

  const pick = (k: AlertKind) => {
    // Swap in the new kind's template unless the sender has written their own.
    const prev = kind ? alertKind(kind) : null;
    const next = alertKind(k);
    if (!title.trim() || title === prev?.title) setTitle(next.title);
    if (!body.trim() || body === prev?.body) setBody(next.body);
    setKind(k);
  };
  const ready = !!kind && !!title.trim();
  const line = reachLine(reach);
  const send = () => {
    const go = () => {
      setBusy(true); setFailed(null);
      sendCriticalAlert(kind!, title, body)
        .then(() => router.replace('/alerts'))
        .catch((e) => {
          const why = sendTrouble(errorText(e), wasRefused(e));
          setFailed(why);   // browsers show nothing for Alert.alert
          Alert.alert('Critical alert', why);
        })
        .finally(() => setBusy(false));
    };
    const ask = confirmText(reach);
    if (Platform.OS === 'web') { if (globalThis.confirm?.(`Send this critical alert?\n\n${ask}`)) go(); return; }
    Alert.alert('Send this critical alert?', ask, [{ text: 'Cancel', style: 'cancel' }, { text: 'Send now', style: 'destructive', onPress: go }]);
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      {header}
      <Text style={{ fontSize: 20, fontWeight: '800', color: C.ink }}>What's happening?</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {ALERT_KINDS.map((k) => {
          const on = kind === k.key;
          return (
            <Pressable key={k.key} onPress={() => pick(k.key)} accessibilityRole="button" accessibilityState={{ selected: on }}
              accessibilityLabel={`${k.label}: ${k.hint}`}
              style={({ pressed }) => [{ flexBasis: '47%', flexGrow: 1, padding: 14, borderRadius: 14, borderWidth: 2, gap: 6,
                borderColor: k.color, backgroundColor: on ? k.color : '#fff' }, pressed && { opacity: 0.8 }]}>
              <MaterialCommunityIcons name={k.icon} size={30} color={on ? '#fff' : k.color} />
              <Text style={{ fontWeight: '800', fontSize: 16, color: on ? '#fff' : C.ink }}>{k.label}</Text>
              <Text style={{ fontSize: 13, color: on ? '#fff' : C.muted }}>{k.hint}</Text>
            </Pressable>
          );
        })}
      </View>

      {kind && (
        <Card style={{ gap: 12 }}>
          <Field label="Title" value={title} onChangeText={setTitle} maxLength={120} placeholder="What staff see first" />
          <Field label="Instructions" value={body} onChangeText={setBody} maxLength={1000} multiline style={{ minHeight: 110 }}
            placeholder="What teachers and staff should do now" />
          <P muted>The starting wording is a template. Edit it to match the school's safety plan before you send.</P>
        </Card>
      )}

      <P muted>Goes to every teacher and staff member with an account, and substitutes on duty. Parents, students and family members don't get it.</P>
      <Card style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', borderColor: line.warn ? AMBER : C.outline }}>
        <Ionicons name={line.warn ? 'warning-outline' : 'phone-portrait-outline'} size={20} color={line.warn ? AMBER : C.muted} />
        <Text style={{ flex: 1, color: C.ink }}>{line.text}</Text>
      </Card>
      {failed && (
        <Card style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', borderColor: C.danger }}>
          <Ionicons name="alert-circle" size={20} color={C.danger} />
          <Text accessibilityRole="alert" style={{ flex: 1, color: C.ink, fontWeight: '700' }}>{failed}</Text>
        </Card>
      )}
      <Pressable disabled={!ready || busy} onPress={send} accessibilityRole="button"
        style={({ pressed }) => [s.btn, { backgroundColor: kind ? alertKind(kind).color : C.danger, paddingVertical: 18 },
          (!ready || busy) && { opacity: 0.4 }, pressed && { opacity: 0.8 }]}>
        <Text style={[s.btnT, { fontSize: 18 }]}>{busy ? 'Sending…' : 'Send critical alert'}</Text>
      </Pressable>
      <Button kind="ghost" label="Cancel" onPress={() => router.back()} />
    </ScrollView>
  );
}
