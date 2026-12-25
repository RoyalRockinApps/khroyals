/**
 * Car line board for a big screen (a TV or monitor in the office or at the door, or an iPad on a stand), drawn by
 * src/carline/BigBoard.tsx: every car that has announced today, live. Staff only (carline_board, carline_coming). It keeps
 * the screen awake; the X goes back to the car line. The line stays current through src/carline/useFreshLine.ts, like the
 * phones', and is read again every minute in case a live update was missed. A TV nobody signs in on shows the same board
 * from app/tv.tsx.
 */
import { useCallback } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Stack, router, useFocusEffect } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import {
  carlineBoard, carlineComing, carlineConfig, errorText, isSchoolStaff, isSubstitute, live, schoolBreaks, session, type Person,
} from '../src/api/connect';
import { schoolToday } from '../src/calendar/past';
import { BG, BarButton, BigBoard, SOFT, type BigLine } from '../src/carline/BigBoard';
import { useFreshLine } from '../src/carline/useFreshLine';
import { SCHOOL } from '../src/school';

/** Back to the car line it was opened from; opened straight from its web address, to the car line instead of the tabs. */
const exit = () => router.dismissTo('/carline');

type Board = BigLine & { person: Person | null };
const EMPTY: Board = { person: null, board: [], config: null, coming: [], breaks: [] };

async function readBoard(): Promise<Partial<Board>> {
  const person = await session();
  if (!isSchoolStaff(person) && !isSubstitute(person)) return { ...EMPTY, person };   // a sub's board opens only while on duty (the server says)
  // No School days from three weeks back to three weeks ahead: the breaks and holidays coming up, and the school days around them.
  const day = (days: number) => schoolToday(new Date(Date.now() + days * 86_400_000));
  const [board, config, breaks, coming] = await Promise.all([carlineBoard(), carlineConfig(),
    schoolBreaks(day(-21), day(21)).catch(() => undefined), carlineComing().catch(() => undefined)]);
  return { person, board, config, breaks, coming };
}

export default function CarLineBoard() {
  useKeepAwake();
  const line = useFreshLine(EMPTY, readBoard);
  const { refresh, failed: stale } = line;
  useFocusEffect(useCallback(() => {
    const reload = setInterval(refresh, 60_000);   // left on all day: in case a live update was missed
    return () => clearInterval(reload);
  }, [refresh]));

  const screen = (body: React.ReactNode) => (
    <View style={{ flex: 1, backgroundColor: BG }}>
      <Stack.Screen options={{ title: 'Car line board', headerShown: false }} />
      {body}
    </View>
  );

  if (!live) return screen(<Message title="Car line needs the school server" text={`This build is running on demo data without ${SCHOOL.connectName}.`} />);
  if (!line.data && stale) return screen(<Message title="Couldn't load the car line" text={errorText(line.error)} onRetry={refresh} />);
  if (!line.data) return screen(<View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color="#fff" size="large" /></View>);
  if (!isSchoolStaff(line.data.person) && !isSubstitute(line.data.person)) return screen(<Message title="For school staff" text="Sign in with a teacher or staff account to show the car line on this screen." />);

  return screen(<BigBoard line={line.data} stale={stale} checkedAt={line.checkedAt} onExit={exit} />);
}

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
