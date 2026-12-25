/**
 * My pickup code (Car Line): a QR code staff scan to see that you're on a child's pickup list. It changes every few minutes,
 * so a picture of it is no use to anyone.
 */
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import { errorText, me, pickupCode, session } from '../src/api/connect';
import { pickupQr } from '../src/checkin/labels';
import { QrCode } from '../src/share/QrCode';
import { Button, C, Card, H, Loading, P, s, HEADING_GROWS } from '../src/ui';

export default function PickupCode() {
  useKeepAwake();
  const [code, setCode] = useState<{ code: string; until: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [who, setWho] = useState(me);
  useEffect(() => { session().then(setWho, () => {}); }, []);   // opened straight from a link, nobody is known yet
  const load = useCallback(() => pickupCode().then((c) => { setCode(c); setError(null); }, (e) => { setError(errorText(e)); }), []);
  useFocusEffect(useCallback(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]));
  // One that ran out (no connection for a while) comes off the screen.
  useEffect(() => {
    if (!code) return;
    const t = setTimeout(() => setCode((c) => (c === code ? null : c)), Math.max(0, Date.parse(code.until) - Date.now()));
    return () => clearTimeout(t);
  }, [code]);
  return (
    <ScrollView style={s.screen} contentContainerStyle={[s.pad, { alignItems: 'center' }]}>
      <Stack.Screen options={{ title: 'My pickup code' }} />
      <Card style={{ alignItems: 'center', alignSelf: 'stretch', gap: 10 }}>
        {who && <H>{`${who.firstName} ${who.lastName}`.trim()}</H>}
        {code ? (
          <>
            <QrCode value={pickupQr(code.code)} size={260} label="Your pickup QR code" />
            <Text maxFontSizeMultiplier={HEADING_GROWS} selectable accessibilityLabel={`Your code: ${code.code.split('').join(' ')}`} style={{ fontSize: 24, fontWeight: '900', letterSpacing: 4, color: C.ink }}>{code.code}</Text>
          </>
        ) : error ? null : <Loading />}
        {error && <Text accessibilityLiveRegion="polite" style={{ color: C.danger, fontWeight: '600', textAlign: 'center' }}>{error}</Text>}
        {error && <Button label="Try again" onPress={load} />}
      </Card>
      <View style={{ alignSelf: 'stretch' }}>
        <P muted>Show this when school staff ask who is picking up. They see your name and that you’re on the child’s pickup list. The code changes every few minutes.</P>
      </View>
    </ScrollView>
  );
}
