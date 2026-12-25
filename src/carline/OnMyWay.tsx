/**
 * "I'm on my way" on the parent's car line (src/carline/ParentView.tsx): tells the school when you'll get there, so car
 * line staff and the big screen see who's coming. The time is worked out on the phone (src/carline/driveTime.ts: Apple
 * Maps on an iPhone, else an estimate from the distance) and only the time is sent, never where you are. While the Car
 * Line screen is open it's worked out again every two minutes; nothing runs in the background. It isn't a check-in:
 * Check In (or automatic check-in) puts you in the line, and clears it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, Platform, Pressable, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { carlineOnMyWay, carlineOnMyWayCancel, errorText, type CarlineConfig, type OnTheWay } from '../api/connect';
import { C, P, s, HEADING_GROWS } from '../ui';
import { arrivalTime } from './driveTime';
import { clock } from './format';
import { LocationError, currentSpot } from './location';
import { ON_WAY_REFRESH_MS, canSayOnTheWay, comingIn, sourceLabel } from './onTheWay';

const WHY = "to work out when you'll get to school";
const TINT = '#EEF2FB';

export function OnMyWay({ config, chosen, mine, vehicleId, onSaved }: {
  config: CarlineConfig | null;
  /** The children chosen on the screen who aren't in line yet; `mine`: your "on the way" today. */
  chosen: string[]; mine: OnTheWay[]; vehicleId: string | null;
  /** The new list after saying it (null: load it again). */
  onSaved: (list: OnTheWay[] | null) => void;
}) {
  const [busy, setBusy] = useState<'start' | 'update' | 'cancel' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const send = useCallback(async (ids: string[]) => {
    if (!config || !ids.length) return;
    if (config.latitude == null || config.longitude == null) throw new Error("The school hasn't set where the car line is yet.");
    const at = await currentSpot(WHY);
    const { eta, source } = await arrivalTime(at, config);
    onSaved(await carlineOnMyWay(ids, eta, source, vehicleId));
  }, [config, vehicleId, onSaved]);

  // Worked out again every two minutes while this screen is open, and on coming back to the app. A failed refresh keeps
  // the last time (the board drops it half an hour after).
  const mineIds = mine.map((w) => w.studentId);
  const key = mineIds.join(',');
  const refresh = useRef<() => void>(() => {});
  refresh.current = () => { if (mineIds.length && !busy) send(mineIds).catch(() => {}); };
  useFocusEffect(useCallback(() => {
    if (!key) return;
    const t = setInterval(() => refresh.current(), ON_WAY_REFRESH_MS);
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') refresh.current(); });
    return () => { clearInterval(t); sub.remove(); };
  }, [key]));

  const act = async (kind: 'start' | 'update' | 'cancel') => {
    setBusy(kind); setProblem(null);
    try {
      if (kind === 'cancel') { await carlineOnMyWayCancel(mineIds); onSaved(null); }
      else await send(kind === 'start' ? chosen : mineIds);
    } catch (e: any) {
      setProblem(errorText(e));
      if (e instanceof LocationError && Platform.OS !== 'web') {
        Alert.alert('Location needed', e.message, [{ text: 'Not now', style: 'cancel' }, { text: 'Open settings', onPress: () => Linking.openSettings() }]);
      }
    } finally { setBusy(null); }
  };

  const first = mine[0];
  if (!first) {
    if (!canSayOnTheWay(config?.line, now)) return null;
    const off = !chosen.length || !!busy;
    return (
      <View style={{ gap: 6 }}>
        <Pressable disabled={off} onPress={() => act('start')} accessibilityRole="button" accessibilityState={{ disabled: off }}
          accessibilityLabel="I'm on my way. Tells the school when you'll get there"
          style={({ pressed }) => [s.btn, { paddingVertical: 16, flexDirection: 'row', justifyContent: 'center', gap: 10, backgroundColor: '#fff',
            borderWidth: 2, borderColor: C.primary }, off && { opacity: 0.45 }, pressed && { opacity: 0.75 }]}>
          {busy ? <ActivityIndicator color={C.primary} /> : <Ionicons name="navigate" size={20} color={C.primary} />}
          <Text style={[s.btnT, { fontSize: 18, color: C.primary }]}>{busy ? "Working out when you'll get there…" : "I'm on my way"}</Text>
        </Pressable>
        {problem ? <Text style={{ color: C.danger, fontWeight: '600' }}>{problem}</Text>
          : <P muted>Car line staff see when you'll arrive. Only the time is sent, never where you are.</P>}
      </View>
    );
  }

  return (
    <View accessible={false} style={{ gap: 10, padding: 14, borderRadius: 14, borderWidth: 2, borderColor: C.primary, backgroundColor: TINT }}>
      <View style={[s.row, { gap: 12, alignItems: 'center' }]}>
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="navigate" size={22} color="#fff" />
        </View>
        <View style={{ flex: 1 }} accessible accessibilityLabel={`You're on your way, arriving about ${clock(first.eta)}, ${comingIn(first.eta, now)}`}>
          <Text style={{ fontSize: 12, fontWeight: '800', color: C.primary, letterSpacing: 0.5 }}>YOU'RE ON YOUR WAY</Text>
          <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ fontSize: 22, fontWeight: '800', color: C.ink }}>Arriving about {clock(first.eta)}</Text>
          <P muted>{comingIn(first.eta, now)} · {sourceLabel(first.source)} · updated {clock(first.updatedAt)}</P>
        </View>
      </View>
      <View style={[s.row, { gap: 18 }]}>
        <Pressable disabled={!!busy} onPress={() => act('update')} accessibilityRole="button" hitSlop={8} style={[s.row, { gap: 5 }]}>
          {busy === 'update' ? <ActivityIndicator size="small" color={C.primary} /> : <Ionicons name="refresh" size={17} color={C.primary} />}
          <Text style={{ color: C.primary, fontWeight: '700' }}>Update now</Text>
        </Pressable>
        <Pressable disabled={!!busy} onPress={() => act('cancel')} accessibilityRole="button" hitSlop={8} style={[s.row, { gap: 5 }]}>
          <Ionicons name="close-circle-outline" size={17} color={C.danger} />
          <Text style={{ color: C.danger, fontWeight: '700' }}>I'm not coming</Text>
        </Pressable>
      </View>
      {problem ? <Text style={{ color: C.danger, fontWeight: '600' }}>{problem}</Text>
        : <P muted>Car line staff see when you'll arrive. Check in when you get to the car line.</P>}
    </View>
  );
}
