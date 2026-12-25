/**
 * The car line on a TV (Car line settings → Show it on a TV): open this page in the TV's browser. Nobody signs in on it.
 * It shows the school's shield and a 6-digit code until a car line lead or the office types the code in the app, then the
 * big-screen board (src/carline/BigBoard.tsx) and nothing else, until that day's line is over or staff end it
 * (src/carline/tv.ts; carline_screen_view). The welcome screen lifts for this page only (src/gate.ts).
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { Stack } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import { carlineScreenStart, carlineScreenView, live } from '../src/api/connect';
import vault from '../src/api/vault';
import { boardTextSize } from '../src/carline/board';
import { BG, BigBoard, SOFT, Shield, type BigLine } from '../src/carline/BigBoard';
import { tvScreen } from '../src/carline/tv';
import { SCHOOL } from '../src/school';

/** The TV's own key to today's board. It's no account's, so it stays when someone signs in or out in the same browser. */
const KEY = 'khroyals.carline.tv';

export default function CarLineTv() {
  useKeepAwake();
  const u = boardTextSize(useWindowDimensions().width);
  const [tv] = useState(() => tvScreen<BigLine>({
    start: carlineScreenStart, view: carlineScreenView,
    keep: { read: () => vault.getItem(KEY), write: (k) => (k ? vault.setItem(KEY, k) : vault.removeItem(KEY)) },
  }));
  const state = useSyncExternalStore(tv.subscribe, tv.state, tv.state);
  useEffect(() => (live ? tv.open() : undefined), [tv]);

  const trouble = state.at !== 'board' && state.trouble;
  return (
    <View style={{ flex: 1, backgroundColor: BG }}>
      <Stack.Screen options={{ title: 'Car Line', headerShown: false }} />
      {state.at === 'board' ? <BigBoard line={state.line} stale={state.failed} checkedAt={state.checkedAt} /> : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: u, gap: u * 1.4 }}>
          <Shield size={u * 8} ripples={0} />
          {state.at === 'code' && !trouble && (
            <Text accessibilityLabel={`Code ${state.code.split('').join(' ')}`}
              style={{ color: '#fff', fontSize: u * 5, fontWeight: '900', letterSpacing: u * 0.4, fontVariant: ['tabular-nums'], textAlign: 'center' }}>
              {state.code.slice(0, 3)} {state.code.slice(3)}
            </Text>
          )}
          <Text accessibilityLiveRegion="polite" style={{ color: SOFT, fontSize: u * 0.9, fontWeight: '600', textAlign: 'center', maxWidth: u * 34 }}>
            {!live ? `This build is running on demo data without ${SCHOOL.connectName}.`
              : trouble ? "Can't reach the school right now. Trying again…"
                : state.at === 'code' ? 'Car line staff: type this code in Car Line settings, under Show it on a TV.' : 'One moment…'}
          </Text>
        </View>
      )}
    </View>
  );
}
