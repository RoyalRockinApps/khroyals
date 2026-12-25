/**
 * Who has come for this child? Staff scan the pickup code in the adult's app (Car Line → My pickup code) or type it, or choose
 * them from the child's list and say how they know. Once the school says they're on the list, their photo shows and the button
 * releases the child to them. For a child the office marked (`note`) this is the only way; the database refuses any other.
 */
import { useRef, useState } from 'react';
import { Platform, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { checkRelease, errorText, getUser, type CheckoutPerson, type ReleaseCheck as Check } from '../api/connect';
import { SCHOOL } from '../school';
import { Avatar, Button, C, P, s } from '../ui';
import { relationLabel } from './labels';
import { PeoplePicker } from './PeoplePicker';

const GREEN = '#15803D';
const AMBER = '#B45309';

/** What the office asks staff to do, for a child it marked. */
export function PickupNote({ note }: { note: string }) {
  return (
    <View accessible style={{ flexDirection: 'row', gap: 10, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: AMBER, backgroundColor: '#FFF7ED' }}>
      <Ionicons name="alert-circle" size={22} color={AMBER} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '800', color: AMBER }}>Check who is taking them</Text>
        <Text style={{ color: C.ink }}>{note}</Text>
      </View>
    </View>
  );
}

export function ReleaseCheck({ child, note, onRelease }: {
  child: { id: string; name: string }; note?: string | null;
  /** They're on the list and the check is kept: release the child to them. */
  onRelease: (p: CheckoutPerson) => Promise<unknown> | void;
}) {
  const [permission, ask] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [typed, setTyped] = useState('');
  const [chosen, setChosen] = useState<CheckoutPerson | null>(null);
  const [result, setResult] = useState<Check | null>(null);
  const [busy, setBusy] = useState(false);
  const asking = useRef(false);
  const first = child.name.split(' ')[0];

  const check = async (by: Parameters<typeof checkRelease>[1]) => {
    if (asking.current) return;   // the camera reports the same code many times a second
    asking.current = true; setBusy(true);
    try { setResult(await checkRelease(child.id, by)); setScanning(false); setTyped(''); } catch (e) { setResult({ ok: false, message: errorText(e) }); setScanning(false); } finally { asking.current = false; setBusy(false); }
  };
  const release = async (p: CheckoutPerson) => { setBusy(true); try { await onRelease(p); } finally { setBusy(false); } };

  if (result?.ok) {
    const p = result.person;
    return (
      <View style={{ gap: 10, padding: 12, borderRadius: 12, borderWidth: 2, borderColor: GREEN, backgroundColor: '#F0FDF4' }}>
        <View style={[s.row, { gap: 12 }]} accessible accessibilityLiveRegion="assertive">
          <Avatar person={getUser(p.id) ?? { firstName: p.name }} size={56} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }}>{p.name}</Text>
            <Text style={{ color: GREEN, fontWeight: '700' }}>{relationLabel(p.relation)} · on {first}’s pickup list</Text>
          </View>
        </View>
        <Button label={busy ? 'Saving…' : `Release ${first} to ${p.name.split(' ')[0]}`} disabled={busy} onPress={() => release(p)} />
        <Button kind="ghost" label="Someone else" disabled={busy} onPress={() => { setResult(null); setChosen(null); }} />
      </View>
    );
  }

  return (
    <View style={{ gap: 10 }}>
      {!!note && <PickupNote note={note} />}
      {result && !result.ok && (
        <View accessible accessibilityLiveRegion="assertive" style={{ flexDirection: 'row', gap: 10, padding: 12, borderRadius: 12, backgroundColor: C.danger }}>
          <Ionicons name="close-circle" size={24} color="#fff" />
          <Text style={{ flex: 1, color: '#fff', fontWeight: '700' }}>{result.message}</Text>
        </View>
      )}
      {Platform.OS !== 'web' && (!scanning ? (
        <Button label="Scan their pickup code" disabled={busy} onPress={() => { setResult(null); setScanning(true); if (!permission?.granted) ask(); }} />
      ) : permission?.granted ? (
        <View style={{ gap: 6 }}>
          <View style={{ height: 260, borderRadius: 14, overflow: 'hidden', backgroundColor: '#000' }}>
            <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => { check({ how: 'code', code: data }); }} />
          </View>
          <Button kind="ghost" label="Stop scanning" onPress={() => setScanning(false)} />
        </View>
      ) : <P muted>{permission && !permission.canAskAgain ? `Camera access is off for ${SCHOOL.appName}. Turn it on in Settings, or type their code.` : 'Scanning uses the camera to read their code.'}</P>)}
      <View style={[s.row, { gap: 8 }]}>
        <TextInput style={[s.input, { flex: 1 }]} placeholder="Or type their code" accessibilityLabel={`Pickup code of the person taking ${first}`} value={typed} onChangeText={setTyped}
          autoCapitalize="characters" autoCorrect={false} maxLength={16} />
        <Button label="Check" disabled={busy || typed.trim().length < 8} onPress={() => check({ how: 'code', code: typed })} />
      </View>
      <P muted>{`No code? Choose who is here, then say how you know them.`}</P>
      <PeoplePicker key={child.id} studentId={child.id} chosen={chosen?.id ?? null} onChoose={(p) => { setChosen(p); setResult(null); }} />
      {chosen && (
        <View style={{ gap: 8 }}>
          <Button label="I checked their photo ID" disabled={busy} onPress={() => check({ how: 'photo_id', personId: chosen.id })} />
          <Button kind="ghost" label={`I know ${chosen.name.split(' ')[0]}`} disabled={busy} onPress={() => check({ how: 'know', personId: chosen.id })} />
        </View>
      )}
    </View>
  );
}
