/**
 * Counseling tools (College & Career → the gear; the Admin portal's tools in other apps; college.manage holders, such as
 * the College counselor role, in an authenticator-verified session). Students: every 9th–12th grader's progress (this
 * year's checklist, steps left from earlier years, scholarships applied for and won, transcripts waiting), by grade or
 * the ones behind, with a name search; each opens their plan. Aid: scholarships and grants, each for some grades or the
 * students picked, telling them and their parents when saved with "Tell them now", and who applied or won. Requests:
 * transcript requests, waiting ones first (soonest needed), each marked sent with an optional note (the student and their
 * parents are told). Dates: the tests (with registration deadlines) and college events. The gear: each grade's checklist
 * (app/college/checklist.tsx).
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  collegeDates, collegeOpportunitiesAll, collegeProgress, deleteCollegeDate, deleteCollegeOpportunity, errorText, live,
  markTranscriptSent, saveCollegeDate, saveCollegeOpportunity, transcriptRequestsAll, type CollegeDate, type CollegeDateKind,
  type CollegeProgress, type CounselorOpportunity, type OpportunityKind, type OpportunityMark, type TranscriptRequest,
} from '../../src/api/connect';
import { PAST_STYLE, PastToggle, usePastToggle } from '../../src/calendar/PastToggle';
import { schoolToday } from '../../src/calendar/past';
import { DateCard, MarkChip, OpportunityCard, ProgressRow, RequestCard } from '../../src/college/parts';
import {
  GRADES, KIND_LABEL, OPPORTUNITY_LABEL, audienceLabel, filterProgress, marksLine, splitByDeadline, splitDates, type ProgressFilter,
} from '../../src/college/lists';
import { MfaGate } from '../../src/comms/MfaGate';
import { DateField } from '../../src/forms/DateTimeField';
import { Band, BandTabs, Heading, Stat, Stats } from '../../src/hub';
import { manageHeader } from '../../src/ManageButton';
import { NAVY } from '../../src/sports/ui';
import { Button, C, Card, Field, H, Loading, P, PLACEHOLDER, ask, s } from '../../src/ui';

type Tab = 'students' | 'aid' | 'requests' | 'dates';
const TABS: [Tab, string][] = [['students', 'Students'], ['aid', 'Aid'], ['requests', 'Requests'], ['dates', 'Dates']];
const FILTERS: [ProgressFilter, string][] = [['all', 'All'], [9, '9th'], [10, '10th'], [11, '11th'], [12, '12th'], ['behind', 'Behind']];
const oops = (e: unknown) => Alert.alert('College counseling', errorText(e));
const box = { minHeight: 70, fontSize: 16, color: C.ink, backgroundColor: C.bg, borderRadius: 12, borderWidth: 1, borderColor: C.outline, padding: 12,
  textAlignVertical: 'top' } as const;

export default function Counsel() {
  return (
    <>
      <Stack.Screen options={{ title: 'College counseling', headerRight: manageHeader('College counseling', [
        { icon: 'list-outline', label: 'Checklist', sub: 'Each grade\'s steps', href: '/college/checklist' },
      ]) }} />
      {live ? <MfaGate>{() => <Tools />}</MfaGate> : <Tools />}
    </>
  );
}

type Data = { requests: TranscriptRequest[]; progress: CollegeProgress[]; aid: CounselorOpportunity[]; dates: CollegeDate[] };
type AidForm = {
  id: string | null; kind: OpportunityKind; title: string; amount: string; deadline: string; link: string; details: string;
  who: 'grades' | 'students'; grades: number[]; students: string[]; tell: boolean; marks: OpportunityMark[];
};

/** A pill that's on or off (a kind, a grade, a filter). */
function Pill({ label, on, onPress, flex }: { label: string; on: boolean; onPress: () => void; flex?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }}
      style={{ flex: flex ? 1 : undefined, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12,
        backgroundColor: on ? NAVY : C.bg, borderWidth: 1, borderColor: C.outline }}>
      <Text style={{ fontWeight: '800', color: on ? '#fff' : C.ink }}>{label}</Text>
    </Pressable>
  );
}

/** A row with a check box: a student to pick, "Tell them now". */
function CheckRow({ label, sub, on, onPress }: { label: string; sub?: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={[s.row, { gap: 10, paddingVertical: 6 }]}>
      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={NAVY} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '700', color: C.ink }}>{label}</Text>
        {!!sub && <Text style={{ color: C.muted }}>{sub}</Text>}
      </View>
    </Pressable>
  );
}

function Tools() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.some(([k]) => k === params.tab) ? params.tab as Tab : 'students');
  // Old links to the Checklist tab open its own screen.
  useEffect(() => { if (params.tab === 'checklist') router.replace('/college/checklist'); }, [params.tab]);
  const [data, setData] = useState<Data | null>(null);
  const [filter, setFilter] = useState<ProgressFilter>('all');
  const [query, setQuery] = useState('');
  const [sending, setSending] = useState<{ id: string; note: string } | null>(null);
  const [aidForm, setAidForm] = useState<AidForm | null>(null);
  const [pick, setPick] = useState('');
  const [dateForm, setDateForm] = useState<(Omit<CollegeDate, 'id'> & { id: string | null }) | null>(null);
  const [busy, setBusy] = useState(false);
  const past = usePastToggle();
  const pastAid = usePastToggle();
  const load = useCallback(async () => {
    try {
      const [requests, progress, aid, dates] = await Promise.all([transcriptRequestsAll(), collegeProgress(), collegeOpportunitiesAll(), collegeDates()]);
      setData({ requests, progress, aid, dates });
    } catch (e) { oops(e); setData((d) => d ?? { requests: [], progress: [], aid: [], dates: [] }); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!data) return <Loading />;

  const today = schoolToday();
  const waiting = data.requests.filter((r) => r.status === 'requested');
  const handled = data.requests.filter((r) => r.status !== 'requested');
  const behind = data.progress.filter((p) => p.behind > 0).length;
  const shown = filterProgress(data.progress, filter, query);
  const aid = splitByDeadline(data.aid, today);
  const { ahead, past: gone } = splitDates(data.dates, today);
  const run = (p: Promise<unknown>, after?: () => void) => { setBusy(true); p.then(() => { after?.(); load(); }).catch(oops).finally(() => setBusy(false)); };
  const setA = (p: Partial<AidForm>) => setAidForm((f) => (f ? { ...f, ...p } : f));
  const setD = (p: Partial<NonNullable<typeof dateForm>>) => setDateForm((f) => (f ? { ...f, ...p } : f));

  const openAid = (o: CounselorOpportunity | null) => {
    setPick('');
    setAidForm(o
      ? { id: o.id, kind: o.kind, title: o.title, amount: o.amount, deadline: o.deadline, link: o.link ?? '', details: o.details,
        who: o.forStudents ? 'students' : 'grades', grades: o.forStudents ? [...GRADES] : o.grades, students: o.students.map((x) => x.id), tell: false, marks: o.marks }
      : { id: null, kind: 'scholarship', title: '', amount: '', deadline: '', link: '', details: '', who: 'grades', grades: [...GRADES], students: [], tell: true, marks: [] });
  };
  const reach = aidForm
    ? aidForm.who === 'students' ? aidForm.students.length : data.progress.filter((p) => aidForm.grades.includes(p.grade)).length
    : 0;
  const aidReady = !!aidForm && !!aidForm.title.trim() && !!aidForm.deadline
    && (aidForm.who === 'students' ? aidForm.students.length > 0 : aidForm.grades.length > 0);
  const saveAid = () => {
    if (!aidForm) return;
    run(saveCollegeOpportunity({
      id: aidForm.id, kind: aidForm.kind, title: aidForm.title, amount: aidForm.amount, deadline: aidForm.deadline, link: aidForm.link.trim() || null,
      details: aidForm.details, grades: aidForm.who === 'grades' ? aidForm.grades : [], students: aidForm.who === 'students' ? aidForm.students : [],
      tell: aidForm.tell,
    }), () => setAidForm(null));
  };
  const nameOf = (id: string) => data.progress.find((p) => p.id === id);
  const matches = aidForm && pick.trim() ? filterProgress(data.progress, 'all', pick).filter((p) => !aidForm.students.includes(p.id)).slice(0, 8) : [];

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Band>
        <Stats>
          <Stat n={behind} label="Behind on earlier years" alert={behind > 0} />
          <Stat n={aid.open.length} label="Scholarships open" />
          <Stat n={waiting.length} label="Transcripts waiting" alert={waiting.length > 0} />
        </Stats>
        <BandTabs tabs={TABS} value={tab} onChange={setTab} />
      </Band>

      {tab === 'students' && (
        <>
          <P muted>Each student's checklist this year, steps left from earlier years, and the scholarships they applied for. Tap one to open their plan.</P>
          <Field label="Find a student" placeholder="Name" value={query} onChangeText={setQuery} autoCorrect={false} />
          <View style={[s.row, { gap: 6, flexWrap: 'wrap' }]}>
            {FILTERS.map(([k, label]) => (
              <Pill key={String(k)} label={k === 'behind' ? `${label} (${behind})` : label} on={filter === k} onPress={() => setFilter(k)} />
            ))}
          </View>
          {data.progress.length === 0 && <Card><P muted>No 9th to 12th graders yet.</P></Card>}
          {data.progress.length > 0 && shown.length === 0 && <Card><P muted>No students match.</P></Card>}
          {shown.map((p) => <ProgressRow key={p.id} p={p} onPress={() => router.push({ pathname: '/college', params: { student: p.id } })} />)}
        </>
      )}

      {tab === 'aid' && (
        <>
          {!aidForm && <Button label="+ Add a scholarship or grant" onPress={() => openAid(null)} />}
          {aidForm && (
            <Card style={{ gap: 10, borderColor: NAVY, borderWidth: 2 }}>
              <H>{aidForm.id ? 'Change' : 'New'} {OPPORTUNITY_LABEL[aidForm.kind].toLowerCase()}</H>
              <View style={[s.row, { gap: 6 }]}>
                {(Object.keys(OPPORTUNITY_LABEL) as OpportunityKind[]).map((k) => (
                  <Pill key={k} label={OPPORTUNITY_LABEL[k]} on={aidForm.kind === k} onPress={() => setA({ kind: k })} flex />
                ))}
              </View>
              <Field label="Name" placeholder={aidForm.kind === 'grant' ? 'State Opportunity Grant' : 'Rotary Club Scholarship'}
                value={aidForm.title} onChangeText={(title) => setA({ title })} maxLength={120} />
              <Field label="Amount (optional)" placeholder="$1,000" value={aidForm.amount} onChangeText={(amount) => setA({ amount })} maxLength={60} />
              <DateField label="Deadline" value={aidForm.deadline} onChange={(deadline) => setA({ deadline })} min={aidForm.id ? undefined : today} />

              <Text style={{ fontWeight: '700', color: C.ink }}>Who it's for</Text>
              <View style={[s.row, { gap: 6 }]}>
                <Pill label="Grades" on={aidForm.who === 'grades'} onPress={() => setA({ who: 'grades' })} flex />
                <Pill label="Students I pick" on={aidForm.who === 'students'} onPress={() => setA({ who: 'students' })} flex />
              </View>
              {aidForm.who === 'grades' && (
                <View style={[s.row, { gap: 6 }]}>
                  {GRADES.map((g) => (
                    <Pill key={g} label={`${g}th`} on={aidForm.grades.includes(g)} flex
                      onPress={() => setA({ grades: aidForm.grades.includes(g) ? aidForm.grades.filter((x) => x !== g) : [...aidForm.grades, g].sort((a, b) => a - b) })} />
                  ))}
                </View>
              )}
              {aidForm.who === 'students' && (
                <View style={{ gap: 4 }}>
                  {aidForm.students.map((id) => (
                    <CheckRow key={id} on label={nameOf(id)?.name ?? 'A student'} sub={nameOf(id) ? `${nameOf(id)!.grade}th grade` : undefined}
                      onPress={() => setA({ students: aidForm.students.filter((x) => x !== id) })} />
                  ))}
                  <Field label="Add a student" placeholder="Name" value={pick} onChangeText={setPick} autoCorrect={false} />
                  {matches.map((p) => (
                    <CheckRow key={p.id} on={false} label={p.name} sub={`${p.grade}th grade`}
                      onPress={() => { setA({ students: [...aidForm.students, p.id] }); setPick(''); }} />
                  ))}
                  {!!pick.trim() && matches.length === 0 && <P muted>No 9th to 12th grader by that name.</P>}
                </View>
              )}

              <Field label="Link (optional)" placeholder="https://" value={aidForm.link} onChangeText={(link) => setA({ link })} autoCapitalize="none" maxLength={500} />
              <Text style={{ fontWeight: '700', color: C.ink }}>What it's for and how to apply (optional)</Text>
              <TextInput value={aidForm.details} onChangeText={(details) => setA({ details })} multiline maxLength={1000} style={box}
                accessibilityLabel="What it's for and how to apply" placeholder="For a senior planning to study education. A one-page essay." placeholderTextColor={PLACEHOLDER} />
              <CheckRow label="Tell them now" on={aidForm.tell} onPress={() => setA({ tell: !aidForm.tell })}
                sub={`Notifies the ${reach === 1 ? 'student' : `${reach} students`} it's for and their parents`} />
              <Button label={busy ? 'Saving…' : 'Save'} disabled={busy || !aidReady} onPress={saveAid} />
              {aidForm.id && <Button label="Remove it" kind="ghost"
                onPress={() => ask('Remove this?', `${aidForm.title} leaves every student's list, with what they marked.`, 'Remove',
                  () => run(deleteCollegeOpportunity(aidForm.id!), () => setAidForm(null)))} />}
              <Button label="Cancel" kind="ghost" onPress={() => setAidForm(null)} />
              {aidForm.marks.length > 0 && (
                <View style={{ gap: 4 }}>
                  <Heading text={`Who applied (${aidForm.marks.length})`} />
                  {aidForm.marks.map((m) => (
                    <View key={m.studentId} style={[s.row, { gap: 8, paddingVertical: 4 }]}>
                      <Text style={{ flex: 1, fontWeight: '700', color: C.ink }}>{m.name}{m.grade ? ` · ${m.grade}th` : ''}</Text>
                      <MarkChip status={m.status} />
                    </View>
                  ))}
                </View>
              )}
            </Card>
          )}
          {!aidForm && aid.open.length === 0 && <Card><P muted>No scholarships or grants open. Add one, and the students it's for see it in College & Career.</P></Card>}
          {aid.open.map((o) => <OpportunityCard key={o.id} o={o} today={today} sub={`${audienceLabel(o)} · ${marksLine(o.marks)}`} onPress={() => openAid(o)} />)}
          <PastToggle count={aid.closed.length} shown={pastAid.shown} onToggle={pastAid.toggle} noun="closed ones" />
          {pastAid.shown && aid.closed.map((o) => (
            <View key={o.id} style={PAST_STYLE}>
              <OpportunityCard o={o} today={today} sub={`${audienceLabel(o)} · ${marksLine(o.marks)}`} onPress={() => openAid(o)} />
            </View>
          ))}
        </>
      )}

      {tab === 'requests' && (
        <>
          <Heading text={`WAITING (${waiting.length})`} />
          {waiting.length === 0 && <Card><P muted>No transcript requests waiting.</P></Card>}
          {waiting.map((r) => (
            <RequestCard key={r.id} r={r}>
              {sending?.id === r.id ? (
                <View style={{ gap: 8 }}>
                  <TextInput value={sending.note} onChangeText={(note) => setSending({ id: r.id, note })} multiline maxLength={500} style={box}
                    accessibilityLabel="Note for the student" placeholder="Sent through Parchment on Nov 18." placeholderTextColor={PLACEHOLDER} />
                  <Button label={busy ? 'Saving…' : 'Mark sent and tell them'} disabled={busy}
                    onPress={() => run(markTranscriptSent(r.id, sending.note), () => setSending(null))} />
                  <Button label="Cancel" kind="ghost" onPress={() => setSending(null)} />
                </View>
              ) : <Button label="Mark sent" onPress={() => setSending({ id: r.id, note: '' })} />}
            </RequestCard>
          ))}
          {handled.length > 0 && <Heading text="THE LAST 60 DAYS" />}
          {handled.map((r) => <RequestCard key={r.id} r={r} />)}
        </>
      )}

      {tab === 'dates' && (
        <>
          {!dateForm && <Button label="+ Add a test or event"
            onPress={() => setDateForm({ id: null, kind: 'test', title: '', day: today, registerBy: null, link: '', details: '' })} />}
          {dateForm && (
            <Card style={{ gap: 10, borderColor: NAVY, borderWidth: 2 }}>
              <H>{dateForm.id ? 'Change' : 'New'} {(KIND_LABEL[dateForm.kind] ?? 'date').toLowerCase()}</H>
              <View style={[s.row, { gap: 6 }]}>
                {(Object.keys(KIND_LABEL) as CollegeDateKind[]).map((k) => (
                  <Pill key={k} label={KIND_LABEL[k]} on={dateForm.kind === k} flex
                    onPress={() => setD({ kind: k, registerBy: k === 'test' ? dateForm.registerBy : null })} />
                ))}
              </View>
              <Field label="Name" placeholder={dateForm.kind === 'test' ? 'ACT' : 'College Fair'}
                value={dateForm.title} onChangeText={(title) => setD({ title })} maxLength={120} />
              <DateField label="Day" value={dateForm.day} onChange={(day) => setD({ day })} />
              {dateForm.kind === 'test' && <DateField label="Register by (optional)" value={dateForm.registerBy ?? ''} onChange={(d) => setD({ registerBy: d || null })} optional />}
              <Field label="Link (optional)" placeholder="https://" value={dateForm.link ?? ''} onChangeText={(link) => setD({ link })} autoCapitalize="none" maxLength={500} />
              <Text style={{ fontWeight: '700', color: C.ink }}>Details (optional)</Text>
              <TextInput value={dateForm.details} onChangeText={(details) => setD({ details })} multiline maxLength={1000} style={box} accessibilityLabel="Details" />
              <Button label={busy ? 'Saving…' : 'Save'} disabled={busy || !dateForm.title.trim() || !dateForm.day}
                onPress={() => run(saveCollegeDate({ ...dateForm, link: dateForm.link?.trim() || null }), () => setDateForm(null))} />
              {dateForm.id && <Button label="Remove it" kind="ghost"
                onPress={() => ask('Remove this date?', dateForm.title, 'Remove', () => run(deleteCollegeDate(dateForm.id!), () => setDateForm(null)))} />}
              <Button label="Cancel" kind="ghost" onPress={() => setDateForm(null)} />
            </Card>
          )}
          {ahead.map((d) => <DateCard key={d.id} d={d} today={today} onPress={() => setDateForm({ ...d, link: d.link ?? '' })} />)}
          <PastToggle count={gone.length} shown={past.shown} onToggle={past.toggle} noun="dates" />
          {past.shown && gone.map((d) => <View key={d.id} style={PAST_STYLE}><DateCard d={d} today={today} onPress={() => setDateForm({ ...d, link: d.link ?? '' })} /></View>)}
        </>
      )}

    </ScrollView>
  );
}
