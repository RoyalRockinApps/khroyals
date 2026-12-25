/**
 * The full-screen critical alert. While an alert is active and a teacher or staff
 * member hasn't answered it, it covers the app (whatever screen they're on) until they
 * tap I'm safe or I need help, or open the details. Everyone else never sees it. With
 * several at once, each one asks in turn. If the school can't be reached it stays up,
 * saying when it was last confirmed (watch.ts).
 */
import { useEffect, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { getUser, type CriticalAlert } from '../api/connect';
import { clock } from '../carline/time';
import { AnswerButtons } from './AlertParts';
import { alertKind } from './kinds';
import { followAlerts, useAlerts } from './liveAlerts';
import { OverEverything } from './OverEverything';
import { pingCleared, pingStarted } from './ping';
import { unansweredAlerts, unverified } from './watch';
import { HEADING_GROWS } from '../textSize';

export function AlertTakeover() {
  const insets = useSafeAreaInsets();
  const known = useAlerts();
  const [later, setLater] = useState<Set<string>>(new Set());  // "Read the details" puts one away for now
  const scroll = useRef<ScrollView>(null);
  const [cleared, setCleared] = useState<CriticalAlert[]>([]);  // all clears not read yet
  // Typing where they are: bring "Send for help" up above the keyboard.
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => scroll.current?.scrollToEnd({ animated: true }));
    return () => sub.remove();
  }, []);

  // Ping for what's new since the last look (not for what was already going on when the app opened).
  useEffect(() => followAlerts((news) => {
    news.started.forEach((x) => { pingStarted(x); });
    news.cleared.forEach((x) => { pingCleared(x); });
    if (news.cleared.length) setCleared((was) => [...was, ...news.cleared]);
  }), []);
  // Someone else signed in on this device: nothing of the last person's stays up.
  useEffect(() => { setLater(new Set()); setCleared([]); }, [known.account]);

  const alert = unansweredAlerts(known).find((a) => !later.has(a.id)) ?? null;
  const allClear = cleared[0] ?? null;
  const closeAllClear = () => setCleared((was) => was.slice(1));
  if (!alert && allClear) {
    return (
      <OverEverything key={`clear-${allClear.id}`} onBack={closeAllClear}>
        <View style={{ flex: 1, backgroundColor: '#1B7F3B', paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16, padding: 20, justifyContent: 'center', gap: 16 }}>
          <MaterialCommunityIcons name="check-circle" size={56} color="#fff" />
          <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ color: '#fff', fontSize: 32, fontWeight: '900' }} accessibilityRole="header">All clear</Text>
          <Text style={{ color: '#fff', fontSize: 20, fontWeight: '700' }}>{allClear.title}</Text>
          <Text style={{ color: '#fff', fontSize: 19, lineHeight: 27 }}>{allClear.endNote || 'The alert is over.'}</Text>
          <Pressable onPress={closeAllClear} accessibilityRole="button"
            style={{ backgroundColor: '#fff', borderRadius: 12, padding: 16, alignItems: 'center', marginTop: 8 }}>
            <Text style={{ color: '#1B7F3B', fontWeight: '800', fontSize: 17 }}>OK</Text>
          </Pressable>
        </View>
      </OverEverything>
    );
  }
  if (!alert) return null;
  const kind = alertKind(alert.kind);
  const sender = alert.createdBy ? getUser(alert.createdBy) : null;
  const offline = unverified(known);

  return (
    <OverEverything key={alert.id} onBack={() => setLater(new Set([...later, alert.id]))}>
      {/* Keeps "Send for help" above the keyboard while they type where they are. */}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, backgroundColor: kind.color, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }}>
        <ScrollView ref={scroll} contentContainerStyle={{ paddingHorizontal: 20, gap: 16, paddingBottom: 24, width: '100%', maxWidth: 640, alignSelf: 'center' }}
          keyboardShouldPersistTaps="handled">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <MaterialCommunityIcons name={kind.icon} size={40} color="#fff" />
            <Text style={{ color: '#fff', fontWeight: '900', letterSpacing: 1.5, fontSize: 14, flexShrink: 1 }}>
              CRITICAL ALERT · {kind.label.toUpperCase()}
            </Text>
          </View>
          <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ color: '#fff', fontSize: 32, fontWeight: '900', lineHeight: 38 }} accessibilityRole="header">{alert.title}</Text>
          {!!alert.body && <Text style={{ color: '#fff', fontSize: 19, lineHeight: 27 }}>{alert.body}</Text>}
          <Text style={{ color: 'rgba(255,255,255,0.85)' }}>
            Sent {clock(alert.createdAt)}{sender ? ` by ${sender.firstName} ${sender.lastName}`.trimEnd() : ''} to every teacher and staff member.
          </Text>
          {!!offline && <Text style={{ color: '#fff', fontWeight: '700' }} accessibilityLiveRegion="polite">{offline}</Text>}
          <View style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.35)' }} />
          <Text style={{ color: '#fff', fontSize: 17, fontWeight: '700' }}>Let the office know you're OK:</Text>
          <AnswerButtons alert={alert} dark />
          <Pressable onPress={() => { setLater(new Set([...later, alert.id])); router.push('/alerts'); }} accessibilityRole="button"
            style={{ alignSelf: 'center', padding: 12 }}>
            <Text style={{ color: '#fff', fontWeight: '700', textDecorationLine: 'underline' }}>Read the details</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </OverEverything>
  );
}
