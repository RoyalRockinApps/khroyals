/**
 * Hall Pass (Classes → Hall Pass; a hall pass notification and Needs you today open it), for teachers, staff and
 * substitutes on duty. A teacher sends a student checked in to their class (or one who came to them on a pass) to another
 * teacher or staff member (app/attendance/new-hall-pass.tsx); the other person is told at once. Both see the pass here
 * with a timer running from when it was sent (by the server's clock, so two phones agree), amber once the walk takes longer
 * than it should. The person the student went to confirms they arrived (the sender is told); the sender can call it off.
 * A pass to the school nurse shows why the student went (src/hallPass/nurse.ts). The day's finished passes follow. It
 * reloads every 15 seconds while open. The office marks who the school nurse is behind the header gear.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, RefreshControl, ScrollView, Text, View } from 'react-native';
import { Stack, router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  cancelHallPass, errorText, hallPassArrived, hallPassesMine, isSchoolStaff, isSubstitute, live, me as currentPerson, myAccess, session,
  type Access, type HallPass, type HallPassList, type Person,
} from '../../src/api/connect';
import { manageHeader } from '../../src/ManageButton';
import { mayHave } from '../../src/comms/mfa';
import { reasonsText } from '../../src/hallPass/nurse';
import { Band, GoldButton, Heading, Stat, Stats } from '../../src/hub';
import { minutesLabel, timerLabel } from '../../src/hallPass/timer';
import { Button, C, Card, Loading, P, ask, s, HEADING_GROWS } from '../../src/ui';

const AMBER = '#B45309';
const GREEN = '#15803D';
const at = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const oops = (e: unknown) => Alert.alert('Hall Pass', errorText(e));

export default function HallPassScreen() {
  const [me, setMe] = useState<Person | null | undefined>(undefined);
  const [list, setList] = useState<HallPassList | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const skew = useRef(0);   // the server's clock minus this device's
  const now = useClock(!!list?.passes.some((p) => p.open));

  const load = useCallback(async () => {
    try {
      const p = live ? await session() : currentPerson();
      setMe(p);
      myAccess().then(setAccess).catch(() => setAccess(null));
      if (!p || !(isSchoolStaff(p) || isSubstitute(p))) return;
      const l = await hallPassesMine();
      skew.current = Date.parse(l.now) - Date.now();
      setList(l);
    } catch (e) { setMe((m) => m ?? null); setList((l) => l ?? { now: new Date().toISOString(), passes: [] }); oops(e); }
  }, []);
  useFocusEffect(useCallback(() => {
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]));

  const office = ['people.family', 'checkin.manage'].some((x) => mayHave(access, x));
  const header = (
    <Stack.Screen options={{ title: 'Hall Pass', headerRight: manageHeader('Hall Pass', office
      ? [{ icon: 'medkit-outline', label: 'School nurse', sub: 'Who gets passes with a reason why', href: '/attendance/nurse' }] : []) }} />
  );
  if (me === undefined) return <>{header}<Loading /></>;
  if (!me || !(isSchoolStaff(me) || isSubstitute(me))) {
    return <View style={[s.screen, s.pad]}>{header}<Card><P>Hall Pass is for teachers and staff.</P></Card></View>;
  }
  if (!list) return <>{header}<Loading /></>;

  const open = list.passes.filter((p) => p.open);
  const done = list.passes.filter((p) => !p.open);
  const coming = open.filter((p) => p.direction === 'in').length;
  const act = (id: string, run: () => Promise<unknown>) => { setBusy(id); run().then(load).catch(oops).finally(() => setBusy(null)); };
  const elapsed = (p: HallPass) => Math.max(0, now + skew.current - Date.parse(p.sentAt));

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
      {header}
      <Band>
        <Stats>
          <Stat n={coming} label="On the way to you" alert />
          <Stat n={open.length - coming} label="Sent by you" />
          <Stat n={done.filter((p) => p.arrivedAt).length} label="Arrived today" />
        </Stats>
        <GoldButton icon="walk" label="New hall pass" onPress={() => router.push('/attendance/new-hall-pass')} />
      </Band>

      {open.length > 0 && <Heading text="On the way" />}
      {open.length === 0 && (
        <Card><P muted>Nobody is on a hall pass to or from you. Send a student who is checked in to your class to another teacher or the office; you both see a timer until they arrive.</P></Card>
      )}
      {open.map((p) => {
        const ms = elapsed(p);
        const over = ms > p.minutes * 60_000;
        const color = over ? AMBER : C.primary;
        const incoming = p.direction === 'in';
        return (
          <Card key={p.id} style={{ gap: 10, borderColor: over ? AMBER : C.outline, borderWidth: over ? 2 : 1 }}>
            <View style={[s.row, { alignItems: 'flex-start' }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }}>{p.student}</Text>
                <Text style={{ color: C.ink }}>
                  {incoming ? `Coming to you from ${p.from}` : `Going to ${p.to}`}{p.place ? ` · ${p.place}` : ''}
                </Text>
                {!!p.section && <Text style={{ color: C.muted }}>Left {p.section}</Text>}
                <Reasons p={p} />
                {!!p.note && <Text style={{ color: C.muted, fontStyle: 'italic' }}>“{p.note}”</Text>}
              </View>
              <View style={{ alignItems: 'flex-end' }} accessible accessibilityLabel={`On the way ${minutesLabel(ms)}${over ? ', longer than expected' : ''}`}>
                <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ fontSize: 30, fontWeight: '800', color, fontVariant: ['tabular-nums'] }}>{timerLabel(ms)}</Text>
                <Text style={{ color: over ? AMBER : C.muted, fontWeight: over ? '800' : '500', fontSize: 13 }}>
                  {over ? `Over ${p.minutes} min` : `of about ${p.minutes} min`}
                </Text>
              </View>
            </View>
            <View style={{ height: 6, borderRadius: 3, backgroundColor: C.line, overflow: 'hidden' }}>
              <View style={{ width: `${Math.min(100, (ms / (p.minutes * 60_000)) * 100)}%`, height: 6, backgroundColor: color }} />
            </View>
            {incoming ? (
              <Button label={busy === p.id ? 'Confirming…' : `${p.student.split(' ')[0]} is here`} disabled={busy === p.id}
                onPress={() => act(p.id, () => hallPassArrived(p.id))} />
            ) : (
              <View style={[s.row, { justifyContent: 'space-between' }]}>
                <Text style={{ color: C.muted, flex: 1 }}>Sent at {at(p.sentAt)}. {p.to.split(' ')[0]} confirms when they arrive.</Text>
                <Button kind="ghost" label="Call off" disabled={busy === p.id}
                  onPress={() => ask('Call off this hall pass?', `${p.to} is told ${p.student.split(' ')[0]} isn't coming.`, 'Call off',
                    () => act(p.id, () => cancelHallPass(p.id)))} />
              </View>
            )}
          </Card>
        );
      })}

      {done.length > 0 && <Heading text="Earlier today" />}
      {done.map((p) => (
        <Card key={p.id} style={{ gap: 2 }}>
          <View style={s.row}>
            <Ionicons name={p.arrivedAt ? 'checkmark-circle' : 'close-circle-outline'} size={20} color={p.arrivedAt ? GREEN : C.muted} />
            <Text style={{ flex: 1, fontWeight: '700', color: C.ink }}>
              {p.student} {p.direction === 'in' ? `from ${p.from}` : `to ${p.to}`}
            </Text>
          </View>
          <Reasons p={p} />
          <Text style={{ color: C.muted }}>
            {p.arrivedAt
              ? `Sent ${at(p.sentAt)} · arrived ${at(p.arrivedAt)} (${minutesLabel(Date.parse(p.arrivedAt) - Date.parse(p.sentAt))})`
              : p.cancelledAt ? `Sent ${at(p.sentAt)} · called off${p.cancelledBy ? ` by ${p.cancelledBy}` : ''} at ${at(p.cancelledAt)}`
              : `Sent ${at(p.sentAt)} · never confirmed`}
          </Text>
        </Card>
      ))}
    </ScrollView>
  );
}

/** Why they went to the nurse, when it's a pass to the nurse. */
function Reasons({ p }: { p: HallPass }) {
  const text = reasonsText(p.reasons ?? []);
  if (!text) return null;
  return (
    <View style={[s.row, { gap: 6 }]}>
      <Ionicons name="medkit" size={16} color="#B91C1C" />
      <Text style={{ flex: 1, color: '#B91C1C', fontWeight: '700' }}>{text}</Text>
    </View>
  );
}

/** The time now, ticking every second while `running` (a pass is on the way), else every minute. */
function useClock(running: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), running ? 1000 : 60_000);
    return () => clearInterval(t);
  }, [running]);
  return now;
}
