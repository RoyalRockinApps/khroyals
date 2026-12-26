/**
 * Car Line app (like PikMyKid). Parents tap Check In from school (the
 * app checks they're within the pickup radius); all staff see the line live
 * with pickup numbers and confirm each pickup. That's the staff version, on the Main
 * Page's Staff view; staff who are also parents can switch to their children there, and
 * on Standard they see the parent version. Car line leads and the office open the settings.
 * Parents can transfer pickup to someone else for a day; the person asked answers at the top.
 * Parents say "I'm on my way" with when they'll arrive; staff see who's coming under the line (carline_coming).
 * The line stays current through src/carline/useFreshLine.ts, and says so on screen when it can't.
 */
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Stack, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  carlineBoard, carlineComing, carlineConfig, carlineOnWayMine, carlineToday, errorText, isFamily, live, myChildren, myPickupChildren, myVehicles,
  pickupNumbers, pickupTransfers, session, type BoardRow, type CarlineConfig, type ComingRow, type OnTheWay, type Person, type Pickup,
  type PickupTransfers, type Vehicle,
} from '../src/api/connect';
import { DutyView } from '../src/carline/DutyView';
import { ParentView } from '../src/carline/ParentView';
import { TransferAsks } from '../src/carline/Transfers';
import { settled } from '../src/carline/board';
import { hoursLabel } from '../src/carline/format';
import { freshness, staleNote } from '../src/carline/freshLine';
import { untilLineChanges } from '../src/carline/time';
import { useFreshLine } from '../src/carline/useFreshLine';
import { useStaffView } from '../src/staffView';
import { Button, C, Card, H, Loading, P, s } from '../src/ui';
import { ManageButton } from '../src/ManageButton';
import { SCHOOL } from '../src/school';

const isStaff = (p: Person | null) => !!p && ['admin', 'teacher', 'staff'].includes(p.schoolRole) && !p.pending;

type Line = {
  person: Person | null; kids: Person[]; vehicles: Vehicle[]; pickups: Pickup[]; board: BoardRow[]; numbers: Record<string, string>;
  config: CarlineConfig | null; transfers: PickupTransfers;
  /** "On the way" for the children you pick up; `coming`, for staff: everyone on the way. */
  onWay: OnTheWay[]; coming: ComingRow[];
  /** A parent (not Family, not only a pickup person) can transfer their children's pickup. */
  parentOf: boolean;
};
const EMPTY: Line = {
  person: null, kids: [], vehicles: [], pickups: [], board: [], numbers: {}, config: null, transfers: { children: [], asked: [] },
  onWay: [], coming: [], parentOf: false,
};
/** A part the car line can do without for now: what's on screen stays when it can't be read. */
const quiet = <T,>(p: Promise<T>): Promise<T | undefined> => p.catch(() => undefined);

async function readLine(had: Line | null, full: boolean): Promise<Partial<Line>> {
  const person = await session();
  if (!person || person.pending) return { ...EMPTY, person };
  const staff = isStaff(person);
  const [kids, pickups, board, config, transfers, onWay, coming, vehicles, own, allNumbers] = await Promise.all([
    myPickupChildren(), carlineToday(), staff ? carlineBoard() : [], carlineConfig(), quiet(pickupTransfers()), quiet(carlineOnWayMine()),
    staff ? quiet(carlineComing()) : [], full ? quiet(myVehicles()) : undefined, full ? quiet(myChildren()) : undefined,
    full ? pickupNumbers() : undefined,
  ]);
  // A transfer accepted for today brings a child into the car line: their pickup number comes with them.
  const numbers = allNumbers ?? (kids.some((k) => !(k.id in (had?.numbers ?? {}))) ? await pickupNumbers() : undefined);
  return {
    person, kids, pickups, board, config, transfers, onWay, coming, vehicles, numbers,
    parentOf: own && !isFamily(person) && own.length > 0,
  };
}

export default function CarLine() {
  const line = useFreshLine(EMPTY, readLine);
  const { refresh, changed } = line;
  const { person, kids, vehicles, pickups, board, numbers, config, transfers, onWay, coming, parentOf } = line.data ?? EMPTY;
  const [view, setView] = useState<'staff' | 'parent' | null>(null);
  const staffView = useStaffView(person);

  // The line opens and closes by the clock, with nothing to announce it: look again just after (not every phone at once).
  useEffect(() => {
    const ms = config && untilLineChanges(config);
    if (!ms) return;
    const t = setTimeout(refresh, ms + Math.random() * 5000);
    return () => clearTimeout(t);
  }, [config, refresh]);

  const reload = useCallback(() => { changed(); }, [changed]);
  /** A pickup was just confirmed or undone. */
  const settle = useCallback((p: Pickup) => {
    changed((d) => ({ ...d, board: settled(d.board, p, `${d.person?.firstName ?? ''} ${d.person?.lastName ?? ''}`.trim()),
      pickups: d.pickups.map((x) => (x.id === p.id ? p : x)) }));
  }, [changed]);
  const takeOnWay = useCallback((list: OnTheWay[] | null) => { changed(list ? (d) => ({ ...d, onWay: list }) : undefined); }, [changed]);

  const header = <Stack.Screen options={{
    title: 'Car Line',
    // Car line leads who are staff get the settings in the staff version; leads who are parents always do.
    headerRight: config?.canEdit && (staffView || !isStaff(person)) ? () => (
      <ManageButton app="Car Line" items={[{ icon: 'options-outline', label: 'Car line settings', href: '/carline-settings' }]} />
    ) : undefined,
  }} />;
  const box = (body: React.ReactNode) => <View style={[s.screen, s.pad]}>{header}{body}</View>;

  if (!live) return box(<Card><H>Car line needs the school server</H><P muted>This build is running on demo data without {SCHOOL.connectName}.</P></Card>);
  if (!line.data && line.failed) return box(<Card><H>Couldn't load the car line</H><P muted>{errorText(line.error)}</P><Button label="Try again" onPress={refresh} /></Card>);
  if (!line.data) return <>{header}<Loading /></>;
  if (!person) return box(
    <Card>
      <H>Sign in to use the car line</H>
      <P muted>Parents announce here when they arrive for pickup, and staff see who's waiting.</P>
      <Button label="Sign in" onPress={() => router.navigate('/connect')} />
    </Card>,
  );
  if (person.pending) return box(<Card><H>Waiting for approval</H><P muted>The car line opens once the school office approves your account.</P></Card>);

  const staff = isStaff(person);
  const parent = kids.length > 0;
  const shown = view ?? (staffView ? 'staff' : 'parent');
  if (!staff && !parent && person.schoolRole === 'student') return box(
    <Card><H>For parents and staff</H><P muted>Parents announce pickup here, and school staff see the car line.</P></Card>,
  );
  const hours = config?.line.state;
  const stale = staleNote(line);

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      {header}
      {config && (
        <View style={[s.row, { gap: 8 }]}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: hours === 'open' ? '#15803D' : hours === 'early' ? '#B45309' : C.muted }} />
          <Text style={{ color: C.ink, fontWeight: '600' }}>
            {hours === 'open' ? (config.line.openedNow ? 'Open now (opened by staff)' : 'Open now')
              : hours === 'early' ? `Opens at ${hoursLabel(config.start, config.end).split('–')[0]}` : 'Closed'}
            <Text style={{ color: C.muted, fontWeight: '400' }}>  ·  School days {hoursLabel(config.start, config.end)}</Text>
          </Text>
        </View>
      )}
      {stale && (
        <View accessibilityRole="alert" style={[s.row, { gap: 10, alignItems: 'flex-start', padding: 12, borderRadius: 14, borderWidth: 1.5, borderColor: '#B45309', backgroundColor: '#FFF7ED' }]}>
          <Ionicons name="cloud-offline" size={22} color="#B45309" />
          <Text style={{ flex: 1, color: C.ink, fontWeight: '600' }}>{stale}</Text>
        </View>
      )}
      <TransferAsks asks={transfers.asked} onChange={reload} />
      {staffView && parent && (
        <View style={[s.row, { alignSelf: 'center' }]}>
          {(['staff', 'parent'] as const).map((v) => (
            <Text accessibilityRole="button" accessibilityState={{ selected: shown === v }} key={v} onPress={() => setView(v)}
              style={{ paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, overflow: 'hidden', borderWidth: 1, borderColor: C.outline,
                backgroundColor: shown === v ? C.primary : '#fff', color: shown === v ? '#fff' : C.ink, fontWeight: '600' }}>
              {v === 'staff' ? 'Car line' : 'My children'}
            </Text>
          ))}
        </View>
      )}
      {shown === 'staff' && staffView
        ? <DutyView board={board} coming={coming} fresh={freshness(line)} inside={staff} onSaved={settle} onFailed={reload} />
        // Someone with no children of their own who was asked to pick up only needs the ask.
        : (parent || !transfers.asked.length) && (
          <ParentView kids={kids} family={isFamily(person)} vehicles={vehicles} numbers={numbers} config={config} onChange={reload}
            transfers={transfers.children} canTransfer={parentOf} onWay={onWay} onOnWay={takeOnWay}
            pickups={pickups.filter((p) => kids.some((k) => k.id === p.studentId))} />)}
    </ScrollView>
  );
}
