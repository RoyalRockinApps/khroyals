/**
 * Apps: the school's tools as large tiles, opened from the shield button in the middle of
 * the tab bar. Teachers, staff and admins get a Standard / Staff switch at the top (everyone else a thin gold bar): Staff
 * shows the staff versions (marked in gold), Standard the apps as parents see them. Parents
 * (and staff with children here, on Standard) get their Folder on top, closed until tapped
 * (src/schoolForms/MainFolder.tsx), and students a read-only one; the Folder tile is the senders' side, in Staff view. Staff with admin powers get the
 * Admin portal on the Staff view as a card the Folder's size (src/admin/AdminButton.tsx). The app tour (src/tour/) points at
 * the switch, the Folder, the Admin portal and each tile, so this page tells it which tiles this person sees.
 */
import { useCallback, useEffect, useState, type ComponentProps } from 'react';
import { Image, Pressable, ScrollView, Text, View, type ImageSourcePropType, useWindowDimensions } from 'react-native';
import { router, useFocusEffect, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  isFamily, isSchoolStaff, isSubstitute, live, me, myAccess, myChildren, onAuthChange, onPeopleChange, session, type Person,
} from '../../src/api/connect';
import { TILES } from '@school/tiles';
import { AdminButton } from '../../src/admin/AdminButton';
import { alertKind } from '../../src/alerts/kinds';
import { useAlerts } from '../../src/alerts/liveAlerts';
import { activeAlerts, asOf } from '../../src/alerts/watch';
import { mayHave } from '../../src/comms/mfa';
import { PAGES } from '../../src/handbook/handbook';
import { inStudentOrder, visibleTiles, type TileRules } from '../../src/appTiles';
import { GOLD, NAVY } from '../../src/sports/ui';
import { SCHOOL } from '../../src/school';
import { MainFolder } from '../../src/schoolForms/MainFolder';
import { EDGE_WIDTH } from '../../src/ScreenEdge';
import { homeSaver, useHomeSnapshot, type HomeSnapshot } from '../../src/homeSnapshot';
import { useStaffViewSetting } from '../../src/staffView';
import { setTourPage, useTourScroller } from '../../src/tour/tour';
import { TourSpot } from '../../src/tour/TourSpot';
import { C, HEADING_GROWS, s, useContentWidth } from '../../src/ui';

/**
 * A tile shows the school's artwork for it (schools/<id>/tiles.ts) or else an Ionicons glyph;
 * who sees it is in src/appTiles.ts.
 */
type App = { label: string; color: string; href: Href; icon: ComponentProps<typeof Ionicons>['name']; image?: ImageSourcePropType } & TileRules;

const ALL_APPS: App[] = [
  // Parents see these three across, in rows: Student, Car Line, Activities · Photos, Lunch Visits, Volunteer ·
  // Marketplace, News, Ask the School · Calendar, Handbook, Feedback. Staff-only and students' tiles sit beside them.
  { label: 'Sub Days', icon: 'briefcase', color: SCHOOL.theme.dark, href: '/sub', subOnly: true, sub: true },
  { label: 'Alerts', icon: 'warning', color: '#B42318', href: '/alerts', staffOnly: true },
  // Push and bell notifications and splash pages, for people who send the school's notifications.
  { label: 'Announcements', image: TILES.announcements, icon: 'megaphone', color: SCHOOL.theme.dark, href: '/announcements', announce: true },
  { label: 'Student', image: TILES.student, icon: 'school', color: SCHOOL.theme.dark, href: '/student', family: false, inStaffView: false, withChildren: true },
  { label: 'Car Line', image: TILES.carline, icon: 'car', color: SCHOOL.theme.dark, href: '/carline', staffVersion: true, student: false },
  // Teachers' classes: roll, assignments, messages from students, subs and check-out lists.
  { label: 'Classes', image: TILES.classes, icon: 'easel', color: SCHOOL.theme.dark, href: '/attendance', staffOnly: true },
  { label: 'Activities', image: TILES.activities, icon: 'basketball', color: SCHOOL.theme.dark, href: '/activities' },
  { label: 'Photos', image: TILES.photos, icon: 'images', color: SCHOOL.theme.dark, href: '/photos' },
  { label: 'Lunch Visits', image: TILES.lunch, icon: 'restaurant', color: SCHOOL.theme.dark, href: '/lunch', student: false },
  { label: 'Volunteer', image: TILES.volunteer, icon: 'hand-left', color: SCHOOL.theme.dark, href: '/volunteer', student: false, inStaffView: false },
  { label: 'Marketplace', image: TILES.market, icon: 'pricetags', color: SCHOOL.theme.dark, href: '/market', family: false, student: false, inStaffView: false },
  { label: 'News', image: TILES.news, icon: 'newspaper', color: SCHOOL.theme.dark, href: '/news', sub: true, inStaffView: false },
  { label: 'Ask the School', image: TILES.questions, icon: 'help-circle', color: SCHOOL.theme.dark, href: '/questions', family: false, student: false, staffVersion: true },
  // In staff view it opens on My calendar (School / Mine at the top).
  { label: 'Calendar', image: TILES.calendar, icon: 'calendar', color: SCHOOL.theme.dark, href: '/calendar', sub: true, staffVersion: true },
  // Parents' Folder is on top of the page; the tile is the senders' side (forms, bulletins and notes).
  { label: 'Folder', image: TILES.folder, icon: 'folder-open', color: SCHOOL.theme.dark, href: '/forms', staffOnly: true },
  { label: 'Handbook', image: TILES.handbook, icon: 'book', color: SCHOOL.theme.dark, href: '/handbook', sub: true, inStaffView: false },
  { label: 'Feedback', image: TILES.feedback, icon: 'chatbubble-ellipses', color: SCHOOL.theme.dark, href: '/feedback', sub: true },
  { label: 'Ask the Teacher', image: TILES.teachers, icon: 'chatbubbles', color: SCHOOL.theme.dark, href: '/teachers?show=children', family: false, studentApp: true, parents: true },
  { label: 'Assignments', image: TILES.assignments, icon: 'checkbox', color: SCHOOL.theme.dark, href: '/assignments', family: false, studentApp: true },
  // Students' own notes and flash cards (private to them).
  { label: 'Study', image: TILES.study, icon: 'library', color: SCHOOL.theme.dark, href: '/study', family: false, studentApp: true },
  { label: 'College & Career', image: TILES.college, icon: 'school', color: SCHOOL.theme.dark, href: '/college', family: false, studentApp: true, minGrade: 9 },
  { label: 'Tell Someone', image: TILES.safety, icon: 'heart-circle', color: SCHOOL.theme.dark, href: '/safety', family: false, studentApp: true },
];
/** The Handbook only for a school whose handbook is in the app. */
const APPS = ALL_APPS.filter((a) => a.href !== '/handbook' || PAGES.length > 0);

/**
 * The signed-in person (which apps they see depends on their role). Coming back to the page picks up a changed profile
 * but never forgets who's signed in while it's loading; signing out reaches it through onAuthChange.
 */
function usePerson(snap: HomeSnapshot | null) {
  const [person, setPerson] = useState<Person | null>(() => me());
  // Until the profile is in, the one this phone saw last for this account.
  useEffect(() => { if (snap?.person) setPerson((was) => was ?? snap.person!); }, [snap]);
  useEffect(() => {
    const check = () => { const save = homeSaver(); session().then((p) => { setPerson(p); if (p) save({ person: p }); }).catch(() => {}); };
    check();
    // A fresh profile read in the background (role or grade changed) redraws the page.
    const offPeople = onPeopleChange(() => { const p = me(); if (p) setPerson(p); });
    const offAuth = onAuthChange(check);
    return () => { offPeople(); offAuth(); };
  }, []);
  useFocusEffect(useCallback(() => { setPerson((was) => me() ?? was); }, []));
  return person;
}

/**
 * Staff with admin powers (a tier or single permissions) get the Admin portal's card in staff view, and those who send
 * the school's notifications the Announcements tile.
 */
function useHasAdmin(staff: boolean, snap: HomeSnapshot | null) {
  const [powers, setPowers] = useState({ admin: false, announce: false });
  const [known, setKnown] = useState(false);   // the live answer is in
  // The last answer this phone saw, until the live one comes in.
  useEffect(() => { if (snap && !known) setPowers({ admin: !!snap.admin, announce: !!snap.announce }); }, [snap, known]);
  useEffect(() => {
    if (!staff) { setPowers({ admin: false, announce: false }); return; }
    if (!live) { setPowers({ admin: true, announce: true }); return; }  // demo builds show them (nothing is really sent)
    const save = homeSaver();
    myAccess().then((a) => {
      const next = { admin: !!a && (!!a.tier || a.granted.length > 0), announce: mayHave(a, 'push.send') };
      setKnown(true); setPowers(next); save(next);
    }).catch(() => { /* keep what's shown (no connection) */ });
  }, [staff]);
  return powers;
}

/** Whether this person is a parent here: a parent account, or staff with children (asked until there's an answer). */
function useIsParent(person: Person | null, staff: boolean, snap: HomeSnapshot | null) {
  const [kids, setKids] = useState(false);
  const [known, setKnown] = useState(false);
  useEffect(() => { if (snap && !known) setKids(!!snap.kids); }, [snap, known]);
  useEffect(() => { if (!staff || !live) { setKids(false); setKnown(false); } }, [staff]);
  useFocusEffect(useCallback(() => {
    if (!staff || !live || known) return;
    const save = homeSaver();
    myChildren().then((c) => { setKnown(true); setKids(c.length > 0); save({ kids: c.length > 0 }); })
      .catch(() => { /* keep what's shown (no connection); asked again when the page comes back */ });
  }, [staff, known]));
  return !!person && !person.pending && (person.schoolRole === 'parent' || kids);
}

export default function Apps() {
  // What this phone saw last for this account, so the page draws complete at once and the network only confirms it.
  const snap = useHomeSnapshot();
  const person = usePerson(snap);
  const staff = isSchoolStaff(person);
  // Active alerts show in both views: staff on Standard still need to see them.
  const alerts = useAlerts();
  const active = activeAlerts(alerts);  // empty for anyone who doesn't get alerts; substitutes on duty do
  const { admin, announce } = useHasAdmin(staff, snap);
  const [staffSetting, setStaffSetting] = useStaffViewSetting();
  const staffView = staff && staffSetting;
  const student = !!person && !person.pending && person.schoolRole === 'student';
  const parent = useIsParent(person, staff, snap);
  // Until we know who's signed in (the app is still loading their profile), no tiles: never someone else's set.
  const tiles = live && !person ? [] : visibleTiles(APPS, { staffView, family: isFamily(person), admin, announce, student, substitute: isSubstitute(person),
    grade: person?.grade, parent });
  const apps = student ? inStudentOrder(tiles) : tiles;
  // Three tiles across on phones, up to five on iPads and tablets; students' always three.
  const width = useContentWidth(), { fontScale } = useWindowDimensions();
  // Two across once the phone's text size is large, so the names fit under their pictures.
  const columns = fontScale > 1.5 && width < 600 ? 2 : student ? 3 : Math.max(3, Math.min(5, Math.floor(width / 140)));
  // The app tour: who's looking and which tiles they see, and this page's scroll view to bring a tile into view.
  const tour = useTourScroller();
  useEffect(() => {
    setTourPage({
      viewer: { staff, staffView, student, family: isFamily(person), substitute: isSubstitute(person), parent },
      tiles: apps.map((a) => ({ label: a.label, elevated: a.elevated })),
    });
  });
  useEffect(() => () => setTourPage(null), []);
  return (
    // Android fades every picture in again (300 ms) whenever the tab comes back into view, so the tiles turn that off
    // (fadeDuration={0}); without it the whole page flashes as if it were loading each time Home is tapped.
    <View ref={tour.box} collapsable={false} style={s.screen}>
      <ScrollView ref={tour.ref} onScroll={tour.onScroll} scrollEventThrottle={32} style={{ flex: 1 }}>
      {!staff && <GoldBar />}
      <View style={[s.pad, { paddingTop: staff ? 16 : 12 }]}>
      {staff && <TourSpot id="switch"><ViewSwitch staffView={staffSetting} onChange={setStaffSetting} /></TourSpot>}
      {active.map((a) => (
        <Pressable key={a.id} onPress={() => router.push('/alerts')} accessibilityRole="button" accessibilityLabel={`Critical alert: ${a.title}. Open`}
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 14,
            backgroundColor: alertKind(a.kind).color }, pressed && { opacity: 0.85 }]}>
          <Ionicons name="warning" size={26} color="#fff" />
          <View style={{ flex: 1 }}>
            <Text style={{ color: '#fff', fontWeight: '900', fontSize: 12, letterSpacing: 1 }}>CRITICAL ALERT · ACTIVE</Text>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{a.title}</Text>
          </View>
          <Ionicons name="chevron-forward" size={22} color="#fff" />
        </Pressable>
      ))}
      {alerts.failed && (
        <Pressable onPress={() => router.push('/alerts')} accessibilityRole="button" accessibilityLabel="Unable to verify critical alerts. Open"
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 14,
            backgroundColor: '#fff', borderWidth: 1, borderColor: C.danger }, pressed && { opacity: 0.85 }]}>
          <Ionicons name="cloud-offline" size={22} color={C.danger} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.danger, fontWeight: '800' }}>Unable to verify critical alerts</Text>
            <Text style={{ color: C.muted, fontSize: 13 }}>{alerts.checkedAt ? `Last checked ${asOf(alerts.checkedAt)}.` : "The app can't check with the school."}</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={C.muted} />
        </Pressable>
      )}
      {staffView && admin && <TourSpot id="admin"><AdminButton /></TourSpot>}
      {!isSubstitute(person) && <MainFolder person={person} staffView={staffView} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {apps.map((a) => (
          <Pressable key={a.label} onPress={() => router.push(a.href)} accessibilityRole="button"
            accessibilityLabel={a.elevated ? `${a.label}, staff version` : a.label}
            style={({ pressed }) => [{ width: `${100 / columns}%`, alignItems: 'center', paddingVertical: 14 }, pressed && { opacity: 0.6 }]}>
            <TourSpot id={`tile:${a.label}`} style={{ alignItems: 'center', gap: 8 }}>
            <View>
              <View style={{ width: 84, height: 84, borderRadius: 24, overflow: 'hidden', backgroundColor: a.color, alignItems: 'center', justifyContent: 'center',
                borderWidth: a.elevated ? 3 : 0, borderColor: GOLD }}>
                {a.image ? <Image source={a.image} fadeDuration={0} style={{ width: a.elevated ? 78 : 84, height: a.elevated ? 78 : 84 }} accessible={false} />
                  : <Ionicons name={a.icon} size={42} color="#fff" />}
              </View>
              {a.elevated && (
                <View style={{ position: 'absolute', bottom: -8, alignSelf: 'center', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999,
                  backgroundColor: GOLD, borderWidth: 2, borderColor: C.bg }}>
                  <Text allowFontScaling={false} style={{ fontSize: 10, fontWeight: '900', letterSpacing: 1, color: '#0B1220' }}>STAFF</Text>
                </View>
              )}
            </View>
            <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ fontSize: 15, fontWeight: '700', color: C.ink, textAlign: 'center' }}>{a.label}</Text>
            </TourSpot>
          </Pressable>
        ))}
      </View>
      </View>
      </ScrollView>
    </View>
  );
}

/**
 * Where staff have the Standard / Staff switch, everyone else gets a thin gold bar in the school's style, across the
 * whole width of the screen up to the red edge lines (src/ScreenEdge.tsx) on either side.
 */
function GoldBar() {
  return <View accessible={false} style={{ height: 6, marginTop: 16, marginHorizontal: EDGE_WIDTH, backgroundColor: GOLD }} />;
}

/** Standard / Staff: which versions of the apps a teacher, staff member or admin sees. */
function ViewSwitch({ staffView, onChange }: { staffView: boolean; onChange: (staffView: boolean) => void }) {
  const option = (value: boolean, icon: ComponentProps<typeof Ionicons>['name'], label: string) => {
    const on = staffView === value;
    return (
      <Pressable onPress={() => onChange(value)} accessibilityRole="button" accessibilityState={{ selected: on }}
        accessibilityLabel={value ? 'Staff versions of the apps' : 'Standard apps, as parents see them'}
        style={{ flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 9, borderRadius: 999,
          backgroundColor: on ? (value ? NAVY : C.primary) : 'transparent' }}>
        <Ionicons name={icon} size={16} color={on ? (value ? GOLD : '#fff') : C.muted} />
        <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ fontWeight: '800', color: on ? '#fff' : C.muted, lineHeight: 18, flexShrink: 1 }}>{label}</Text>
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: 'row', padding: 4, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: C.outline }}>
      {option(false, 'person-outline', 'Standard')}
      {option(true, 'shield-checkmark', 'Staff')}
    </View>
  );
}
