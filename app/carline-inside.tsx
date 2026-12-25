/**
 * The pickup display for children lining up inside (Car Line → For students, staff only): a class, or some grades, each child
 * green when their car is in line, yellow when it's on the way ("I'm on my way", with the minutes) and red until then, always
 * with words too. Children who have gone home, are absent or are staying don't show. The line stays current through
 * src/carline/useFreshLine.ts, like the big screen; when it can't, it says since when. Nothing here says who is coming.
 */
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import { Ionicons } from '@expo/vector-icons';
import { carlineInside, errorText, isSchoolStaff, live, myClassAttendance, session, type InsideRow, type Person } from '../src/api/connect';
import { BG, BarButton, FullScreenButton, SOFT } from '../src/carline/BigBoard';
import { boardTextSize } from '../src/carline/board';
import { clock } from '../src/carline/format';
import { INSIDE, insideChoice, insideGroups, insideWords } from '../src/carline/inside';
import { useFreshLine } from '../src/carline/useFreshLine';
import { GRADES } from '../src/comms/grades';
import { SCHOOL } from '../src/school';
import { Button } from '../src/ui';

const AMBER = '#F59E0B';
const COLOR = { line: { bg: '#15803D', ink: '#fff' }, coming: { bg: '#FACC15', ink: '#1F2937' }, none: { bg: '#B91C1C', ink: '#fff' } };
const exit = () => router.dismissTo('/carline');

type Choice = NonNullable<ReturnType<typeof insideChoice>>;

export default function CarLineInside() {
  useKeepAwake();
  const { section, grades } = useLocalSearchParams<{ section?: string; grades?: string }>();
  const choice = insideChoice(section, grades);
  return (
    <View style={{ flex: 1, backgroundColor: BG }}>
      <Stack.Screen options={{ title: 'Pickup display', headerShown: false }} />
      {!live ? <Message title="Car line needs the school server" text={`This build is running on demo data without ${SCHOOL.connectName}.`} />
        : choice ? <Display key={JSON.stringify(choice)} choice={choice} /> : <Choose />}
    </View>
  );
}

function Display({ choice }: { choice: Choice }) {
  const { width } = useWindowDimensions();
  const u = boardTextSize(width);
  const line = useFreshLine<{ person: Person | null; rows: InsideRow[] }>({ person: null, rows: [] }, async () => {
    const person = await session();
    return { person, rows: isSchoolStaff(person) ? await carlineInside(choice) : [] };
  });
  const { refresh, failed: stale, checkedAt } = line;
  useFocusEffect(useCallback(() => { const t = setInterval(refresh, 60_000); return () => clearInterval(t); }, [refresh]));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, []);

  if (!line.data && stale) return <Message title="Couldn't load the car line" text={errorText(line.error)} onRetry={refresh} />;
  if (!line.data) return <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color="#fff" size="large" /></View>;
  if (!isSchoolStaff(line.data.person)) return <StaffOnly />;
  const groups = insideGroups(line.data.rows);
  const across = Math.max(1, Math.floor((width - u * 2) / (u * 13)));
  const gap = u * 0.5, tile = (width - u * 2 - gap * (across - 1)) / across - 0.5;
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: u, padding: u }}>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={{ color: '#fff', fontSize: u * 1.6, fontWeight: '900' }}>Pickup</Text>
          {stale && <Text accessibilityLiveRegion="polite" style={{ color: AMBER, fontSize: u * 0.8, fontWeight: '700' }}>{`Not updating, as of ${clock(new Date(checkedAt ?? now).toISOString())}`}</Text>}
        </View>
        <Text style={{ color: '#fff', fontSize: u * 1.5, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{clock(new Date(now).toISOString())}</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <BarButton icon="people" label="Choose a class or grades" iconOnly onPress={() => router.setParams({ section: '', grades: '' })} />
          {Platform.OS === 'web' && <FullScreenButton />}
          <BarButton icon="close" label="Close display" iconOnly onPress={exit} />
        </View>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: u, paddingBottom: u * 2, gap: u }}>
        {groups.length === 0 && <Text style={{ color: SOFT, fontSize: u * 1.1, fontWeight: '600', textAlign: 'center', paddingVertical: u * 2 }}>Nobody is left to pick up here.</Text>}
        {groups.map((g) => (
          <View key={g.state} style={{ gap }}>
            <Text accessibilityRole="header" style={{ color: SOFT, fontSize: u * 0.8, fontWeight: '800', letterSpacing: 1 }}>{`${INSIDE[g.state].title} (${g.rows.length})`}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
              {g.rows.map((r) => {
                const c = COLOR[r.state], big = r.state === 'line' ? 1.2 : 1;
                return (
                  <View key={r.id} accessible accessibilityLabel={`${r.name}: ${INSIDE[r.state].title.toLowerCase()}, ${insideWords(r, now)}`}
                    style={{ width: tile, flexDirection: 'row', alignItems: 'center', gap: u * 0.6, padding: u * 0.7, borderRadius: u * 0.6, backgroundColor: c.bg }}>
                    <Ionicons name={INSIDE[r.state].icon} size={u * 1.5 * big} color={c.ink} />
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={2} style={{ color: c.ink, fontSize: u * big, fontWeight: '900' }}>{r.name}</Text>
                      <Text style={{ color: c.ink, fontSize: u * 0.75, fontWeight: '700' }}>{insideWords(r, now)}</Text>
                    </View>
                    {!!r.number && <Text style={{ color: c.ink, fontSize: u * 1.1, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{r.number}</Text>}
                  </View>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>
    </>
  );
}

/** What to show: one of your classes, or any grades. */
function Choose() {
  const [mine, setMine] = useState<{ id: string; name: string }[]>([]);
  const [person, setPerson] = useState<Person | null | undefined>(undefined);
  const [picked, setPicked] = useState<number[]>([]);
  useEffect(() => {
    let on = true;
    session().then((p) => { if (on) setPerson(p); }, () => { if (on) setPerson(null); });
    myClassAttendance().then((c) => { if (on) setMine(c); }, () => {});   // the grades are still there
    return () => { on = false; };
  }, []);
  if (person === undefined) return <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color="#fff" size="large" /></View>;
  if (!isSchoolStaff(person)) return <StaffOnly />;
  const chip = (key: string, label: string, on: boolean, onPress: () => void) => (
    <Pressable key={key} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={{ paddingHorizontal: 16, paddingVertical: 12, borderRadius: 999, borderWidth: 1, borderColor: on ? '#fff' : '#3A4160', backgroundColor: on ? '#fff' : 'transparent' }}>
      <Text style={{ color: on ? BG : '#fff', fontWeight: '700', fontSize: 16 }}>{label}</Text>
    </Pressable>
  );
  const heading = (t: string) => <Text accessibilityRole="header" style={{ color: SOFT, fontSize: 14, fontWeight: '800', letterSpacing: 1 }}>{t}</Text>;
  return (
    <ScrollView contentContainerStyle={{ padding: 24, gap: 18, maxWidth: 720, width: '100%', alignSelf: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text accessibilityRole="header" style={{ flex: 1, color: '#fff', fontSize: 28, fontWeight: '900' }}>Pickup display</Text>
        <BarButton icon="close" label="Close display" iconOnly onPress={exit} />
      </View>
      <Text style={{ color: SOFT, fontSize: 16 }}>For a screen where children line up. Each child is green when their car is here, yellow when it’s on the way and red until then.</Text>
      {mine.length > 0 && heading('YOUR CLASSES')}
      {mine.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{mine.map((c) => chip(c.id, c.name, false, () => router.setParams({ section: c.id })))}</View>}
      {heading('GRADES')}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {GRADES.map((g) => chip(String(g.value), g.label, picked.includes(g.value), () => setPicked((p) => (p.includes(g.value) ? p.filter((x) => x !== g.value) : [...p, g.value]))))}
      </View>
      <Button label="Show these grades" disabled={!picked.length} onPress={() => router.setParams({ grades: [...picked].sort((a, b) => a - b).join(',') })} />
    </ScrollView>
  );
}

const StaffOnly = () => <Message title="For school staff" text="Sign in with a teacher or staff account to show the pickup display." />;

function Message({ title, text, onRetry }: { title: string; text: string; onRetry?: () => void }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
      <Text style={{ color: '#fff', fontSize: 24, fontWeight: '800', textAlign: 'center' }}>{title}</Text>
      <Text style={{ color: SOFT, fontSize: 16, textAlign: 'center', maxWidth: 520 }}>{text}</Text>
      <View style={{ flexDirection: 'row', gap: 12, marginTop: 8 }}>
        {onRetry && <BarButton label="Try again" icon="refresh" onPress={onRetry} />}
        <BarButton label="Back to Car Line" icon="arrow-back" onPress={exit} />
      </View>
    </View>
  );
}
