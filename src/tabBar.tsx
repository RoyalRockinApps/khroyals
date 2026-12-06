/**
 * The tab bar's look: the school's dark color with a gold line along the top and thin gold dividers, gold icons, and a
 * glow around the tab that's open (a light on the bar's top edge shining down on it). The raised Home button in the
 * middle is in app/(tabs)/_layout.tsx and glows the same way (`HomeGlow`).
 */
import { useEffect, useId, useRef } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Line, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { PlatformPressable } from 'expo-router/react-navigation';
import type { BottomTabBarButtonProps } from 'expo-router/js-tabs';
import { SCHOOL } from './school';
import { C } from './ui';

/**
 * The bar's gold, taken from the design: cream highlights, a soft antique gold and bronze shadows (not the brighter
 * yellow golds elsewhere in the app).
 */
export const TAB_GOLD = { highlight: '#FFF5CC', light: '#EBD999', mid: '#C9A253', dark: '#8F6A2C', glow: '#E3C27A' };
const { highlight: HIGHLIGHT, light: LIGHT, mid: MID, dark: DARK, glow: GLOW_GOLD } = TAB_GOLD;

/** Label colors on the dark bar. */
export const TAB_ACTIVE = '#FFFFFF';
export const TAB_INACTIVE = 'rgba(255,255,255,0.7)';

/** `a` mixed into `b` (0: all `b`, 1: all `a`); both #RRGGBB. */
export function mix(a: string, b: string, amount: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(ch(a, i) * amount + ch(b, i) * (1 - amount)).toString(16).padStart(2, '0')).join('')}`;
}

/** The bar's colors, from the school's own: a little of its main color at the top, its dark color deepening below. */
export const BAR = {
  top: mix(C.primary, SCHOOL.theme.dark, 0.45),
  bottom: mix('#000000', SCHOOL.theme.dark, 0.3),
};

/** Fades a tab's glow in when it opens and out when it closes (quickly, so it never holds a tap up). */
function useGlow(on: boolean) {
  const value = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(value, { toValue: on ? 1 : 0, duration: on ? 280 : 160, easing: Easing.out(Easing.quad),
      useNativeDriver: Platform.OS !== 'web' }).start();
  }, [on, value]);
  return value;
}

/** The bar's background (`tabBarBackground`): the dark gradient, the gold line on top and the dividers beside Home's neighbors. */
export function TabBarBackdrop() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="tabbar-bg" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={BAR.top} />
            <Stop offset="1" stopColor={BAR.bottom} />
          </LinearGradient>
          <LinearGradient id="tabbar-line" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={DARK} />
            <Stop offset="0.5" stopColor={LIGHT} />
            <Stop offset="1" stopColor={DARK} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#tabbar-bg)" />
        <Rect x="0" y="0" width="100%" height="2" fill="url(#tabbar-line)" />
        <Rect x="0" y="2" width="100%" height="3" fill={MID} opacity={0.12} />
      </Svg>
      {/* Between the outer tabs and their neighbors (each tab is a fifth of the bar). */}
      <View style={[s.divider, { left: '20%' }]} />
      <View style={[s.divider, { left: '80%' }]} />
    </View>
  );
}

/**
 * Every tab but Home: the usual tab button with the glow behind its icon and label while it's open. The bar's top
 * edge lights up above it and the light falls on the icon.
 */
export function GlowTabButton({ children, ...props }: BottomTabBarButtonProps) {
  const on = !!props['aria-selected'];
  return (
    <PlatformPressable {...props} pressColor="rgba(201,162,83,0.2)">
      <TabGlow on={on} />
      {children}
    </PlatformPressable>
  );
}

const GLOW = { width: 84, height: 54 };

function TabGlow({ on }: { on: boolean }) {
  const glow = useGlow(on);
  const id = `tab-glow-${useId().replace(/[^\w-]/g, '')}`;   // one gradient per tab, so the web's ids don't clash
  const scale = glow.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] });
  return (
    <View pointerEvents="none" style={s.glowSlot}>
      <Animated.View style={{ opacity: glow, transform: [{ scaleX: scale }] }}>
        <Svg width={GLOW.width} height={GLOW.height}>
          <Defs>
            <RadialGradient id={id} cx="50%" cy="38%" rx="50%" ry="62%" fx="50%" fy="20%">
              <Stop offset="0" stopColor={GLOW_GOLD} stopOpacity={0.6} />
              <Stop offset="0.55" stopColor={GLOW_GOLD} stopOpacity={0.2} />
              <Stop offset="1" stopColor={GLOW_GOLD} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Ellipse cx={GLOW.width / 2} cy={GLOW.height * 0.38} rx={GLOW.width / 2} ry={GLOW.height * 0.62} fill={`url(#${id})`} />
        </Svg>
      </Animated.View>
      {/* The light on the bar's edge. */}
      <Animated.View style={[s.light, { opacity: glow, transform: [{ scaleX: scale }] }]} />
    </View>
  );
}

/** The glow around the raised Home button while the Main Page is open: a gold halo just outside its ring. */
export function HomeGlow({ on, size }: { on: boolean; size: number }) {
  const glow = useGlow(on);
  const scale = glow.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] });
  const outer = size + 40;
  const ring = size / outer;   // where the button's edge falls on the halo
  return (
    <Animated.View pointerEvents="none" style={{ position: 'absolute', left: -20, top: -20, width: outer, height: outer,
      opacity: glow, transform: [{ scale }] }}>
      <Svg width={outer} height={outer}>
        <Defs>
          <RadialGradient id="home-glow" cx="50%" cy="50%" r="50%">
            <Stop offset={ring * 0.9} stopColor={GLOW_GOLD} stopOpacity={0.85} />
            <Stop offset={ring + (1 - ring) * 0.35} stopColor={GLOW_GOLD} stopOpacity={0.3} />
            <Stop offset="1" stopColor={GLOW_GOLD} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={outer / 2} cy={outer / 2} r={outer / 2} fill="url(#home-glow)" />
      </Svg>
    </Animated.View>
  );
}

/** The Home button's gold ring: a metal-looking disc the white button sits on. */
export function GoldRing({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
      <Defs>
        <LinearGradient id="home-ring" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={HIGHLIGHT} />
          <Stop offset="0.45" stopColor={LIGHT} />
          <Stop offset="0.75" stopColor={MID} />
          <Stop offset="1" stopColor={DARK} />
        </LinearGradient>
      </Defs>
      <Circle cx={size / 2} cy={size / 2} r={size / 2} fill="url(#home-ring)" />
    </Svg>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// The gold icons (drawn on a 32-point grid).

export type TabIconKind = 'planner' | 'connect' | 'boards' | 'profile';

/** A tab's `tabBarIcon`: its gold icon, a little larger while the tab is open. */
export const tabIcon = (kind: TabIconKind) => ({ focused }: { focused: boolean }) => <TabIcon kind={kind} focused={focused} />;

function TabIcon({ kind, focused }: { kind: TabIconKind; focused: boolean }) {
  const glow = useGlow(focused);
  const scale = glow.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] });
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <GoldIcon kind={kind} size={28} />
    </Animated.View>
  );
}

const INK = SCHOOL.theme.dark;   // the dark details on the gold
const PIN = '#DCE2EE';            // the pushpin's needle

/** One tab's icon in gold; `kind` names it (and its gradient, so each icon's id is its own on the web). */
export function GoldIcon({ kind, size }: { kind: TabIconKind; size: number }) {
  const g = `gold-${kind}`, deep = `gold-deep-${kind}`;
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      <Defs>
        <LinearGradient id={g} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor={HIGHLIGHT} />
          <Stop offset="0.35" stopColor={LIGHT} />
          <Stop offset="0.7" stopColor={MID} />
          <Stop offset="1" stopColor={DARK} />
        </LinearGradient>
        <LinearGradient id={deep} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor={MID} />
          <Stop offset="1" stopColor="#6E5022" />
        </LinearGradient>
      </Defs>
      {kind === 'planner' && (
        <G>
          <Rect x="4" y="6" width="24" height="22.5" rx="3.5" fill={`url(#${g})`} />
          <Path d="M4 9.5a3.5 3.5 0 0 1 3.5-3.5h17a3.5 3.5 0 0 1 3.5 3.5V12H4z" fill={`url(#${deep})`} />
          {[9, 13.67, 18.33, 23].map((x) => (
            <Rect key={x} x={x - 1.1} y="3" width="2.2" height="6" rx="1.1" fill={LIGHT} stroke={INK} strokeWidth="0.8" />
          ))}
          {[7, 13.5, 20].flatMap((x) => [14.5, 20.5].map((y) => (
            <Rect key={`${x}-${y}`} x={x} y={y} width="5" height="4" rx="0.8" fill={INK}
              opacity={x === 13.5 && y === 20.5 ? 0.95 : 0.5} />
          )))}
        </G>
      )}
      {kind === 'connect' && (
        <G>
          <Circle cx="21.5" cy="10" r="4" fill={`url(#${deep})`} />
          <Path d="M14 25.5q0.8-8.7 7.5-8.7t7.5 8.7z" fill={`url(#${deep})`} />
          <Circle cx="12" cy="11.5" r="4.8" fill={`url(#${g})`} stroke={INK} strokeWidth="1.4" />
          <Path d="M3 28q0.9-10 9-10t9 10z" fill={`url(#${g})`} stroke={INK} strokeWidth="1.4" strokeLinejoin="round" />
        </G>
      )}
      {kind === 'boards' && (
        <G transform="rotate(32 16 16)">
          <Line x1="16" y1="19.5" x2="16" y2="30" stroke={PIN} strokeWidth="1.8" strokeLinecap="round" />
          <Rect x="8.5" y="16.5" width="15" height="3.6" rx="1.8" fill={`url(#${g})`} />
          <Path d="M12.2 7h7.6l1.5 9.5H10.7z" fill={`url(#${deep})`} />
          <Rect x="10" y="3.2" width="12" height="4.4" rx="2.2" fill={`url(#${g})`} />
          <Line x1="13.6" y1="8.2" x2="12.6" y2="15.4" stroke={HIGHLIGHT} strokeWidth="1" strokeLinecap="round" opacity={0.7} />
        </G>
      )}
      {kind === 'profile' && (
        <G>
          <Circle cx="16" cy="10.5" r="5.6" fill={`url(#${g})`} />
          <Path d="M5.5 28.5q1-11 10.5-11t10.5 11z" fill={`url(#${g})`} />
        </G>
      )}
    </Svg>
  );
}

const s = StyleSheet.create({
  divider: { position: 'absolute', top: 9, height: 32, width: 1, backgroundColor: MID, opacity: 0.45 },
  glowSlot: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' },
  light: {
    position: 'absolute', top: 0, width: 30, height: 3, borderBottomLeftRadius: 2, borderBottomRightRadius: 2,
    backgroundColor: LIGHT, shadowColor: GLOW_GOLD, shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 1 },
  },
});
