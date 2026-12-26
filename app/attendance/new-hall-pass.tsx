/**
 * New hall pass (Hall Pass → New hall pass; a class card's Hall pass opens it on that class, `?section=`). First the
 * student: the ones checked in to the sender's classes today (marked present or late) and the ones who came to them on a
 * hall pass, each with where their schedule says they should be now and next; a student already on a pass can't be
 * picked. Then who they're going to: whoever their schedule names first (now, then next), then every teacher and staff
 * member (and a substitute on duty) by name, the school nurse on top. Going to the nurse, it asks why first (sore throat,
 * headache… src/hallPass/nurse.ts; at least one, or a note), so the nurse gets a heads-up. Then where, about how long
 * the walk takes (1–30 minutes) and a note. Sending tells the other person at once and goes to Hall Pass, where the
 * timer runs.
 */
import { useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  errorText, hallPassPeople, hallPassStudents, sendHallPass, type HallPassPerson, type HallPassStudent, type ScheduleSpot,
} from '../../src/api/connect';
import { clock } from '../../src/absences/labels';
import { NURSE_REASONS, nurseReady, toggleReason, type NurseReason } from '../../src/hallPass/nurse';
import { gradeLabel } from '../../src/comms/grades';
import { Heading } from '../../src/hub';
import { Button, C, Card, Field, Input, Loading, P, s, HEADING_GROWS } from '../../src/ui';

const ROLE: Record<string, string> = { teacher: 'Teacher', staff: 'Staff', admin: 'Office', substitute: 'Substitute' };
const spotText = (w: ScheduleSpot) => [w.title, w.place, w.with].filter(Boolean).join(' · ');

export default function NewHallPass() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  const [students, setStudents] = useState<HallPassStudent[] | null>(null);
  const [people, setPeople] = useState<HallPassPerson[]>([]);
  const [student, setStudent] = useState<HallPassStudent | null>(null);
  const [to, setTo] = useState<HallPassPerson | null>(null);
  const [find, setFind] = useState('');
  const [place, setPlace] = useState('');
  const [note, setNote] = useState('');
  const [minutes, setMinutes] = useState(5);
  const [reasons, setReasons] = useState<NurseReason[]>([]);
  const [sending, setSending] = useState(false);

  useFocusEffect(useCallback(() => {
    Promise.all([hallPassStudents(), hallPassPeople()])
      .then(([st, pe]) => { setStudents(st); setPeople(pe); })
      .catch((e) => { setStudents([]); Alert.alert('Hall Pass', errorText(e)); });
  }, []));

  // The people their schedule names (now, then next), on top as suggestions.
  const suggested = useMemo(() => {
    if (!student) return [];
    const spots = [student.where.now, student.where.next].filter((w): w is ScheduleSpot => !!w?.withId);
    return spots.flatMap((w) => {
      const p = people.find((x) => x.id === w.withId);
      return p ? [{ person: p, spot: w }] : [];
    }).filter((x, i, all) => all.findIndex((y) => y.person.id === x.person.id) === i);
  }, [student, people]);
  const found = useMemo(() => {
    const q = find.trim().toLowerCase();
    return q ? people.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 12) : [];
  }, [find, people]);
  // The school nurse, offered on top unless the schedule already suggests them.
  const nurses = useMemo(() => people.filter((p) => p.nurse && !suggested.some((x) => x.person.id === p.id)), [people, suggested]);

  const header = <Stack.Screen options={{ title: 'New hall pass' }} />;
  if (!students) return <>{header}<Loading /></>;

  const pickStudent = (x: HallPassStudent) => { setStudent(x); setTo(null); setFind(''); setPlace(''); setReasons([]); };
  const pickTo = (p: HallPassPerson, spot?: ScheduleSpot) => {
    setTo(p); setFind(''); setReasons([]);
    if (spot?.place && !place) setPlace(spot.place);
    else if (p.nurse && !place) setPlace('Nurse’s office');
  };
  const toNurse = !!to?.nurse;
  const ready = !!to && (!toNurse || nurseReady(reasons, note));
  const send = async () => {
    if (!student || !to || !ready) return;
    setSending(true);
    try {
      await sendHallPass({ student: student.id, to: to.id, place: place.trim(), note: note.trim(), minutes, reasons: toNurse ? reasons : [] });
      // Back to Hall Pass if it's underneath, else Hall Pass in this screen's place (from a class card, or a link).
      router.dismissTo('/attendance/hall-pass');
    } catch (e) { Alert.alert('Hall Pass', errorText(e)); } finally { setSending(false); }
  };

  // ---- Step 1: the student ----
  if (!student) {
    const groups = new Map<string, HallPassStudent[]>();
    for (const x of [...students].sort((a, b) => Number(b.sectionId === section) - Number(a.sectionId === section))) {
      const k = x.handed ? 'Came to you on a hall pass' : x.section ?? 'Your students';
      groups.set(k, [...(groups.get(k) ?? []), x]);
    }
    return (
      <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        {header}
        <P muted>Who’s going? Students checked in to your class today, and students who came to you on a hall pass.</P>
        {students.length === 0 && (
          <Card><P muted>Nobody to send yet. Take your class’s roll first: students marked present or late can go on a hall pass.</P></Card>
        )}
        {[...groups].map(([title, list]) => (
          <View key={title} style={{ gap: 8 }}>
            <Heading text={title} />
            {list.map((x) => (
              <Card key={x.id} onPress={x.onPass ? undefined : () => pickStudent(x)} style={{ gap: 2, opacity: x.onPass ? 0.55 : 1 }}>
                <View style={s.row}>
                  <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: C.ink }}>{x.name}</Text>
                  {x.grade != null && <Text style={{ color: C.muted }}>{gradeLabel(x.grade)}</Text>}
                  {!x.onPass && <Ionicons name="chevron-forward" size={18} color={C.muted} />}
                </View>
                {x.onPass ? <Text style={{ color: C.muted }}>On the way to {x.onPass}</Text> : <Where s={x} />}
              </Card>
            ))}
          </View>
        ))}
      </ScrollView>
    );
  }

  // ---- Step 2: who they're going to, where, how long ----
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      {header}
      <Card style={{ gap: 4 }}>
        <View style={s.row}>
          <Ionicons name="walk" size={22} color={C.primary} />
          <Text style={{ flex: 1, fontSize: 18, fontWeight: '800', color: C.ink }}>{student.name}</Text>
          <Text style={{ color: C.primary, fontWeight: '700' }} onPress={() => setStudent(null)} accessibilityRole="button">Change</Text>
        </View>
        <Where s={student} />
      </Card>

      <Heading text="Going to" />
      {to ? (
        <Card style={{ gap: 2 }}>
          <View style={s.row}>
            <Ionicons name="person-circle-outline" size={22} color={C.primary} />
            <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: C.ink }}>{to.name}</Text>
            <Text style={{ color: C.primary, fontWeight: '700' }} onPress={() => setTo(null)} accessibilityRole="button">Change</Text>
          </View>
          <Text style={{ color: C.muted }}>{to.nurse ? 'School nurse' : ROLE[to.role] ?? 'Staff'} · told as soon as you send it</Text>
        </Card>
      ) : (
        <>
          {nurses.map((p) => (
            <Card key={p.id} onPress={() => pickTo(p)} style={{ gap: 2 }}>
              <View style={s.row}>
                <Ionicons name="medkit-outline" size={18} color={C.primary} />
                <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: C.ink }}>{p.name}</Text>
                <Ionicons name="chevron-forward" size={18} color={C.muted} />
              </View>
              <Text style={{ color: C.muted }}>School nurse</Text>
            </Card>
          ))}
          {suggested.map(({ person, spot }) => (
            <Card key={person.id} onPress={() => pickTo(person, spot)} style={{ gap: 2 }}>
              <View style={s.row}>
                <Ionicons name="calendar-outline" size={18} color={C.primary} />
                <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: C.ink }}>{person.name}</Text>
                <Ionicons name="chevron-forward" size={18} color={C.muted} />
              </View>
              <Text style={{ color: C.muted }}>On their schedule: {spot.title} at {clock(spot.start)}{spot.place ? ` · ${spot.place}` : ''}</Text>
            </Card>
          ))}
          <Input value={find} onChangeText={setFind} placeholder="Find a teacher or staff member" autoCorrect={false} />
          {found.map((p) => (
            <Pressable key={p.id} onPress={() => pickTo(p)} accessibilityRole="button" accessibilityLabel={p.name}
              style={({ pressed }) => [s.row, { paddingVertical: 10, paddingHorizontal: 4, borderBottomWidth: 1, borderColor: C.outline }, pressed && { opacity: 0.6 }]}>
              <Text style={{ flex: 1, fontSize: 16, color: C.ink }}>{p.name}</Text>
              <Text style={{ color: C.muted }}>{p.nurse ? 'School nurse' : ROLE[p.role] ?? 'Staff'}</Text>
            </Pressable>
          ))}
          {!!find.trim() && found.length === 0 && <P muted>Nobody by that name on the staff.</P>}
        </>
      )}

      {toNurse && (
        <View style={{ gap: 8 }}>
          <Heading text="Why are they going to the nurse?" />
          <Text style={{ color: C.muted }}>Choose all that fit, so {to.name.split(' ')[0]} knows before they walk in.</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {NURSE_REASONS.map((r) => {
              const on = reasons.includes(r.key);
              return (
                <Pressable key={r.key} onPress={() => setReasons(toggleReason(reasons, r.key))} accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }} accessibilityLabel={r.label}
                  style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 9, paddingHorizontal: 14,
                    borderRadius: 20, borderWidth: 1, borderColor: on ? C.primary : C.outline, backgroundColor: on ? C.primary : '#fff' },
                    pressed && { opacity: 0.7 }]}>
                  {on && <Ionicons name="checkmark" size={16} color="#fff" />}
                  <Text style={{ fontSize: 15, fontWeight: '600', color: on ? '#fff' : C.ink }}>{r.label}</Text>
                </Pressable>
              );
            })}
          </View>
          {!nurseReady(reasons, note) && <Text style={{ color: C.muted, fontSize: 13 }}>Choose at least one, or write a note below.</Text>}
        </View>
      )}
      <Field label="Where (optional)" value={place} onChangeText={setPlace} placeholder="Room 110, the office, the nurse" maxLength={60} />
      <View style={{ gap: 6 }}>
        <Text style={{ fontWeight: '700', color: C.ink }}>About how long is the walk?</Text>
        <View style={[s.row, { gap: 14 }]}>
          <Step icon="remove" label="A minute less" disabled={minutes <= 1} onPress={() => setMinutes(minutes - 1)} />
          <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ fontSize: 22, fontWeight: '800', color: C.ink, minWidth: 92, textAlign: 'center' }}
            accessibilityLiveRegion="polite">{minutes} {minutes === 1 ? 'minute' : 'minutes'}</Text>
          <Step icon="add" label="A minute more" disabled={minutes >= 30} onPress={() => setMinutes(minutes + 1)} />
        </View>
        <Text style={{ color: C.muted, fontSize: 13 }}>Both timers turn amber once it takes longer than this.</Text>
      </View>
      <Field label={toNurse ? 'Note for the nurse (optional)' : 'Note (optional)'} value={note} onChangeText={setNote}
        placeholder={toNurse ? 'Fell at recess, scraped left knee' : 'Speech, make-up quiz'} maxLength={200} />
      <Button label={sending ? 'Sending…' : !to ? 'Choose who they’re going to' : !ready ? 'Tell the nurse why first'
        : `Send ${student.name.split(' ')[0]} to ${to.name}`}
        disabled={!ready || sending} onPress={send} />
    </ScrollView>
  );
}

/** Where a student's schedule says they should be now, and next. */
function Where({ s: x }: { s: HallPassStudent }) {
  const { now, next } = x.where;
  if (!now && !next) return null;
  return (
    <View style={{ gap: 1 }}>
      {now && <Text style={{ color: C.muted }}>Now: {spotText(now)}</Text>}
      {next && <Text style={{ color: C.muted }}>Next at {clock(next.start)}: {spotText(next)}</Text>}
    </View>
  );
}

function Step({ icon, label, disabled, onPress }: { icon: 'add' | 'remove'; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} hitSlop={8}
      style={({ pressed }) => [{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.outline, backgroundColor: '#fff',
        alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : 1 }, pressed && { opacity: 0.6 }]}>
      <Ionicons name={icon} size={22} color={C.primary} />
    </Pressable>
  );
}
