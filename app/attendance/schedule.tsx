/**
 * One student's week (Student schedules → a student, `?student=`): a day at a time (Mon–Fri, opening on today), their
 * classes and the times of their own the office keeps, by when they start, each with where and with whom. The office
 * (canEdit: people.family or checkin.manage, verified) adds a time, or taps one of the student's own to change or remove
 * it: what, the days, start and end (picked, never typed), where, and who it's with (a teacher or staff member found by
 * name, or a name as written).
 */
import { useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  deleteScheduleBlock, errorText, hallPassPeople, saveScheduleBlock, studentSchedule,
  type HallPassPerson, type ScheduleBlockInput, type ScheduleItem, type StudentSchedule,
} from '../../src/api/connect';
import { clock } from '../../src/absences/labels';
import { schoolToday } from '../../src/calendar/past';
import { gradeLabel } from '../../src/comms/grades';
import { TimeField } from '../../src/forms/DateTimeField';
import { WEEKDAYS, daysLabel, openingWeekday } from '../../src/schedule/week';
import { Button, C, Card, Field, H, Loading, P, ask, s } from '../../src/ui';

const oops = (e: unknown) => Alert.alert('Schedule', errorText(e));

export default function StudentWeek() {
  const { student } = useLocalSearchParams<{ student: string }>();
  const [data, setData] = useState<StudentSchedule | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [day, setDay] = useState(() => openingWeekday(schoolToday()));
  const [form, setForm] = useState<ScheduleBlockInput | null>(null);
  const [people, setPeople] = useState<HallPassPerson[]>([]);

  const load = useCallback(async () => {
    try { setData(await studentSchedule(String(student))); setMissing(null); } catch (e) { setMissing(errorText(e)); }
  }, [student]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const items = useMemo(() => (data?.items ?? []).filter((x) => x.weekdays.includes(day)), [data, day]);

  const header = <Stack.Screen options={{ title: data?.student.name ?? 'Schedule' }} />;
  if (missing) return <View style={[s.screen, s.pad]}>{header}<Card><P>{missing}</P></Card></View>;
  if (!data) return <>{header}<Loading /></>;

  const open = (b: ScheduleBlockInput) => {
    setForm(b);
    if (!people.length) hallPassPeople().then(setPeople).catch(() => {});
  };
  const edit = (x: ScheduleItem) => open({ id: x.id, student: data.student.id, weekdays: x.weekdays, start: x.start, end: x.end, activity: x.title,
    place: x.place, staff: x.withId, with: x.with });

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      {header}
      <View style={s.row}>
        <Text style={{ flex: 1, fontSize: 20, fontWeight: '800', color: C.ink }}>{data.student.name}</Text>
        {data.student.grade != null && <Text style={{ color: C.muted, fontWeight: '700' }}>{gradeLabel(data.student.grade)}</Text>}
      </View>
      <View style={[s.row, { gap: 6 }]} accessibilityRole="tablist">
        {WEEKDAYS.map((name, i) => {
          const on = day === i + 1;
          return (
            <Pressable key={name} onPress={() => setDay(i + 1)} accessibilityRole="tab" accessibilityState={{ selected: on }}
              style={{ flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center', backgroundColor: on ? C.primary : '#fff', borderWidth: 1, borderColor: on ? C.primary : C.outline }}>
              <Text style={{ color: on ? '#fff' : C.ink, fontWeight: '700' }}>{name}</Text>
            </Pressable>
          );
        })}
      </View>

      {items.length === 0 && <Card><P muted>Nothing on {WEEKDAYS[day - 1]}. Class times come from each class’s roll (the gear → Class times).</P></Card>}
      {items.map((x) => (
        <Card key={`${x.kind}-${x.id}`} onPress={data.canEdit && x.kind === 'block' ? () => edit(x) : undefined} style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ width: 78 }}>
            <Text style={{ fontWeight: '800', color: C.primary }}>{clock(x.start)}</Text>
            <Text style={{ color: C.muted, fontSize: 13 }}>to {clock(x.end)}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink }}>{x.title}</Text>
            {!!(x.place || x.with) && <Text style={{ color: C.muted }}>{[x.place, x.with].filter(Boolean).join(' · ')}</Text>}
            {x.kind === 'block' && <Text style={{ color: C.muted, fontSize: 13 }}>{daysLabel(x.weekdays)}</Text>}
          </View>
          {data.canEdit && x.kind === 'block' && <Ionicons name="create-outline" size={18} color={C.muted} />}
        </Card>
      ))}

      {data.canEdit && !form && (
        <Button kind="ghost" label="+ Add a time" onPress={() => open({ id: null, student: data.student.id, weekdays: [day], start: '', end: '',
          activity: '', place: '', staff: null, with: '' })} />
      )}
      {form && <BlockForm form={form} people={people} onChange={setForm} onDone={() => { setForm(null); load(); }} />}
    </ScrollView>
  );
}

function BlockForm({ form, people, onChange, onDone }: {
  form: ScheduleBlockInput; people: HallPassPerson[]; onChange: (f: ScheduleBlockInput) => void; onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<ScheduleBlockInput>) => onChange({ ...form, ...p });
  const q = form.with.trim().toLowerCase();
  const matches = !form.staff && q ? people.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 5) : [];
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); onDone(); } catch (e) { oops(e); } finally { setBusy(false); } };
  const ready = form.activity.trim() && form.weekdays.length && form.start && form.end;

  return (
    <Card style={{ gap: 10 }}>
      <H>{form.id ? 'Change this time' : 'Add a time'}</H>
      <Field label="What" value={form.activity} onChangeText={(v) => set({ activity: v })} placeholder="Speech, Lunch, Reading help" maxLength={60} />
      <View style={{ gap: 6 }}>
        <Text style={{ fontWeight: '700', color: C.ink }}>Days</Text>
        <View style={[s.row, { gap: 6 }]}>
          {WEEKDAYS.map((name, i) => {
            const d = i + 1, on = form.weekdays.includes(d);
            return (
              <Pressable key={name} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={name}
                onPress={() => set({ weekdays: on ? form.weekdays.filter((x) => x !== d) : [...form.weekdays, d].sort() })}
                style={{ flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center', backgroundColor: on ? C.primary : '#fff', borderWidth: 1, borderColor: on ? C.primary : C.outline }}>
                <Text style={{ color: on ? '#fff' : C.ink, fontWeight: '700' }}>{name}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View style={[s.row, { alignItems: 'flex-start' }]}>
        <View style={{ flex: 1 }}><TimeField label="Starts" value={form.start} onChange={(v) => set({ start: v })} /></View>
        <View style={{ flex: 1 }}><TimeField label="Ends" value={form.end} onChange={(v) => set({ end: v })} /></View>
      </View>
      <Field label="Where (optional)" value={form.place} onChangeText={(v) => set({ place: v })} placeholder="Room 110" maxLength={40} />
      <Field label="With (optional)" value={form.with} onChangeText={(v) => set({ with: v, staff: null })} placeholder="A teacher or staff member" maxLength={60}
        hint={form.staff ? 'On the staff: Hall Pass suggests them.' : 'Pick them from the list to link them, or keep the name as written.'} />
      {matches.map((p) => (
        <Pressable key={p.id} onPress={() => set({ with: p.name, staff: p.id })} accessibilityRole="button" accessibilityLabel={p.name}
          style={({ pressed }) => [s.row, { paddingVertical: 8, paddingHorizontal: 4 }, pressed && { opacity: 0.6 }]}>
          <Ionicons name="person-circle-outline" size={20} color={C.primary} />
          <Text style={{ color: C.ink, fontSize: 15 }}>{p.name}</Text>
        </Pressable>
      ))}
      <View style={[s.row, { justifyContent: 'flex-end', flexWrap: 'wrap' }]}>
        {form.id && (
          <Button kind="ghost" label="Remove" disabled={busy} onPress={() => ask('Remove this time?', `${form.activity} comes off their schedule.`, 'Remove',
            () => run(() => deleteScheduleBlock(form.id!)))} />
        )}
        <Button kind="ghost" label="Cancel" disabled={busy} onPress={onDone} />
        <Button label={busy ? 'Saving…' : 'Save'} disabled={busy || !ready} onPress={() => run(() => saveScheduleBlock(form))} />
      </View>
    </Card>
  );
}
