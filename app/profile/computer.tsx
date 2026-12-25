/**
 * My profile → Use on a computer: the phone that holds the sign-in makes a 6-digit code (5 minutes) for a computer to
 * link itself with (src/api/oneSession.ts). The computer then stays signed in until tonight while this phone keeps its
 * alerts; this screen shows it and ends it.
 */
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { deviceStatus, errorText, makeLinkCode, unlinkComputer, type DeviceStatus } from '../../src/api/connect';
import { timeLabel } from '../../src/forms/dates';
import { Button, C, Card, H, Loading, P, s, HEADING_GROWS } from '../../src/ui';

/** "3:45 PM" in the school's time, from an ISO time. */
function clock(iso: string): string {
  const hm = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  return timeLabel(hm);
}

export default function UseOnComputer() {
  const [status, setStatus] = useState<DeviceStatus | null>(null);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { deviceStatus().then(setStatus, (e) => setError(errorText(e))); }, []);
  useFocusEffect(load);
  // The code's countdown; once it's used the computer shows up here.
  useEffect(() => {
    if (!code) return;
    const tick = () => {
      const s = Math.max(0, Math.round((new Date(code.expiresAt).getTime() - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) setCode(null);
    };
    tick();
    const t = setInterval(tick, 1000);
    const poll = setInterval(load, 4000);
    return () => { clearInterval(t); clearInterval(poll); };
  }, [code, load]);
  useEffect(() => { if (status?.linked && code) setCode(null); }, [status, code]);

  const header = <Stack.Screen options={{ title: 'Use on a computer' }} />;
  if (!status && !error) return <>{header}<Loading /></>;

  const getCode = async () => {
    setBusy(true); setError(null);
    try { setCode(await makeLinkCode()); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const end = async () => {
    setBusy(true); setError(null);
    try { await unlinkComputer(); load(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const linked = status?.linked;

  return (
    <ScrollView style={s.screen} contentContainerStyle={[s.pad, { gap: 12 }]}>
      {header}
      <P muted>Your account is signed in on one device at a time. To use the app on a computer too, link it to this phone for
        the rest of the day: this phone stays signed in and keeps getting alerts.</P>
      {status?.here === 'linked' ? (
        <Card>
          <H>This computer is linked</H>
          <P>{linked ? `It stays signed in until ${clock(linked.expiresAt)}.` : 'Its link has ended.'}</P>
          <Button kind="ghost" label="Sign out this computer" disabled={busy} onPress={end} />
        </Card>
      ) : status?.here !== 'holder' ? (
        <Card><P muted>Open this on the phone that's signed in to make a code.</P></Card>
      ) : linked ? (
        <Card>
          <H>A computer is linked</H>
          <P>Since {clock(linked.since)}; it's signed out at {clock(linked.expiresAt)}.</P>
          <Button kind="ghost" label="Sign out the computer" disabled={busy} onPress={end} />
        </Card>
      ) : code ? (
        <Card>
          <H>Type this on the computer</H>
          <P muted>Log in on the computer, then choose Link this computer.</P>
          <View style={{ alignItems: 'center', paddingVertical: 12 }}>
            <Text maxFontSizeMultiplier={HEADING_GROWS} accessibilityLabel={`Code ${code.code.split('').join(' ')}`}
              style={{ fontSize: 40, fontWeight: '800', letterSpacing: 10, color: C.ink, fontVariant: ['tabular-nums'] }}>{code.code}</Text>
            <Text style={{ color: C.muted }}>Good for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</Text>
          </View>
          <Button kind="ghost" label="Get a new code" disabled={busy} onPress={getCode} />
        </Card>
      ) : (
        <Card>
          <H>Link a computer</H>
          <P muted>The computer stays signed in until tonight. Don't give the code to anyone else: it opens your account.</P>
          <Button label={busy ? 'Getting a code…' : 'Get a code'} disabled={busy} onPress={getCode} />
        </Card>
      )}
      {!!error && <Text style={{ color: C.danger }}>{error}</Text>}
    </ScrollView>
  );
}
