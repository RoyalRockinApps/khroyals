/**
 * The app tour's moving parts (the steps are in steps.ts, the overlay in TourOverlay.tsx):
 *
 * - **Targets:** what the tour points at registers itself by id (`useTourTarget`, or `TourSpot` around it), the way
 *   the Home button does for the sign-in shield (src/homeShield.ts). Several of one id may be mounted (each tab's
 *   header has a bell); the tour uses the one that's on screen.
 * - **The Main Page** says which tiles this person sees and who they are (`setTourPage`), and lends its scroll view
 *   (`useTourScroller`) so a tile further down can be scrolled into view.
 * - **Running:** `startTour()` (My profile's Take the tour, or the overlay itself the first time) and `useTourRunning()`.
 * - **Seen:** remembered on this phone per person (`tourSeen` / `markTourSeen`), so it shows by itself only once.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { frameOf, type Frame } from '../homeShield';
import type { TourTile, TourViewer } from './steps';

type Ref = { current: View | null };

const targets = new Map<string, Set<Ref>>();

/** Registers a view under `id` while it's mounted; returns the unregister. */
export function registerTourTarget(id: string, ref: Ref) {
  const set = targets.get(id) ?? new Set<Ref>();
  targets.set(id, set);
  set.add(ref);
  return () => { set.delete(ref); };
}

/** A ref to put on the view the tour points at as `id` (with collapsable={false}). */
export function useTourTarget(id: string) {
  const ref = useRef<View>(null);
  useEffect(() => registerTourTarget(id, ref), [id]);
  return ref;
}

/** Where the target `id` is on screen: the first one of that id that's laid out inside the window, or null. */
export async function tourTargetFrame(id: string, window: { width: number; height: number }): Promise<Frame | null> {
  for (const ref of targets.get(id) ?? []) {
    const f = await frameOf(ref.current);
    if (f && f.x + f.width > 0 && f.x < window.width && f.y + f.height > 0 && f.y < window.height) return f;
  }
  return null;
}

// The Main Page: who's looking and which tiles they see, as it last rendered.
export type TourPage = { viewer: TourViewer; tiles: TourTile[] };
let page: TourPage | null = null;
export function setTourPage(p: TourPage | null) { page = p; }
export const tourPage = () => page;

// The Main Page's scroll view and how far it's scrolled, to bring a tile into view.
let scroller: { view: { current: ScrollView | null }; box: Ref; offset: number } | null = null;

/** For the Main Page's scroll view: `ref` and `onScroll` go on the ScrollView, `box` on the View around it. */
export function useTourScroller() {
  const view = useRef<ScrollView>(null);
  const box = useRef<View>(null);
  const mine = useRef({ view, box, offset: 0 });
  useEffect(() => {
    scroller = mine.current;
    return () => { if (scroller === mine.current) scroller = null; };
  }, []);
  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => { mine.current.offset = e.nativeEvent.contentOffset.y; }, []);
  return { ref: view, box, onScroll };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Scrolls the Main Page so the target `id` on it is in view (it may be below the fold on a small phone), then says
 * where it is. Anything not on the Main Page is just measured.
 */
export async function revealTourTarget(id: string, window: { width: number; height: number }): Promise<Frame | null> {
  let f = await tourTargetFrame(id, window);
  const s = scroller;
  if (!f || !s || !s.view.current) return f;
  const box = await frameOf(s.box.current);
  if (!box) return f;
  const top = box.y + 12;
  const bottom = box.y + box.height - 12;
  const dy = f.y + f.height > bottom ? f.y + f.height - bottom + 24 : f.y < top ? f.y - top - 24 : 0;
  if (dy === 0) return f;
  s.view.current.scrollTo({ y: Math.max(0, s.offset + dy), animated: true });
  await wait(380);
  f = await tourTargetFrame(id, window);
  return f;
}

/** Back to the top of the Main Page (the tour ends where it started). */
export function scrollTourPageToTop() { scroller?.view.current?.scrollTo({ y: 0, animated: true }); }

// Running or not, shared with every screen.
let running = false;
const listeners = new Set<() => void>();
function setRunning(v: boolean) { running = v; listeners.forEach((l) => l()); }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function startTour() { setRunning(true); }
export function stopTour() { setRunning(false); }
export function useTourRunning() { return useSyncExternalStore(subscribe, () => running, () => running); }

/** Bump the version when the tour changes enough that everyone should see it again. */
const seenKey = (personId: string) => `khroyals.tour.1.${personId}`;

export async function tourSeen(personId: string): Promise<boolean> {
  try { return (await AsyncStorage.getItem(seenKey(personId))) === '1'; } catch { return true; /* no storage: don't keep showing it */ }
}

export function markTourSeen(personId: string) {
  AsyncStorage.setItem(seenKey(personId), '1').catch(() => { /* storage unavailable: it may show again */ });
}
