/**
 * The app tour: the screen dims except for the thing being explained (a gold ring around it), and a card says what it
 * is in a sentence, with Back, Next and Skip. It goes through the Main Page top to bottom (scrolling down to tiles
 * below the fold), then the tab bar and the bell (steps.ts).
 *
 * It starts by itself once per person on this phone, the first time an approved person is on one of the tabs (never
 * in demo builds, never over the car line's big screen), and again whenever they pick Take the tour in My profile.
 * It's a plain view, not a Modal, mounted before the splash page and the critical alert takeover in app/_layout.tsx,
 * so their Modals always cover it. It never starts by itself while a critical alert is active (or can't be ruled out),
 * and one that starts puts it away, so it's never in front of the alert's details or the answer buttons there.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, BackHandler, Easing, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAlerts } from '../alerts/liveAlerts';
import { activeAlerts, alertsClear } from '../alerts/watch';
import { live, me, onAuthChange, session } from '../api/connect';
import type { Frame } from '../homeShield';
import { SCHOOL } from '../school';
import { GOLD } from '../sports/ui';
import { C } from '../ui';
import { TAB_COUNT, TAB_SLOTS, onMainPage, tourSteps, type TourStep, type TourViewer } from './steps';
import {
  markTourSeen, revealTourTarget, scrollTourPageToTop, startTour, stopTour, tourPage, tourSeen, tourTargetFrame, useTourRunning,
} from './tour';

/** The tabs' own addresses: the tour starts by itself only when someone is on one (not a screen a link opened). */
const TAB_PATHS = new Set(['/', '/groups', '/apps', '/connect', '/profile']);
const NAMES = { app: SCHOOL.appName, news: SCHOOL.newsName };
const NOBODY: TourViewer = { staff: false, staffView: false, student: false, family: false, substitute: false, parent: false };
const PAD = 6;
const RADIUS = 18;   // the hole's and the ring's corners
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The first time an approved person is on a tab here (live builds only), start the tour and remember it's been seen. */
function useFirstTour(canStart: boolean, path: string) {
  const running = useTourRunning();
  const [who, setWho] = useState(() => me());
  useEffect(() => onAuthChange(() => { session().then(setWho).catch(() => {}); }), []);
  useEffect(() => {
    if (!live || !canStart || running || !who || who.pending || !TAB_PATHS.has(path)) return;
    let stale = false;
    tourSeen(who.id).then((seen) => {
      if (seen || stale) return;
      markTourSeen(who.id);
      startTour();
    });
    return () => { stale = true; };
  }, [canStart, path, running, who]);
}

export function TourOverlay({ canStart, path }: { canStart: boolean; path: string }) {
  const alerts = useAlerts();
  const alerting = activeAlerts(alerts).length > 0;
  useFirstTour(canStart && alertsClear(alerts), path);
  useEffect(() => { if (alerting) stopTour(); }, [alerting]);
  const running = useTourRunning();
  const win = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [steps, setSteps] = useState<TourStep[] | null>(null);
  const [index, setIndex] = useState(0);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [ready, setReady] = useState(false);
  const hole = useRef({ x: new Animated.Value(0), y: new Animated.Value(0), w: new Animated.Value(0), h: new Animated.Value(0) }).current;
  const fade = useRef(new Animated.Value(0)).current;
  const dim = useRef(new Animated.Value(0)).current;

  // Starting: open the Main Page, wait for it to say who's looking and which tiles they see, then work out the steps.
  useEffect(() => {
    if (!running) { setSteps(null); setIndex(0); setFrame(null); setReady(false); dim.setValue(0); return; }
    let stale = false;
    (async () => {
      router.navigate('/apps');
      for (let i = 0; i < 40 && !(tourPage()?.tiles.length); i++) await wait(100);
      await wait(250);   // let it lay out
      const page = tourPage();
      const all = tourSteps(page?.viewer ?? NOBODY, page?.tiles ?? [], NAMES);
      const kept: TourStep[] = [];
      for (const s of all) {
        if (s.optional && s.target && !(await tourTargetFrame(s.target, win))) continue;   // not on screen for this person
        kept.push(s);
      }
      if (stale) return;
      setSteps(kept);
      setIndex(0);
      Animated.timing(dim, { toValue: 1, duration: 220, useNativeDriver: false }).start();
    })();
    return () => { stale = true; };
    // The window size is read once to start; each step measures again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  const step = steps?.[index] ?? null;

  // Each step: find its target (scrolling the Main Page if it's below the fold), move the hole there, show the card.
  useEffect(() => {
    if (!step) return;
    let stale = false;
    setReady(false);
    fade.setValue(0);
    (async () => {
      let f: Frame | null = null;
      const target = step.target;
      if (target?.startsWith('tab:')) {
        const bar = await tourTargetFrame('tabbar', win);
        const slot = TAB_SLOTS[target.slice(4) as keyof typeof TAB_SLOTS];
        if (bar && slot !== undefined) {
          const w = bar.width / TAB_COUNT;
          // Well inside its slot, so the ring (drawn PAD outside the frame) clears the phone's rounded corners at the ends.
          f = { x: bar.x + slot * w + PAD * 2, y: bar.y + PAD, width: w - PAD * 4, height: Math.max(36, bar.height - insets.bottom - PAD * 2) };
        }
      } else if (target) {
        f = onMainPage(target) ? await revealTourTarget(target, win) : await tourTargetFrame(target, win);
        // The Home button's label curves under the shield, outside the button itself.
        if (f && target === 'home') f = { ...f, height: f.height + 14 };
      }
      if (stale) return;
      setFrame(f);
      const to = f
        ? { x: f.x - PAD, y: f.y - PAD, w: f.width + PAD * 2, h: f.height + PAD * 2 }
        : { x: win.width / 2, y: win.height / 2, w: 0, h: 0 };
      Animated.parallel([
        Animated.timing(hole.x, { toValue: to.x, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
        Animated.timing(hole.y, { toValue: to.y, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
        Animated.timing(hole.w, { toValue: to.w, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
        Animated.timing(hole.h, { toValue: to.h, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
      ]).start();
      setReady(true);
      Animated.timing(fade, { toValue: 1, duration: 200, delay: 120, useNativeDriver: false }).start();
      AccessibilityInfo.announceForAccessibility(`${step.title}. ${step.text}`);
    })();
    return () => { stale = true; };
  }, [step, win, insets.bottom, hole, fade]);

  const last = !!steps && index === steps.length - 1;
  const close = () => { stopTour(); scrollTourPageToTop(); };
  const next = () => (last ? close() : setIndex((i) => i + 1));
  const back = () => setIndex((i) => Math.max(0, i - 1));

  // Android's back button steps back, and closes the tour from the first step.
  useEffect(() => {
    if (!running) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { if (index > 0) back(); else close(); return true; });
    return () => sub.remove();
  }, [running, index]);

  // The card goes below the target, or above it when the target is in the lower half (the tab bar).
  const card = useMemo((): { width: number; centered: boolean; left?: number; top?: number; bottom?: number } => {
    const width = Math.min(win.width - 32, 380);
    if (!frame) return { width, centered: true };
    const middle = frame.x + frame.width / 2;
    const left = Math.max(16, Math.min(win.width - 16 - width, middle - width / 2));
    const below = frame.y + frame.height / 2 < win.height / 2;
    return below
      ? { width, centered: false, left, top: frame.y + frame.height + PAD + 14 }
      : { width, centered: false, left, bottom: win.height - frame.y + PAD + 14 };
  }, [frame, win]);

  if (!running || !steps || !step) return null;

  // One view dims the whole screen: a border as wide as the screen around the hole, whose inner edge is rounded like
  // the ring (a border's inner corner radius is its outer radius less its width).
  const B = Math.max(win.width, win.height) + 100;
  const plus = (v: Animated.Value, by: number) => v.interpolate({ inputRange: [0, 1], outputRange: [by, by + 1] });
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity: dim, zIndex: 1000 }]} accessibilityViewIsModal>
      {/* The shade around the hole; the hole itself blocks taps too (the app underneath waits). */}
      <Animated.View pointerEvents="none" style={[styles.shade, {
        left: plus(hole.x, -B), top: plus(hole.y, -B), width: plus(hole.w, 2 * B), height: plus(hole.h, 2 * B),
        borderWidth: B, borderRadius: RADIUS + B,
      }]} />
      <Animated.View pointerEvents="none" style={[styles.ring, { left: hole.x, top: hole.y, width: hole.w, height: hole.h, opacity: frame ? 1 : 0 }]} />
      <View style={StyleSheet.absoluteFill} />

      {ready && (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, card.centered && { alignItems: 'center', justifyContent: 'center', padding: 16 }]}>
          <Animated.View style={[styles.card, { width: card.width, opacity: fade },
            !card.centered && { position: 'absolute', left: card.left, top: card.top, bottom: card.bottom }]}
            accessibilityLiveRegion="polite">
            <View style={styles.cardTop}>
              <Text style={styles.count}>{index + 1} of {steps.length}</Text>
              {!last && (
                <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Skip the tour">
                  <Text style={styles.skip}>Skip</Text>
                </Pressable>
              )}
            </View>
            <Text style={styles.title} accessibilityRole="header">{step.title}</Text>
            <Text style={styles.text}>{step.text}</Text>
            <View style={styles.buttons}>
              {index > 0 && (
                <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back"
                  style={({ pressed }) => [styles.button, styles.backButton, pressed && { opacity: 0.7 }]}>
                  <Text style={[styles.buttonText, { color: C.primary }]}>Back</Text>
                </Pressable>
              )}
              <Pressable onPress={next} accessibilityRole="button" accessibilityLabel={last ? 'Done' : index === 0 ? 'Show me around' : 'Next'}
                style={({ pressed }) => [styles.button, styles.nextButton, pressed && { opacity: 0.85 }]}>
                <Text style={[styles.buttonText, { color: '#fff' }]}>{last ? 'Done' : index === 0 ? 'Show me' : 'Next'}</Text>
              </Pressable>
            </View>
          </Animated.View>
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  shade: { position: 'absolute', borderColor: 'rgba(10, 16, 40, 0.74)' },
  ring: { position: 'absolute', borderRadius: RADIUS, borderWidth: 3, borderColor: GOLD },
  card: {
    backgroundColor: '#fff', borderRadius: 16, padding: 18, gap: 8,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 10,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  count: { color: C.muted, fontSize: 13, fontWeight: '700' },
  skip: { color: C.muted, fontSize: 15, fontWeight: '700' },
  title: { color: C.ink, fontSize: 20, fontWeight: '800' },
  text: { color: C.ink, fontSize: 16, lineHeight: 22 },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 6 },
  button: { paddingVertical: 10, paddingHorizontal: 18, borderRadius: 999, minWidth: 88, alignItems: 'center' },
  backButton: { borderWidth: 2, borderColor: C.primary },
  nextButton: { backgroundColor: C.primary },
  buttonText: { fontSize: 16, fontWeight: '800' },
});
