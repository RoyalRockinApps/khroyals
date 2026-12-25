/**
 * While support mode is on (ROADMAP → Clean start, step 5): a strip at the bottom of every screen with the minutes left
 * and a way to end it, so nobody forgets they're acting with a director's powers. Mounted in app/_layout.tsx.
 */
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { onSupportChange, setSupportMode, supportModeUntil } from '../api/connect';
import { minutesLeft } from './time';

export function SupportBanner({ show }: { show: boolean }) {
  const insets = useSafeAreaInsets();
  const [until, setUntil] = useState(supportModeUntil);
  const [, tick] = useState(0);
  useEffect(() => onSupportChange(setUntil), []);
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [until]);
  const left = minutesLeft(until);
  if (!show || left === null) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 70, alignItems: 'center' }}>
      <View accessibilityRole="alert" style={{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingHorizontal: 14, paddingVertical: 8,
        borderRadius: 999, backgroundColor: '#7C2D12', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 6, elevation: 6 }}>
        <Text accessibilityRole="button" onPress={() => router.push('/profile/support')} style={{ color: '#fff', fontWeight: '800' }}>
          Support mode · {left} min left
        </Text>
        <Text accessibilityRole="button" onPress={() => { setSupportMode(false).catch(() => {}); }}
          style={{ color: '#FDE68A', fontWeight: '800' }}>End</Text>
      </View>
    </View>
  );
}
