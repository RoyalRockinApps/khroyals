/**
 * On a computer, after logging in while a phone holds the account (src/api/oneSession.ts): link this computer to the
 * phone with the code it shows (the phone stays signed in and keeps its alerts; the link lasts until tonight), or sign
 * in here instead (the phone is signed out), or go back.
 */
import { useState } from 'react';
import { Alert, Platform, Text } from 'react-native';
import { deviceChoice, errorText, linkThisDevice, signOut, takeOverHere } from '../api/connect';
import { Button, C, Card, Field, H, P, s } from '../ui';

const deviceName = (platform: string | null | undefined) =>
  platform === 'ios' ? 'iPhone' : platform === 'android' ? 'Android phone' : platform === 'web' ? 'another computer' : 'phone';

function confirm(title: string, body: string, ok: string, run: () => void) {
  if (Platform.OS === 'web') { if (window.confirm(`${title}\n\n${body}`)) run(); return; }
  Alert.alert(title, body, [{ text: 'Cancel', style: 'cancel' }, { text: ok, style: 'destructive', onPress: run }]);
}

export function DeviceChoice({ onDone }: { onDone: () => void }) {
  const holder = deviceName(deviceChoice()?.holder);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const link = async () => {
    setBusy(true); setError(null);
    try { await linkThisDevice(code); onDone(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const takeOver = () => confirm(`Sign out your ${holder}?`,
    `Your account can be signed in on one device at a time. Your ${holder} will be signed out and won't get alerts or notifications until you sign in on it again.`,
    'Sign in here', () => {
      setBusy(true); setError(null);
      takeOverHere().then(onDone, (e) => setError(errorText(e))).finally(() => setBusy(false));
    });

  return (
    <Card>
      <H>Your {holder} is signed in</H>
      <P>Use this computer alongside it: link them for the rest of today, and your {holder} keeps getting alerts.</P>
      <P muted>On your {holder}, open My profile → Use on a computer → Get a code, and type the code here.</P>
      <Field label="Code from your phone" placeholder="123456" keyboardType="number-pad" autoComplete="one-time-code" maxLength={6}
        value={code} onChangeText={(t) => setCode(t.replace(/\D/g, ''))} error={error}
        style={{ fontSize: 24, letterSpacing: 8, textAlign: 'center' }} returnKeyType="done"
        onSubmitEditing={() => code.length === 6 && link()} />
      <Button label={busy ? 'Linking…' : 'Link this computer'} disabled={busy || code.length !== 6} onPress={link} />
      <Text style={[s.p, { color: C.muted, marginTop: 8 }]}>No phone with you?</Text>
      <Button kind="ghost" label={`Sign in here instead (signs out your ${holder})`} disabled={busy} onPress={takeOver} />
      <Button kind="ghost" label="Cancel" disabled={busy} onPress={() => signOut().then(onDone, onDone)} />
    </Card>
  );
}
