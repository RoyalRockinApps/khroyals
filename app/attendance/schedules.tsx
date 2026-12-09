/**
 * Student schedules (Classes → Student schedules), for teachers, staff and the office: where each student should be,
 * when and with whom. Every student by name (search), each opening their week (app/attendance/schedule.tsx): their
 * classes' meeting times and the blocks of their own the office keeps (speech, lunch, reading help). The office
 * (people.family or checkin.manage, in a verified session) loads a spreadsheet saved as CSV: the app reads it on the
 * device (src/schedule/scheduleFile.ts), shows how many rows and students it found and the rows it can't read, and on
 * Load each student in the file gets exactly its rows (their blocks before are replaced). Rows whose student isn't found
 * come back with the reason. Hall Pass shows the same schedule when picking a student and who they're going to.
 */
import { useCallback, useMemo, useState } from 'react';
import { Alert, RefreshControl, ScrollView, Text, View } from 'react-native';
import { Stack, router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  errorText, importSchedules, isSchoolStaff, live, me as currentPerson, myAccess, session, studentSchedulesList,
  type Access, type Person, type ScheduleImportResult, type ScheduleStudent,
} from '../../src/api/connect';
import { gradeLabel } from '../../src/comms/grades';
import { VerifyCard } from '../../src/comms/MfaGate';
import { needsCodeFor } from '../../src/comms/mfa';
import { Heading } from '../../src/hub';
import { pickScheduleFile } from '../../src/schedule/pickScheduleFile';
import { readScheduleFile, rowsToLoad, type ScheduleFile } from '../../src/schedule/scheduleFile';
import { Button, C, Card, H, Input, Loading, P, s } from '../../src/ui';

const PERMS = ['people.family', 'checkin.manage'];
const AMBER = '#B45309';

export default function StudentSchedules() {
  const [me, setMe] = useState<Person | null | undefined>(undefined);
  const [access, setAccess] = useState<Access | null>(null);
  const [list, setList] = useState<ScheduleStudent[] | null>(null);
  const [find, setFind] = useState('');
  const [file, setFile] = useState<(ScheduleFile & { name: string }) | null>(null);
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
  const choose = async () => {
    try {
      const f = await pickScheduleFile();
      if (f) { setFile({ ...readScheduleFile(f.name, f.text), name: f.name }); setResult(null); }
    } catch (e) { Alert.alert('Student schedules', errorText(e)); }
  };
  const loadFile = async () => {
    if (!file) return;
    setLoading(true);
    try { setResult(await importSchedules(rowsToLoad(file).rows)); setFile(null); load(); }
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
          <P muted>Days like “MWF”, “Tue/Thu” or “Every day”; times like “1:00 PM”; With is a teacher’s name or email. Each student in the file gets exactly its rows.</P>
          <Button label="Choose a file" onPress={choose} />
        </Card>
      )}
      {file && <FilePreview file={file} loading={loading} onLoad={loadFile} onCancel={() => setFile(null)} />}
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
          <Text style={{ color: C.primary, fontWeight: '700' }} onPress={() => setResult(null)}>Done</Text>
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

/** What a picked file holds before it's loaded: its rows and students, and the rows it can't read. */
function FilePreview({ file, loading, onLoad, onCancel }: { file: ScheduleFile & { name: string }; loading: boolean; onLoad: () => void; onCancel: () => void }) {
  const ok = rowsToLoad(file);
  const bad = file.rows.filter((r) => r.problem);
  return (
    <Card style={{ gap: 8 }}>
      <H>{file.name}</H>
      {file.missing.length > 0 ? (
        <P>This file needs a header row with these columns: {file.missing.join(', ')}. Add them in the first row and save it as CSV again.</P>
      ) : (
        <P>{ok.rows.length} {ok.rows.length === 1 ? 'row' : 'rows'} for {ok.students} {ok.students === 1 ? 'student' : 'students'}. Their schedules before are replaced by these.</P>
      )}
      {bad.length > 0 && <P muted>{bad.length} {bad.length === 1 ? 'row is' : 'rows are'} left out:</P>}
      {bad.slice(0, 20).map((r) => <Text key={r.line} style={{ color: AMBER }}>Row {r.line}{r.student ? ` (${r.student})` : ''}: {r.problem}</Text>)}
      {bad.length > 20 && <Text style={{ color: C.muted }}>…and {bad.length - 20} more.</Text>}
      <View style={[s.row, { justifyContent: 'flex-end' }]}>
        <Button kind="ghost" label="Cancel" onPress={onCancel} />
        {file.missing.length === 0 && ok.rows.length > 0 && <Button label={loading ? 'Loading…' : 'Load'} disabled={loading} onPress={onLoad} />}
      </View>
    </Card>
  );
}
