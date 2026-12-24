/**
 * Critical alerts (Apps → Alerts; teachers, staff and admins, and substitutes while on duty). Active alerts with
 * I'm safe / I need help; for admins who send them (alerts.send), the live roll call and
 * the all clear. Earlier alerts are listed below. The Alert map (alerts.map) is here too,
 * and admins verify with their authenticator app on this screen.
 */
import { useCallback, useState } from 'react';
import { Alert, Platform, ScrollView, Text, View } from 'react-native';
import { Stack, router, useFocusEffect } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import {
  endAlert, getUser, isSchoolStaff, isSubstitute, live, myAccess, session,
  type Access, type AlertAnswer, type CriticalAlert, type Person,
} from '../../src/api/connect';
import { AnswerButtons, RollCall } from '../../src/alerts/AlertParts';
import { alertKind } from '../../src/alerts/kinds';
import { refreshAlerts, useAlerts } from '../../src/alerts/liveAlerts';
import { activeAlerts, unverified } from '../../src/alerts/watch';
import { clock } from '../../src/carline/time';
import { mayHave, needsCodeFor } from '../../src/comms/mfa';
import { VerifyCard } from '../../src/comms/MfaGate';
import { Button, C, Card, Field, H, Loading, P, s } from '../../src/ui';

const when = (iso: string) => `${new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${clock(iso)}`;
const sentBy = (a: CriticalAlert) => {
  const p = a.createdBy ? getUser(a.createdBy) : null;
  return p ? ` by ${p.firstName} ${p.lastName}`.trimEnd() : '';
};

function ActiveAlert({ alert, answer, answerUnknown, canSend, tick }: {
  alert: CriticalAlert; answer?: AlertAnswer; answerUnknown: boolean; canSend: boolean; tick: number;
}) {
  const kind = alertKind(alert.kind);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const allClear = () => {
    const go = () => {
      setBusy(true);
      endAlert(alert.id, note).then(() => { setNote(''); refreshAlerts(); }).catch((e) => Alert.alert('Critical alert', e.message)).finally(() => setBusy(false));
    };
    if (Platform.OS === 'web') { if (globalThis.confirm?.('Give the all clear? Every teacher and staff member is told.')) go(); return; }
    Alert.alert('Give the all clear?', 'Every teacher and staff member is told the alert is over.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'All clear', onPress: go },
    ]);
  };
  return (
    <Card style={{ gap: 12, borderWidth: 2, borderColor: kind.color }}>
      <View style={[s.row, { gap: 10 }]}>
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: kind.color, alignItems: 'center', justifyContent: 'center' }}>
          <MaterialCommunityIcons name={kind.icon} size={26} color="#fff" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: kind.color, fontWeight: '900', letterSpacing: 1, fontSize: 12 }}>ACTIVE · {kind.label.toUpperCase()}</Text>
          <Text style={{ fontSize: 20, fontWeight: '800', color: C.ink }}>{alert.title}</Text>
        </View>
      </View>
      {!!alert.body && <Text style={{ fontSize: 16, lineHeight: 23, color: C.ink }}>{alert.body}</Text>}
      <P muted>Sent {when(alert.createdAt)}{sentBy(alert)}</P>
      {answerUnknown && !answer && <P muted>The app couldn't check whether you've answered. If you're not sure, answer again.</P>}
      <AnswerButtons alert={alert} answer={answer} />
      {canSend && (
        <View style={{ gap: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: C.line }}>
          <H>Who's answered</H>
          <RollCall alertId={alert.id} tick={tick} />
          <Field label="All clear message (optional)" placeholder="Police have cleared the building." value={note} onChangeText={setNote} maxLength={500} />
          <Button label={busy ? 'Sending…' : 'Give the all clear'} disabled={busy} onPress={allClear} />
        </View>
      )}
    </Card>
  );
}

/** Who gets alerts. The full-screen alert and its notification open this screen, so it lets in everyone they reach. */
const getsAlerts = (p: Person | null | undefined) => isSchoolStaff(p) || isSubstitute(p);

export default function Alerts() {
  const [me, setMe] = useState<Person | null | undefined>(undefined);
  const [access, setAccess] = useState<Access | null>(null);
  const known = useAlerts();
  const [checking, setChecking] = useState(false);

  const load = useCallback(async () => {
    const p = await session().catch(() => null);
    setMe(p);
    if (!getsAlerts(p)) return;
    refreshAlerts();
    setAccess(await myAccess().catch(() => null));
  }, []);
  const verified = useCallback(() => { load(); }, [load]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const header = <Stack.Screen options={{ title: 'Critical alerts' }} />;
  const box = (body: React.ReactNode) => <View style={[s.screen, s.pad]}>{header}{body}</View>;
  if (!live) return box(<Card><P muted>Critical alerts need the school server; this build is running on demo data.</P></Card>);
  if (me === undefined) return <>{header}<Loading /></>;
  if (!getsAlerts(me)) return box(<Card><H>For teachers and staff</H><P muted>Critical alerts go to the school's teachers and staff.</P></Card>);

  const canSend = !!access?.permissions.includes('alerts.send');
  const needsCode = needsCodeFor(access, 'alerts.send');
  const active = activeAlerts(known);
  const earlier = known.alerts.filter((a) => a.endedAt);
  const problem = unverified(known);
  const again = () => { setChecking(true); refreshAlerts().finally(() => setChecking(false)); };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      {header}
      {canSend && <Button label="Send a critical alert" onPress={() => router.push('/alerts/new')} />}
      {needsCode && <VerifyCard why="Admins who send critical alerts verify first." onVerified={verified} />}

      {!!problem && (
        <Card style={{ gap: 10, borderWidth: 2, borderColor: C.danger }}>
          <View style={[s.row, { gap: 10 }]}>
            <Ionicons name="cloud-offline" size={24} color={C.danger} />
            <Text style={{ flex: 1, fontSize: 18, fontWeight: '800', color: C.danger }} accessibilityRole="header">Unable to verify</Text>
          </View>
          <Text style={{ color: C.ink, fontSize: 15, lineHeight: 21 }} accessibilityLiveRegion="polite">{problem}</Text>
          <Button label={checking ? 'Checking…' : 'Try again'} disabled={checking} onPress={again} />
        </Card>
      )}
      {!problem && known.checkedAt === null && <Card><P muted>Checking for active alerts…</P></Card>}
      {!problem && known.checkedAt !== null && active.length === 0 && (
        <Card style={{ gap: 6 }}>
          {/* Off duty the database shows a substitute none, so an empty list never tells them the school is clear. */}
          <H>{isSubstitute(me) ? 'No alerts for you' : 'No active alerts'}</H>
          {isSubstitute(me) && <P>You get critical alerts only while on duty, so outside those hours there may be one the app doesn't show. If you're still at school, follow its directions.</P>}
          <P muted>When the administration sends one, it fills the screen until you answer I'm safe or I need help. My profile → Emergency alerts shows whether this phone gets them with the app closed.</P>
        </Card>
      )}
      {active.map((a) => (
        <ActiveAlert key={a.id} alert={a} answer={known.answers.find((x) => x.alertId === a.id)} answerUnknown={known.answersFailed} canSend={canSend} tick={known.looks} />
      ))}

      {earlier.length > 0 && (
        <>
          <Text style={{ fontSize: 13, fontWeight: '800', color: C.muted, letterSpacing: 0.5, marginTop: 8 }}>EARLIER ALERTS</Text>
          {earlier.map((a) => {
            const kind = alertKind(a.kind);
            return (
              <Card key={a.id} style={{ flexDirection: 'row', gap: 12, opacity: 0.75 }}>
                <MaterialCommunityIcons name={kind.icon} size={24} color={kind.color} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontWeight: '700', color: C.ink }}>{a.title}</Text>
                  <P muted>{when(a.createdAt)} · all clear {clock(a.endedAt!)}</P>
                  {!!a.endNote && <P muted>{a.endNote}</P>}
                </View>
              </Card>
            );
          })}
        </>
      )}

      {mayHave(access, 'alerts.map') && (
        <Card onPress={() => router.push('/alerts/map')} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 }}>
          <Ionicons name="wifi" size={22} color={C.primary} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '800', color: C.ink }}>Alert map</Text>
            <P muted>The Wi-Fi access points and the room each one is in, so answers show where people are.</P>
          </View>
          <Ionicons name="chevron-forward" size={18} color={C.muted} />
        </Card>
      )}
    </ScrollView>
  );
}
