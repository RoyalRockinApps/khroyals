/**
 * A student's pickup, on their page in People & access: the office's mark that staff must check who takes them (custody, mostly),
 * and their last releases with who took them and how staff checked.
 */
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { errorText, pickupRecord, setPickupFlag, type PickupRecord } from '../api/connect';
import { releaseLine } from '../checkin/labels';
import { ask, Button, C, Card, Field, Loading, P } from '../ui';

const title = (t: string) => <Text style={{ fontSize: 13, fontWeight: '800', color: C.muted, letterSpacing: 0.5 }}>{t}</Text>;

export function PickupRecordCard({ studentId, name }: { studentId: string; name: string }) {
  const [record, setRecord] = useState<PickupRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);   // what's being typed; null: not editing
  const [all, setAll] = useState(false);
  const load = useCallback(() => pickupRecord(studentId).then((r) => { setRecord(r); setError(null); }, (e) => setError(errorText(e))), [studentId]);
  useEffect(() => { load(); }, [load]);
  const save = (text: string) => setPickupFlag(studentId, text).then(() => { setNote(null); load(); }, (e) => setError(errorText(e)));
  if (!record) return <Card>{title('PICKUP')}{error ? <P muted>{error}</P> : <Loading />}</Card>;
  const { flag, releases } = record, shown = all ? releases : releases.slice(0, 5);
  return (
    <Card>
      {title('PICKUP')}
      {note !== null ? (
        <View style={{ gap: 8 }}>
          <Field label="What should staff do?" value={note} onChangeText={setNote} multiline maxLength={300} placeholder="Only their mother. Call the office before anyone else takes them." />
          <P muted>{`Staff releasing this child see this. Parents and students never do. Until you take it off, only the office can mark ${name} as walked, drove or bus on the class roll.`}</P>
          <Button label="Save" disabled={!note.trim()} onPress={() => save(note)} />
          <Button kind="ghost" label="Cancel" onPress={() => setNote(null)} />
        </View>
      ) : flag ? (
        <View style={{ gap: 8 }}>
          <Text style={{ fontWeight: '800', color: '#B45309' }}>Staff must check who takes {name}</Text>
          <P>{flag.note}</P>
          <P muted>{`Set by ${flag.by}, ${new Date(flag.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`}</P>
          <Button kind="ghost" label="Change the note" onPress={() => setNote(flag.note)} />
          <Button kind="ghost" label="Take this off" onPress={() => ask('Take this off?', `Staff can release ${name} to anyone on the pickup list without signing off, and their teacher can mark how they went home.`, 'Take it off', () => save(''))} />
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          <P muted>{`For custody or another concern, staff can be made to check and sign off on who takes ${name}, in the car line and at check-out.`}</P>
          <Button kind="ghost" label="Make staff check who takes them" onPress={() => setNote('')} />
        </View>
      )}
      {error && <Text style={{ color: C.danger, fontWeight: '600' }}>{error}</Text>}
      <Text style={{ fontWeight: '700', color: C.ink }}>Last releases</Text>
      {releases.length === 0 && <P muted>None yet.</P>}
      {shown.map((r) => <P key={`${r.place}${r.at}`} muted>{releaseLine(r)}</P>)}
      {releases.length > shown.length && <Text accessibilityRole="button" onPress={() => setAll(true)} style={{ color: C.primary, fontWeight: '700' }}>{`Show all ${releases.length}`}</Text>}
    </Card>
  );
}
