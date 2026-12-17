/**
 * My profile → Support mode (ROADMAP → Clean start, step 5): for the few people the server lists as support, an hour
 * with every director's permission, to fix problems for other people. It asks for the authenticator code first, ends
 * after the hour, when switched off or on signing out, and everything done while it's on is marked in the activity log.
 */
import { useCallback, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { errorText, setSupportMode, supportStatus, type SupportStatus } from '../../src/api/connect';
import { VerifyCard } from '../../src/comms/MfaGate';
import { minutesLeft } from '../../src/support/time';
import { Button, C, Card, H, Loading, P, s } from '../../src/ui';

export default function SupportMode() {
  const [status, setStatus] = useState<SupportStatus | null>(null);
  const [verify, setVerify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { supportStatus().then(setStatus, (e) => setError(errorText(e))); }, []);
  useFocusEffect(load);
  const turn = async (on: boolean) => {
    setBusy(true); setError(null);
    try { await setSupportMode(on); setVerify(false); load(); } catch (e: any) {
      if (on && /MFA_REQUIRED/.test(e?.message ?? '')) setVerify(true); else setError(errorText(e));
    } finally { setBusy(false); }
  };
  const left = minutesLeft(status?.until);
  return (
    <ScrollView style={s.screen} contentContainerStyle={[s.pad, { gap: 12 }]}>
      <Stack.Screen options={{ title: 'Support mode' }} />
      {!status ? (error ? <Card><P>{error}</P></Card> : <Loading />) : !status.allowed ? (
        <Card><P>Support mode is only for the people who look after the app.</P></Card>
      ) : (
        <>
          <Card>
            <H>{left !== null ? `On · ${left} min left` : 'Off'}</H>
            <P>While it's on you have every permission a director has, so you can fix things for other people. It turns
              itself off after an hour, and when you sign out.</P>
            <P muted>Everything you change while it's on is marked "support mode" in the activity log.</P>
            {left !== null
              ? <Button label={busy ? 'Ending…' : 'End support mode'} disabled={busy} onPress={() => turn(false)} />
              : <Button label={busy ? 'Starting…' : 'Turn on for an hour'} disabled={busy} onPress={() => turn(true)} />}
            {!!error && <Text style={{ color: C.danger }}>{error}</Text>}
          </Card>
          {verify && <VerifyCard why="Support mode needs your authenticator app." onVerified={() => turn(true)} />}
        </>
      )}
    </ScrollView>
  );
}
