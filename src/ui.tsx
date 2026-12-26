import React, { useEffect, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActivityIndicator, Alert, Image, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions, type AccessibilityProps, type TextInputProps, type ViewStyle } from 'react-native';
import site from '@school/content/site/site.json';
import { SCHOOL } from './school';
import { readable, tint } from './contrast';
import { HEADING_GROWS } from './textSize';

export { HEADING_GROWS };

export const C = {
  primary: site.school.colors.primary,
  accent: site.school.colors.secondary,
  /** The accent for words, dark enough to read on white and on the page (./contrast). */
  accentText: readable(site.school.colors.secondary, '#F5F7FC'),
  ink: site.school.colors.ink,
  bg: '#F5F7FC',
  card: '#FFFFFF',
  muted: '#5B6577',
  /** Thin lines between rows, and the empty part of a progress bar. For the edge of a box, button or card, `outline`. */
  line: '#E1E6F0',
  /** The edge of anything to fill in, tap or read as one card: 3 to 1 against white and the page (WCAG 1.4.11). */
  outline: '#828EA5',
  danger: '#B42318',
};

/** Tiny data hook around the mock API. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    fn().then((d) => live && setData(d)).catch((e) => live && setError(String(e.message ?? e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, error, reload: () => setN((x) => x + 1) };
}

/** Yes/no question before something that's hard to undo; window.confirm on the web. */
export function ask(title: string, message: string, yes: string, onYes: () => void) {
  if (Platform.OS === 'web') { if (globalThis.confirm?.(`${title}\n\n${message}`)) onYes(); return; }
  Alert.alert(title, message, [{ text: 'Not now', style: 'cancel' }, { text: yes, onPress: onYes }]);
}

export const Loading = () => <View style={s.center}><ActivityIndicator color={C.primary} accessibilityLabel="Loading" /></View>;

/**
 * Small actions inside something that is one button itself (Delete on a row that opens): a screen reader reads that as a single
 * thing and can't reach what's inside, so it offers these instead (VoiceOver: swipe up or down on it; TalkBack: Actions).
 * Leave out the ones that don't apply (false or null).
 */
export function rowActions(...actions: ({ label: string; run: () => void } | false | null | undefined)[]): AccessibilityProps {
  const real = actions.filter((a) => !!a);
  if (!real.length) return {};
  return {
    accessibilityActions: real.map(({ label }) => ({ name: label, label })),
    onAccessibilityAction: (e) => real.find((a) => a.label === e.nativeEvent.actionName)?.run(),
  };
}

export const Card = ({ children, style, onPress, onLongPress, ...a11y }: { children: React.ReactNode; style?: ViewStyle; onPress?: () => void; onLongPress?: () => void } & AccessibilityProps) =>
  onPress ? <Pressable onPress={onPress} onLongPress={onLongPress} accessibilityRole="button" {...a11y} style={({ pressed }) => [s.card, style, pressed && { opacity: 0.85 }]}>{children}</Pressable>
          : <View {...a11y} style={[s.card, style]}>{children}</View>;

export const H = ({ children }: { children: React.ReactNode }) => <Text accessibilityRole="header" maxFontSizeMultiplier={HEADING_GROWS} style={s.h}>{children}</Text>;
export const P = ({ children, muted }: { children: React.ReactNode; muted?: boolean }) =>
  <Text style={[s.p, muted && { color: C.muted }]}>{children}</Text>;

export const Chip = ({ label, color = C.primary }: { label: string; color?: string }) =>
  <View style={[s.chip, { backgroundColor: color + '1A' }]}><Text style={[s.chipT, { color: readable(color, tint(color, 0.1, C.bg)) }]}>{label}</Text></View>;

export const Button = ({ label, onPress, kind = 'primary', disabled }: { label: string; onPress: () => void; kind?: 'primary' | 'ghost'; disabled?: boolean }) =>
  <Pressable disabled={disabled} onPress={onPress} accessibilityRole="button" accessibilityState={{ disabled: !!disabled }}
    style={[s.btn, kind === 'ghost' && { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.outline }, disabled && { opacity: 0.4 }]}>
    <Text style={[s.btnT, kind === 'ghost' && { color: C.primary }]}>{label}</Text>
  </Pressable>;

/** Readable placeholder colour on every platform (Android dark mode hides the default). */
export const PLACEHOLDER = '#6B7488';

/**
 * What's behind a pop-up sheet, in a transparent Modal: a tap outside closes it. The sheet sits beside the tap area, never
 * inside it: a button with things in it is one thing to VoiceOver, so nothing in the sheet could be reached.
 */
export function SheetBack({ onClose, children, center, style }: { onClose: () => void; children: React.ReactNode; center?: boolean; style?: ViewStyle }) {
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={onClose}
      style={[{ flex: 1, backgroundColor: '#0008' }, center ? { justifyContent: 'center', padding: 16 } : { justifyContent: 'flex-end' }, style]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      {children}
    </View>
  );
}

/**
 * Profile photo, or the person's initials on a colored circle when they haven't added one or it can't be shown. Screen readers
 * skip it: the name is always beside it, or on the button it's in.
 */
export function Avatar({ person, size = 32 }: { person?: { firstName?: string; lastName?: string; avatar?: string } | null; size?: number }) {
  const [failed, setFailed] = useState<string>();   // a link that doesn't open (it ran out, or no connection)
  const box = { width: size, height: size, borderRadius: size / 2 }, photo = person?.avatar;
  if (photo && photo !== failed) return <Image source={{ uri: photo }} onError={() => setFailed(photo)} style={box} accessibilityIgnoresInvertColors aria-hidden />;
  const initials = `${person?.firstName?.[0] ?? ''}${person?.lastName?.[0] ?? ''}`.toUpperCase() || '?';
  return (
    <View aria-hidden style={[box, { backgroundColor: C.primary + '22', alignItems: 'center', justifyContent: 'center' }]}>
      <Text allowFontScaling={false} style={{ color: C.primary, fontWeight: '800', fontSize: size * 0.38 }}>{initials}</Text>
    </View>
  );
}

/** A text box without a visible label (chat composers): the placeholder doubles as its accessible name. */
export function Input({ style, ...input }: TextInputProps) {
  return <TextInput placeholderTextColor={PLACEHOLDER} accessibilityLabel={input.placeholder} {...input} style={[s.input, style]} />;
}

/**
 * Space to keep below a bottom-pinned bar so it clears the Android navigation
 * bar / iPhone home indicator. 0 while the keyboard is open (it covers that area).
 */
export function useBottomInset() {
  const { bottom } = useSafeAreaInsets();
  const [kb, setKb] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKb(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKb(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return kb ? 0 : bottom;
}

/** A labelled text box: the label sits above the input so it never disappears while typing. */
export function Field({ label, hint, error, style, ...input }: TextInputProps & { label: string; hint?: string; error?: string | null }) {
  // Layout props (flex/width) size the label+box together; the rest style the box.
  const { flex, minWidth, width, ...boxStyle } = (StyleSheet.flatten(style) ?? {}) as any;
  return (
    <View style={{ gap: 4, flex, minWidth, width }}>
      <Text style={{ fontSize: 13, fontWeight: '700', color: C.ink }}>{label}</Text>
      <TextInput placeholderTextColor={PLACEHOLDER} accessibilityLabel={label} accessibilityHint={error ? undefined : hint} {...input}
        style={[s.input, error ? { borderColor: C.danger } : null, boxStyle]} />
      {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ fontSize: 12, color: C.danger }}>{error}</Text>
        : hint ? <Text style={{ fontSize: 12, color: C.muted }}>{hint}</Text> : null}
    </View>
  );
}

/**
 * Pages are a readable column at most this wide, centered on iPads, tablets and computers
 * (phones are narrower, so they use their whole width). The headers and tab bar stay full width.
 */
export const CONTENT_MAX = 760;

/** The width a page's content has to work with: the column inside its 16px side padding. */
export function useContentWidth() {
  const { width } = useWindowDimensions();
  return Math.min(width, CONTENT_MAX) - 32;
}

/**
 * The school's heading and title styles: its own typeface (schools/<id>/school.ts, loaded in
 * app/_layout.tsx; the phone's font until it loads) or the phone's font in bold.
 */
const fonts = SCHOOL.theme.fonts;
export const FONT_STYLE = {
  heading: fonts ? { fontFamily: fonts.heading } : { fontWeight: '800' as const },
  title: fonts ? { fontFamily: fonts.title } : { fontWeight: '700' as const },
};

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  // Room at the bottom to scroll the last item above the Android nav bar / iPhone home indicator.
  pad: { padding: 16, paddingBottom: 48, gap: 12, width: '100%', maxWidth: CONTENT_MAX, alignSelf: 'center' },
  /** A bottom sheet's panel: full width on phones, a centered panel on iPads and tablets. */
  sheet: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { backgroundColor: C.card, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: C.outline, gap: 6 },
  h: { fontSize: 18, ...(fonts ? { fontFamily: fonts.heading } : { fontWeight: '700' }), color: C.ink },
  p: { fontSize: 15, lineHeight: 21, color: C.ink },
  chip: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  chipT: { fontSize: 12, fontWeight: '600' },
  btn: { backgroundColor: C.primary, borderRadius: 10, paddingVertical: 11, paddingHorizontal: 16, alignItems: 'center' },
  btnT: { color: '#fff', fontWeight: '700', fontSize: 15, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.outline, borderRadius: 10, padding: 12, fontSize: 15, color: C.ink },
});
