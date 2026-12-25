import { Fragment, useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { router, Stack, usePathname, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { isSchoolStaff, live, onAuthChange, session } from '../src/api/connect';
import { useAccountTurn, watchAccounts } from '../src/accountCleanup';
import { AccountGate, useAccountGate, WaitingBar } from '../src/AccountGate';
import { browsable, isTvPage, type Gate } from '../src/gate';
import { AlertTakeover } from '../src/alerts/AlertTakeover';
import { SplashGate } from '../src/announcements/SplashGate';
import { TourOverlay } from '../src/tour/TourOverlay';
import { WebMessages } from '../src/WebMessages';
import { SupportBanner } from '../src/support/SupportBanner';
import { useTourRunning } from '../src/tour/tour';
import { LocationConsent } from '../src/alerts/LocationConsent';
import { offerDndAccess } from '../src/alerts/loudness';
import { syncCarPass } from '../src/carline/carPass';
import { enablePush, handleNotificationTaps, keepPushCurrent } from '../src/comms/push';
import { edgeLayout } from '../src/ScreenEdge';
import { UsageTracker } from '../src/usage/UsageTracker';
import { useFonts } from 'expo-font';
import { FONT_FILES } from '@school/fonts';
import { C, FONT_STYLE } from '../src/ui';

// A screen opened straight from a link (khroyals://calendar, a web address, a notification
// that starts the app) gets the tabs underneath it, so it always has a back button.
export const unstable_settings = { initialRouteName: '(tabs)' };

/** Open whatever a tapped notification is about; register this device for push (and the car screen) whenever an approved person is signed in. */
function usePush() {
  useEffect(() => handleNotificationTaps(), []);
  useEffect(() => keepPushCurrent(), []);
  useEffect(() => {
    if (!live) return;
    const register = () => session().then(async (p) => {
      if (!p || p.pending) return;
      syncCarPass(p);
      const staff = isSchoolStaff(p);
      await enablePush({ critical: staff });
      if (staff) await offerDndAccess();  // so critical alerts ring through Do Not Disturb
    }).catch(() => {});
    register();
    return onAuthChange(register);
  }, []);
}

/**
 * A phone may be shared: when an account leaves it, nothing of theirs is kept (src/accountCleanup.ts) and the app starts
 * fresh, on its first page with nothing else open, so the next person never lands on a screen of the last one. Returns
 * the key for everything that shows or holds something of the signed-in person.
 */
function useFreshStart(): number {
  const turn = useAccountTurn();
  useEffect(() => watchAccounts(), []);
  useEffect(() => {
    if (turn) router.dismissTo('/');   // back to the tabs at the bottom, never a second copy of them on top
  }, [turn]);
  return turn;
}

export default function Root() {
  usePush();
  const turn = useFreshStart();
  // The school's typeface, if it has one; screens use the phone's font until it has loaded.
  useFonts(FONT_FILES);
  // Only approved accounts use the app: everyone else sees the welcome screen over it.
  const { gate, recheck } = useAccountGate();
  const open = gate === 'in';
  // Signing in (or being approved) on the welcome screen: it stays up a moment, as it was, while its
  // shield flies into the Home button. Opening the app already signed in just opens it.
  const [seen, setSeen] = useState(gate);
  const [leaving, setLeaving] = useState<Gate | null>(null);
  if (gate !== seen) {
    setSeen(gate);
    setLeaving(gate === 'in' && (seen === 'out' || seen === 'waiting' || seen === 'device' || seen === 'unknown') ? seen : null);
  }
  const path = usePathname();
  // Waiting for approval, they may open the school's public screens from the waiting screen (src/gate.ts); it comes
  // back on any other screen (the back button to the tabs, say).
  const [browsing, setBrowsing] = useState(false);
  const looking = gate === 'waiting' && !leaving && browsing && browsable(path);
  useEffect(() => { if (!browsable(path)) setBrowsing(false); }, [path]);
  const browse = (to: string) => { router.push(to as never); setBrowsing(true); };
  // A TV showing the car line has nobody signed in (src/gate.ts).
  const tv = isTvPage(path, Platform.OS === 'web');
  // The car line board and the display inside are for a big screen: dark and the full width of the monitor.
  const segment = useSegments()[0];
  const board = tv || segment === 'carline-board' || segment === 'carline-inside';
  // The app tour covers the app (screen readers read only the tour while it's up).
  const touring = useTourRunning();
  const reachable = (open || looking || tv) && !touring;
  const stack = (
    <Stack screenOptions={{
      headerStyle: { backgroundColor: C.primary }, headerTintColor: '#fff', headerTitleStyle: FONT_STYLE.title,
      // Back arrow only; otherwise iOS labels it with the tab group's route name, "(tabs)".
      headerBackButtonDisplayMode: 'minimal',
      // The page color around the centered content column on iPads and tablets.
      contentStyle: { backgroundColor: C.bg },
    }}
      // The red edge line under the header; the tabs draw their own, and the video player and the car line's big screens are dark.
      screenLayout={edgeLayout({ bottom: true, skip: ['(tabs)', 'video', 'carline-board', 'carline-inside', 'tv'] })}>
      {/* Its title is what a screen reader calls the back button on the screens above it. */}
      <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Back' }} />
    </Stack>
  );
  return (
    <View style={{ flex: 1 }}>
      <StatusBar style={open || looking ? 'light' : 'dark'} />
      <Fragment key={turn}>
      {/* Hidden from screen readers while the welcome screen or the app tour covers it. */}
      <View style={{ flex: 1 }} importantForAccessibility={reachable ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!reachable} aria-hidden={!reachable}>
        {Platform.OS === 'web'
          // On a computer the app (and admin portal) sits in a readable centered column; the car line board fills the screen.
          ? <View style={{ flex: 1, backgroundColor: '#E9EDF5' }}><View style={{ flex: 1, width: '100%', maxWidth: board ? undefined : 960, alignSelf: 'center' }}>{stack}</View></View>
          : stack}
      </View>
      {/* The app tour: by itself the first time, or from My profile. Under the Modals that follow, so a splash page or a
          critical alert always covers it. */}
      <TourOverlay canStart={open && !leaving && !board} path={path} />
      {/* Teachers and staff: asked once about sharing their location with alert answers, and an
          active critical alert covers the app until they answer it. */}
      <LocationConsent />
      {/* An announcement's splash page, once, when the app opens (under a critical alert, never over one). */}
      <SplashGate open={open && !leaving} skip={board} />
      <AlertTakeover />
      <WebMessages />
      {/* Support mode's minutes left, while it's on. */}
      <SupportBanner show={open && !leaving && !board} />
      {/* Which apps people open, for the Admin portal's App usage (counts only). */}
      <UsageTracker />
      </Fragment>
      {(!open || leaving) && !looking && !tv && <AccountGate gate={leaving ?? gate} recheck={recheck} linking={path === '/auth'}
        leaving={!!leaving} onGone={() => setLeaving(null)} onBrowse={browse} />}
      {looking && <WaitingBar onBack={() => setBrowsing(false)} />}
    </View>
  );
}
