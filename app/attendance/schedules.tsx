/**
 * Student schedules (Classes → Student schedules), for teachers, staff and the office: where each student should be,
 * when and with whom. Every student by name (search), each opening their week (app/attendance/schedule.tsx): their
 * classes' meeting times and the blocks of their own the office keeps (speech, lunch, reading help). The office
 * (people.family or checkin.manage, in a verified session) loads a spreadsheet saved as CSV: the app reads it on the
 * device (src/schedule/scheduleFile.ts), and the school's server says which student each row is (previewSchedules). Every
 * student is listed with what the file replaces, those who share a name first, next to the rows it can't use and why. On
 * Load each of those students gets exactly the file's rows, by their id, and nobody else's schedule changes. Hall Pass shows the same schedule when picking a student and who they're going to.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, RefreshControl, ScrollView, Text, View } from 'react-native';
import { Stack, router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  errorText, importSchedules, isSchoolStaff, live, me as currentPerson, myAccess, previewSchedules, session, studentSchedulesList,
  type Access, type Person, type ScheduleImportResult, type SchedulePreview, type ScheduleStudent,
} from '../../src/api/connect';
import { clock } from '../../src/absences/labels';
import { gradeLabel } from '../../src/comms/grades';
import { VerifyCard } from '../../src/comms/MfaGate';
import { needsCodeFor } from '../../src/comms/mfa';
import { Heading } from '../../src/hub';
import { pickScheduleFile } from '../../src/schedule/pickScheduleFile';
import { matchedRows, previewOrder, readScheduleFile, rowsToLoad, type ScheduleFile } from '../../src/schedule/scheduleFile';
import { daysLabel } from '../../src/schedule/week';
import { Button, C, Card, H, Input, Loading, P, s } from '../../src/ui';

const PERMS = ['people.family', 'checkin.manage'];
const AMBER = '#B45309';

export default function StudentSchedules() {
  const [me, setMe] = useState<Person | null | undefined>(undefined);
  const [access, setAccess] = useState<Access | null>(null);
  const [list, setList] = useState<ScheduleStudent[] | null>(null);
  const [find, setFind] = useState('');
  const [file, setFile] = useState<(ScheduleFile & { name: string }) | null>(null);
  const [preview, setPreview] = useState<SchedulePreview | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const turn = useRef(0);   // a preview for a file that was put away is dropped
  const [result, setResult] = useState<ScheduleImportResult | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    const p = live ? await session().catch(() => null) : currentPerson();
    setMe(p);
    if (!isSchoolStaff(p)) return;
    const [a, l] = await Promise.all([myAccess().catch(() => null), studentSchedulesList().catch((e) => { Alert.alert('Student schedules', errorText(e)); return []; })]);
    setAccess(a); setList(l);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    return (list ?? []).filter((x) => !q || x.name.toLowerCase().includes(q));
  }, [list, find]);

  const header = <Stack.Screen options={{ title: 'Student schedules' }} />;
  if (me === undefined) return <>{header}<Loading /></>;
  if (!isSchoolStaff(me)) return <View style={[s.screen, s.pad]}>{header}<Card><P>Student schedules are for teachers and staff.</P></Card></View>;
  if (!list) return <>{header}<Loading /></>;

  const office = PERMS.some((x) => access?.permissions.includes(x)) || !live;
  const needsCode = !office && PERMS.some((x) => needsCodeFor(access, x));
  const check = async (f: ScheduleFile) => {
    const mine = ++turn.current;
    setPreview(null); setTrouble(null);
    const { rows } = rowsToLoad(f);
    if (f.missing.length || !rows.length) return;
    try { const p = await previewSchedules(rows); if (mine === turn.current) setPreview(p); }
    catch (e) { if (mine === turn.current) setTrouble(errorText(e)); }
  };
  const putAway = () => { turn.current++; setFile(null); setPreview(null); setTrouble(null); };
  const choose = async () => {
    try {
      const f = await pickScheduleFile();
      if (!f) return;
      const read = readScheduleFile(f.name, f.text);
      setFile({ ...read, name: f.name }); setResult(null); check(read);
    } catch (e) { Alert.alert('Student schedules', errorText(e)); }
  };
  const loadFile = async () => {
    if (!file || !preview) return;
    setLoading(true);
    try { setResult(await importSchedules(matchedRows(rowsToLoad(file).rows, preview))); putAway(); load(); }
    catch (e) { Alert.alert('Student schedules', errorText(e)); }
    finally { setLoading(false); }
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
      {header}
      <P muted>Where each student should be, when and with whom: their classes, and times of their own like speech, lunch or reading help.</P>

      {needsCode && <VerifyCard why="The office loads students’ schedules here." onVerified={load} />}
      {office && !file && (
        <Card style={{ gap: 8 }}>
          <View style={s.row}>
            <Ionicons name="document-text-outline" size={22} color={C.primary} />
            <H>Load schedules from a file</H>
          </View>
          <P muted>A spreadsheet saved as CSV, a row for each time a student is somewhere, with these column headers:</P>
          <Text style={{ fontFamily: 'Courier', color: C.ink, fontSize: 13 }}>Student, Grade, Days, Start, End, What, Where, With</Text>
          <P muted>Days like “MWF”, “Tue/Thu” or “Every day”; times like “1:00 PM”; With is a teacher’s name or email. If two students share a name, add a Birthday column. You’ll see who each row is before anything changes.</P>
          <Button label="Choose a file" onPress={choose} />
        </Card>
      )}
      {file && <FilePreview file={file} preview={preview} trouble={trouble} loading={loading} onLoad={loadFile} onRetry={() => check(file)} onCancel={putAway} />}
      {result && (
        <Card style={{ gap: 6 }}>
          <View style={s.row}>
            <Ionicons name="checkmark-circle" size={22} color="#15803D" />
            <H>Loaded {result.blocks} {result.blocks === 1 ? 'time' : 'times'} for {result.students} {result.students === 1 ? 'student' : 'students'}</H>
          </View>
          {result.missed.length > 0 && <P muted>{result.missed.length} {result.missed.length === 1 ? 'row wasn’t' : 'rows weren’t'} loaded:</P>}
          {result.missed.slice(0, 30).map((m) => (
            <Text key={`${m.line}`} style={{ color: AMBER }}>Row {m.line}{m.student ? ` (${m.student})` : ''}: {m.reason}</Text>
          ))}
          <Text accessibilityRole="button" style={{ color: C.primary, fontWeight: '700' }} onPress={() => setResult(null)}>Done</Text>
        </Card>
      )}

      <Heading text={`Students · ${list.length}`} />
      <Input value={find} onChangeText={setFind} placeholder="Find a student" autoCorrect={false} />
      {shown.slice(0, 200).map((x) => (
        <Card key={x.id} onPress={() => router.push({ pathname: '/attendance/schedule', params: { student: x.id } })} style={{ gap: 2 }}>
          <View style={s.row}>
            <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: C.ink }}>{x.name}</Text>
            {x.grade != null && <Text style={{ color: C.muted }}>{gradeLabel(x.grade)}</Text>}
            <Ionicons name="chevron-forward" size={18} color={C.muted} />
          </View>
          {x.blocks > 0 && <Text style={{ color: C.muted }}>Classes and {x.blocks} {x.blocks === 1 ? 'time' : 'times'} of their own</Text>}
        </Card>
      ))}
      {shown.length === 0 && <P muted>{find ? 'No student by that name.' : 'No students yet.'}</P>}
    </ScrollView>
  );
}

/** What loading a picked file will do: every student it matched and what it replaces, and the rows left out. */
function FilePreview({ file, preview, trouble, loading, onLoad, onRetry, onCancel }: {
  file: ScheduleFile & { name: string }; preview: SchedulePreview | null; trouble: string | null; loading: boolean;
  onLoad: () => void; onRetry: () => void; onCancel: () => void;
}) {
  const ok = rowsToLoad(file);
  const out = [
    ...file.rows.flatMap((r) => (r.problem ? [{ line: r.line, student: r.student, reason: r.problem }] : [])), ...(preview?.missed ?? []),
  ].sort((a, b) => a.line - b.line);
  const students = preview ? previewOrder(preview.students) : [];
  const replaced = students.filter((x) => x.before.length > 0).length;
  const times = students.reduce((n, x) => n + x.lines.length, 0);
  return (
    <Card style={{ gap: 8 }}>
      <H>{file.name}</H>
      {file.missing.length > 0 ? (
        <P>This file needs a header row with these columns: {file.missing.join(', ')}. Add them in the first row and save it as CSV again.</P>
      ) : trouble ? (
        <><Text style={{ color: C.danger }}>Couldn’t check the file: {trouble}</Text><Button kind="ghost" label="Try again" onPress={onRetry} /></>
      ) : preview ? (
        <P>{times} {times === 1 ? 'time' : 'times'} for {students.length} {students.length === 1 ? 'student' : 'students'}.{' '}
          {replaced ? `${replaced} of them already ${replaced === 1 ? 'has' : 'have'} times of their own, which this file replaces.` : 'None of them has times of their own yet.'}</P>
      ) : ok.rows.length > 0 ? <><P muted>Finding each student…</P><Loading /></> : null}
      {out.length > 0 && <Text style={{ fontWeight: '700', color: AMBER }}>{out.length} {out.length === 1 ? 'row is' : 'rows are'} left out:</Text>}
      {out.slice(0, 20).map((r) => <Text key={r.line} style={{ color: AMBER }}>Row {r.line}{r.student ? ` (${r.student})` : ''}: {r.reason}</Text>)}
      {out.length > 20 && <Text style={{ color: C.muted }}>…and {out.length - 20} more.</Text>}
      {students.map((x) => (
        <View key={x.id} style={{ borderTopWidth: 1, borderTopColor: C.line, paddingTop: 8, gap: 2 }}>
          <View style={s.row}>
            <Text style={{ flex: 1, fontWeight: '700', color: C.ink }}>{x.name}</Text>
            <Text style={{ color: C.muted }}>{x.grade != null ? gradeLabel(x.grade) : 'No grade'}</Text>
          </View>
          <Text style={{ color: C.muted }}>{x.lines.length} {x.lines.length === 1 ? 'time' : 'times'} (row{x.lines.length === 1 ? '' : 's'} {x.lines.join(', ')})</Text>
          {x.sameName && <Text style={{ color: AMBER, fontWeight: '700' }}>Another student here has this name. Check that this is the right one.</Text>}
          {x.before.length > 0 && (
            <Text style={{ color: AMBER }}>Replaces {x.before.map((b) => `${b.title} (${daysLabel(b.weekdays)}, ${clock(b.start)}–${clock(b.end)})`).join('; ')}</Text>
          )}
        </View>
      ))}
      <View style={[s.row, { justifyContent: 'flex-end' }]}>
        <Button kind="ghost" label="Cancel" onPress={onCancel} />
        {students.length > 0 && (
          <Button label={loading ? 'Loading…' : `Load ${students.length} ${students.length === 1 ? 'student' : 'students'}`} disabled={loading} onPress={onLoad} />
        )}
      </View>
    </Card>
  );
}
