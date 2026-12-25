/**
 * Show the car line on a TV (Car line settings; car line leads and the office): the TV's page shows a 6-digit code
 * (app/tv.tsx), typed here once. Nobody signs in on the TV; it gets today's board and nothing else, and goes back to a
 * code when the line is over. The screens showing it now are listed, each with a way to stop it.
 */
import { useCallback, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { carlineScreenEnd, carlineScreenPair, carlineScreens, errorText, live, type CarlineScreen } from '../api/connect';
import { SCHOOL } from '../school';
import { Button, C, Card, Field, H, P, s } from '../ui';
import { clock } from './format';

/** What to type in the TV's browser: "royalrockinapps.github.io/khroyals/tv". */
const ADDRESS = `${SCHOOL.webApp.replace(/^https:\/\//, '').replace(/\/$/, '')}/tv`;

export function TvCard() {
  const [screens, setScreens] = useState<CarlineScreen[] | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!live) { setScreens([]); return; }
    carlineScreens().then((x) => { setScreens(x); setTrouble(null); }, (e) => setTrouble(errorText(e)));
  }, []);
  useFocusEffect(load);

  const run = async (fn: () => Promise<CarlineScreen[]>, done?: () => void) => {
    setBusy(true);
    try { setScreens(await fn()); setTrouble(null); done?.(); } catch (e) { Alert.alert('Show it on a TV', errorText(e)); } finally { setBusy(false); }
  };
  const digits = code.replace(/\D/g, '');
  const pair = () => run(() => carlineScreenPair(digits, name), () => { setCode(''); setName(''); });
  const stop = (x: CarlineScreen) => Alert.alert(`Stop showing the line on ${x.name}?`, 'The screen goes back to a code within a few seconds.', [
    { text: 'Cancel', style: 'cancel' }, { text: 'Stop', style: 'destructive', onPress: () => run(() => carlineScreenEnd(x.id)) },
  ]);

  return (
    <Card>
      <H>Show it on a TV</H>
      <P muted>Open {ADDRESS} in the TV's browser, then type the 6-digit code it shows. Nobody signs in on the TV: it gets today's car line board and nothing else, until the line is over.</P>
      <P muted>Only type a code you can see on one of the school's own screens.</P>
      <View style={s.row}>
        <Field label="Code on the TV" keyboardType="number-pad" maxLength={7} value={code} onChangeText={setCode} placeholder="000 000" style={{ flex: 1, minWidth: 0 }} />
        <Field label="Name (optional)" maxLength={40} value={name} onChangeText={setName} placeholder="Front office" style={{ flex: 1, minWidth: 0 }} />
      </View>
      <Button label={busy ? 'One moment…' : 'Show the line on it'} disabled={busy || digits.length !== 6} onPress={pair} />
      {trouble && <P muted>Couldn't check which screens show the line. {trouble}</P>}
      {(screens ?? []).map((x) => (
        <View key={x.id} style={[s.row, { justifyContent: 'space-between', gap: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: C.line }]}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.ink, fontWeight: '700' }}>{x.name}</Text>
            <P muted>Showing the line since {clock(x.pairedAt)}{x.pairedBy ? `, by ${x.pairedBy}` : ''}</P>
          </View>
          <Pressable onPress={() => stop(x)} disabled={busy} accessibilityRole="button" accessibilityLabel={`Stop showing the line on ${x.name}`} hitSlop={8}>
            <Text style={{ color: C.danger, fontWeight: '700' }}>Stop</Text>
          </Pressable>
        </View>
      ))}
    </Card>
  );
}
