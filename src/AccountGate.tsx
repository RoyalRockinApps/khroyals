/**
 * Only approved accounts use the app. Until someone is signed in with one, this covers every screen:
 * the Kingdom Heights shield, large in the middle, with Log in / Create account below it, or, once
 * they've asked for an account, Waiting for approval. Everything underneath stays mounted, so sign-in
 * links (email, Google on the web) and notification taps still finish there. Demo builds without the
 * school server stay open. Without a connection, an approved account opens with what its phone keeps
 * (src/api/offline.ts); anyone the phone can't vouch for sees "Can't check your account" until the
 * server answers. Mounted last in app/_layout.tsx, over the whole app. The shield fades in
 * first, then everything below it (straight away for people who turn on Reduce Motion). Once someone
 * signs in (or is approved), the page fades away while the shield shrinks into the Home button in the
 * middle of the tab bar, as if it turns into the button (a plain fade with Reduce Motion, or when the
 * button isn't on screen).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, AppState, Easing, Keyboard, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ASKABLE_LABELS, ASKABLE_ROLES, askForRole, deviceChoice, endSupportMode, errorText, live, me, myRoleRequest, offlineAccount, onAuthChange, onPeopleChange,
  onSignedOutNotice, session, signOut, updateMyName, type AskableRole, type MyRoleRequest,
} from './api/connect';
import { DeviceChoice } from './comms/DeviceChoice';
import { disableAutoCheckIn } from './carline/autoCheckIn';
import { forgetCarPass } from './carline/carPass';
import { DeleteAccount } from './comms/DeleteAccount';
import { SignIn } from './comms/SignIn';
import { disablePush } from './comms/push';
import { BROWSE_WHILE_WAITING, gateFor, gateOffline, type Gate } from './gate';
import { flightPath, frameOf, hideHomeButton, homeButtonFrame } from './homeShield';
import { Shield } from './Shield';
import { Button, C, Card, Field, H, P, s } from './ui';
import { SCHOOL } from './school';

/** Where the signed-in person stands; checks again on sign-in and out, when the app comes back to the front, every minute while waiting, and every 15 seconds while the server can't say. */
export function useAccountGate(): { gate: Gate; recheck: (refresh?: boolean) => void } {
  const [gate, setGate] = useState<Gate>(live ? 'checking' : 'in');
  const recheck = useCallback((refresh = false) => {
    if (!live) return;
    session({ refresh })
      // Nobody, for a question about an account that has left since: whoever is here now counts.
      .then((p) => setGate(gateFor(p ?? me(), !!deviceChoice())))
      // The server didn't answer: only what this phone knows about this account, never a guess that lets someone in.
      .catch(() => offlineAccount().then((known) => setGate(gateOffline(known, !!deviceChoice())), () => setGate('unknown')));
  }, []);
  useEffect(() => {
    recheck();
    const off = onAuthChange(() => recheck());
    const offDevice = onSignedOutNotice(() => recheck());
    // A profile read again in the background (approved meanwhile, say) updates the gate without waiting.
    const offPeople = onPeopleChange(() => { const p = me(); if (p) setGate(gateFor(p, !!deviceChoice())); });
    const front = AppState.addEventListener('change', (state) => { if (state === 'active') recheck(true); });
    return () => { off(); offDevice(); offPeople(); front.remove(); };
  }, [recheck]);
  // Waiting for approval: notice the office's yes without a restart. Couldn't check: open as soon as the server answers.
  useEffect(() => {
    if (gate !== 'waiting' && gate !== 'unknown') return;
    const t = setInterval(() => recheck(gate === 'waiting'), gate === 'waiting' ? 60_000 : 15_000);
    return () => clearInterval(t);
  }, [gate, recheck]);
  return { gate, recheck };
}

const native = Platform.OS !== 'web';

/** The shield fades in, then the rest; both show at once with Reduce Motion on. */
function useWelcomeFade() {
  const [shield] = useState(() => new Animated.Value(0));
  const [rest] = useState(() => new Animated.Value(0));
  useEffect(() => {
    let fade: Animated.CompositeAnimation | null = null;
    AccessibilityInfo.isReduceMotionEnabled().catch(() => false).then((still) => {
      if (still) { shield.setValue(1); rest.setValue(1); return; }
      fade = Animated.sequence([
        Animated.timing(shield, { toValue: 1, duration: 700, useNativeDriver: native }),
        Animated.timing(rest, { toValue: 1, duration: 500, useNativeDriver: native }),
      ]);
      fade.start();
    });
    return () => fade?.stop();
  }, [shield, rest]);
  return { shield, rest };
}

type Plan = { dx: number; dy: number; scale: number } | 'fade';

/**
 * Leaving: the page and the form fade out while the shield flies into the Home button (`shield` is the
 * shield's own box, measured on screen); `onGone` when it's there.
 */
function useFlight(leaving: boolean, onGone?: () => void) {
  const shield = useRef<View>(null);
  const gone = useRef(onGone);
  gone.current = onGone;
  const [flight] = useState(() => new Animated.Value(0));   // 0 → 1 on the way to the Home button
  const [page] = useState(() => new Animated.Value(1));     // the page behind the shield, and the form
  const [plan, setPlan] = useState<Plan | null>(null);

  // Where to: put the keyboard away first so the page stops moving, then measure both ends.
  useEffect(() => {
    if (!leaving) return;
    let stop = false;
    const settle = native && Keyboard.isVisible() ? new Promise((r) => { Keyboard.dismiss(); setTimeout(r, 300); }) : Promise.resolve();
    settle.then(() => Promise.all([frameOf(shield.current), homeButtonFrame(), AccessibilityInfo.isReduceMotionEnabled().catch(() => false)]))
      .then(([from, to, still]) => { if (!stop) setPlan(from && to && !still ? flightPath(from, to) : 'fade'); });
    return () => { stop = true; };
  }, [leaving]);

  useEffect(() => {
    if (!plan) return;
    const fly = plan !== 'fade';
    if (fly) hideHomeButton(true);   // only one shield: the button shows again as this one lands on it
    const run = Animated.parallel([
      Animated.timing(page, { toValue: 0, duration: fly ? 420 : 250, easing: Easing.out(Easing.quad), useNativeDriver: native }),
      ...(fly ? [Animated.timing(flight, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.cubic), useNativeDriver: native })] : []),
    ]);
    run.start(({ finished }) => { if (finished) { hideHomeButton(false); gone.current?.(); } });
    return () => { run.stop(); hideHomeButton(false); };
  }, [plan, page, flight]);

  // A little lift first, then down into the button, shrinking to its size.
  const style = plan && plan !== 'fade' ? { transform: [
    { translateX: flight.interpolate({ inputRange: [0, 1], outputRange: [0, plan.dx] }) },
    { translateY: flight.interpolate({ inputRange: [0, 0.18, 1], outputRange: [0, -14, plan.dy] }) },
    { scale: flight.interpolate({ inputRange: [0, 0.18, 1], outputRange: [1, 1.06, plan.scale] }) },
  ] } : plan === 'fade' ? { opacity: page } : null;
  return { shield, page, style };
}

/**
 * `linking`: the app opened on a sign-in link (/auth), which finishes underneath. `leaving`: they're in;
 * the shield flies into the Home button and `onGone` takes the welcome screen away.
 */
export function AccountGate({ gate, recheck, linking, leaving = false, onGone, onBrowse }: {
  gate: Gate; recheck: (refresh?: boolean) => void; linking: boolean; leaving?: boolean; onGone?: () => void;
  /** Waiting for approval: open one of the school's public screens (BROWSE_WHILE_WAITING) over the welcome screen. */
  onBrowse?: (path: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const fade = useWelcomeFade();
  const flight = useFlight(leaving, onGone);
  const checking = gate === 'checking' || (gate === 'out' && linking);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={leaving ? 'none' : 'auto'} accessibilityViewIsModal={!leaving}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: C.bg, opacity: flight.page }]} />
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', gap: 24, padding: 16, paddingTop: insets.top + 32, paddingBottom: insets.bottom + 32,
          width: '100%', maxWidth: 480, alignSelf: 'center' }}>
        <Animated.View style={{ alignItems: 'center', opacity: fade.shield }}>
          <Animated.View ref={flight.shield} collapsable={false} style={flight.style}><Shield size={160} /></Animated.View>
        </Animated.View>
        <Animated.View style={{ opacity: Animated.multiply(fade.rest, flight.page) }}>
          {checking ? <ActivityIndicator color={C.primary} />
            : gate === 'waiting' ? <Waiting recheck={recheck} onBrowse={onBrowse} />
            : gate === 'device' ? <DeviceChoice onDone={() => recheck()} />
            : gate === 'unknown' ? <CantCheck recheck={recheck} />
            : <SignIn embedded onDone={() => recheck()} />}
        </Animated.View>
      </ScrollView>
    </View>
  );
}

const leaveHere = () => disablePush().then(disableAutoCheckIn).then(forgetCarPass).then(endSupportMode).then(signOut);

/** Signed in, but the server can't be reached to say they're approved, and this phone can't vouch for them. */
function CantCheck({ recheck }: { recheck: (refresh?: boolean) => void }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <Card>
      <H>Can’t check your account</H>
      <P>The {SCHOOL.appName} app opens once the school’s server confirms your account, and it isn’t answering right now. Check your
        connection. This page keeps trying by itself.</P>
      {!!error && <Text style={{ color: C.danger }}>{error}</Text>}
      <Button label="Try again" onPress={() => recheck()} />
      <Button kind="ghost" label="Sign out" onPress={() => leaveHere().then(() => recheck()).catch((e) => setError(errorText(e)))} />
    </Card>
  );
}

/** "Dec 17" from an ISO time, in the school's time zone. */
const shortDay = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' }).format(new Date(iso));
const roleWord = (r: string | null | undefined) => (r && r in ASKABLE_LABELS ? ASKABLE_LABELS[r as AskableRole].label : r ?? '');

/**
 * Signed in, but without an approved role yet (ROADMAP → Clean start, 4b). They pick what they are (Parent, Teacher,
 * Staff, Family, Substitute) and the office approves it, approves another, or declines with a reason, which shows here.
 * A name is asked for first if the sign-in didn't bring one.
 */
function Waiting({ recheck, onBrowse }: { recheck: (refresh?: boolean) => void; onBrowse?: (path: string) => void }) {
  const person = me();
  const [first, setFirst] = useState(person?.firstName ?? '');
  const [last, setLast] = useState(person?.lastName ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<MyRoleRequest | null | undefined>(undefined);
  const [picking, setPicking] = useState(false);
  const [role, setRole] = useState<AskableRole | null>(null);
  const [note, setNote] = useState('');
  const load = useCallback(() => { myRoleRequest().then(setRequest, () => setRequest(null)); }, []);
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);
  const needsName = !person?.firstName || !person?.lastName;
  const saveName = async () => {
    setBusy(true); setError(null);
    try { await updateMyName(first.trim(), last.trim()); recheck(true); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const ask = async () => {
    if (!role) return;
    setBusy(true); setError(null);
    try { await askForRole(role, note); setPicking(false); setRole(null); setNote(''); load(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const waiting = request?.status === 'waiting';
  const showPicker = !needsName && request !== undefined && (picking || !request || request.status === 'declined');
  return (
    <Card>
      <H>{waiting ? 'Waiting for approval' : `Welcome${person?.firstName ? `, ${person.firstName}` : ''}!`}</H>
      {needsName ? (
        <>
          <P muted>First, your name, so the office knows who you are.</P>
          <View style={s.row}>
            <Field label="First name" autoComplete="given-name" textContentType="givenName" value={first} onChangeText={setFirst} style={{ flex: 1, minWidth: 0 }} />
            <Field label="Last name" autoComplete="family-name" textContentType="familyName" value={last} onChangeText={setLast} style={{ flex: 1, minWidth: 0 }} error={error} />
          </View>
          <Button label={busy ? 'Saving…' : 'Save my name'} disabled={busy || !first.trim() || !last.trim()} onPress={saveName} />
        </>
      ) : request === undefined ? <ActivityIndicator color={C.primary} /> : (
        <>
          {waiting && (
            <P>You asked to join as <Text style={{ fontWeight: '800' }}>{roleWord(request.role)}</Text> on {shortDay(request.askedAt)}. The {SCHOOL.name} office
              will confirm it, and then the app opens for you.</P>
          )}
          {request?.status === 'declined' && (
            <View style={{ gap: 4, padding: 12, borderRadius: 10, backgroundColor: '#FEF2F2' }}>
              <Text style={{ fontWeight: '800', color: C.danger }}>Not approved as {roleWord(request.role)}</Text>
              {!!request.reason && <Text style={{ color: C.ink }}>{request.reason}</Text>}
              <P muted>Ask again, or pick a different role.</P>
            </View>
          )}
          {waiting && !picking && <Button kind="ghost" label="Ask for a different role" onPress={() => setPicking(true)} />}
          {showPicker && (
            <View style={{ gap: 8 }}>
              <P>{request ? 'Select an account type.' : 'Select an account type. The office confirms it before the app opens.'}</P>
              {ASKABLE_ROLES.map((r) => (
                <Text key={r} onPress={() => setRole(r)} accessibilityRole="radio" accessibilityState={{ selected: role === r }}
                  style={{ padding: 12, borderRadius: 10, borderWidth: 2, borderColor: role === r ? C.primary : C.outline, backgroundColor: role === r ? '#EEF2FF' : '#fff' }}>
                  <Text style={{ fontWeight: '800', color: C.ink }}>{ASKABLE_LABELS[r].label}</Text>
                  <Text style={{ color: C.muted }}>{'\n'}{ASKABLE_LABELS[r].sub}</Text>
                </Text>
              ))}
              <Field label="Anything the office should know (optional)" placeholder={role === 'parent' ? 'Your children\'s names and grades' : 'Your class or job'}
                value={note} onChangeText={setNote} maxLength={500} error={error} />
              <Button label={busy ? 'Sending…' : 'Send to the office'} disabled={busy || !role} onPress={ask} />
              {picking && <Button kind="ghost" label="Cancel" onPress={() => { setPicking(false); setRole(null); }} />}
            </View>
          )}
        </>
      )}
      {!needsName && !!onBrowse && (
        <View style={{ gap: 8 }}>
          <P muted>While you wait, look around:</P>
          <View style={[s.row, { flexWrap: 'wrap' }]}>
            {BROWSE_WHILE_WAITING.map((b) => (
              <Text key={b.path} onPress={() => onBrowse(b.path)} accessibilityRole="button"
                style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: C.outline, backgroundColor: '#fff', color: C.primary, fontWeight: '700' }}>
                {b.path === '/royal-news' ? SCHOOL.newsName : b.label}
              </Text>
            ))}
          </View>
        </View>
      )}
      <Button kind="ghost" label="Check again" onPress={() => { load(); recheck(true); }} />
      <Button kind="ghost" label="Sign out" onPress={() => leaveHere().then(() => recheck())} />
      <DeleteAccount person={person} onDone={() => recheck()} />
    </Card>
  );
}

/** Looking around while waiting for approval: a bar along the bottom back to the waiting screen. */
export function WaitingBar({ onBack }: { onBack: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: insets.bottom + 8, paddingTop: 8, paddingHorizontal: 16,
      backgroundColor: C.primary, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={{ flex: 1, color: '#fff' }}>Waiting for the office to approve your account.</Text>
      <Text onPress={onBack} accessibilityRole="button" style={{ color: '#fff', fontWeight: '800', padding: 8 }}>Back</Text>
    </View>
  );
}
