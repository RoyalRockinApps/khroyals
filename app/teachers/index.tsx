/**
 * Ask the Teacher. A student sees each teacher of their classes and writes to them. A parent sees each of their
 * children's teachers and writes to them about that child (`?family=1` conversations: the child's parents and the
 * teacher; the child isn't in them), and reads their children's own conversations. A teacher switches between their
 * students' conversations and their students' parents', and can start either. Admins with Student messages read all
 * of them, kept apart from their own and folded away. A teacher's tabs read top to bottom: write to someone new (a
 * searchable list), their conversations, then Help sessions. Staff who are parents get both sides (`?show=students|parents|children`; `?child=` narrows a parent's view
 * to one child, from the Student app). Students and teachers also find Help sessions here (app/teachers/help.tsx).
 */
import { useCallback, useState } from 'react';
import { FlatList, Pressable, ScrollView, Text, View } from 'react-native';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  familyContacts, familyConversations, isFamily, isSchoolStaff, live, myClassStudents, myTeachers, parentNoteTeachers, session,
  subscribeTeacherMessages, teacherConversations,
  type ChildTeachers, type ClassStudent, type FamilyContact, type FamilyConversation, type Person, type TeacherContact, type TeacherConversation,
} from '../../src/api/connect';
import { gradeLabel } from '../../src/comms/grades';
import { SCHOOL } from '../../src/school';
import { SectionTitle } from '../../src/volunteer/parts';
import { Button, C, Card, Field, H, Loading, P, s } from '../../src/ui';

type View_ = 'students' | 'parents' | 'children';
type Data = {
  me: Person | null; teachers: TeacherContact[]; conversations: TeacherConversation[]; students: ClassStudent[];
  families: FamilyConversation[]; contacts: FamilyContact[]; kids: ChildTeachers[];
};

export default function AskTheTeacher() {
  const { child, show } = useLocalSearchParams<{ child?: string; show?: string }>();
  const [data, setData] = useState<Data | null>(null);
  const [picked, setPicked] = useState<View_ | null>(null);

  const load = useCallback(async () => {
    const me = live ? await session().catch(() => null) : null;
    const ok = !!me && !me.pending && !isFamily(me);
    const student = ok && me.schoolRole === 'student';
    const staff = ok && isSchoolStaff(me);
    const [teachers, conversations, students, families, contacts, kids] = await Promise.all([
      student ? myTeachers() : [],
      ok && !student ? teacherConversations() : [],
      staff ? myClassStudents() : [],
      ok && !student ? familyConversations() : [],
      staff ? familyContacts() : [],
      ok && !student ? parentNoteTeachers() : [],
    ]).catch(() => [[], [], [], [], [], []] as const);
    setData({ me, teachers: [...teachers], conversations: [...conversations], students: [...students], families: [...families],
      contacts: [...contacts], kids: [...kids] });
  }, []);
  useFocusEffect(useCallback(() => { load(); return subscribeTeacherMessages(load); }, [load]));

  const header = <Stack.Screen options={{ title: 'Ask the Teacher' }} />;
  const box = (body: React.ReactNode) => <View style={[s.screen, s.pad]}>{header}{body}</View>;
  if (!live) return box(<Card><H>Ask the Teacher needs the school server</H><P muted>This build is running on demo data.</P></Card>);
  if (!data) return <>{header}<Loading /></>;
  const { me } = data;
  if (!me) return box(
    <Card>
      <H>Sign in to message teachers</H>
      <P muted>Students and parents write to the teachers of their classes here.</P>
      <Button label="Sign in" onPress={() => router.navigate('/connect')} />
    </Card>,
  );
  if (me.pending || isFamily(me)) return box(<Card><H>For students, parents and teachers</H><P muted>Ask the Teacher is for students, their teachers and parents.</P></Card>);

  // A student: their teachers, with or without a conversation yet.
  if (me.schoolRole === 'student') return (
    <FlatList style={s.screen} contentContainerStyle={s.pad} data={data.teachers} keyExtractor={(t) => t.teacherId}
      ListHeaderComponent={<>{header}<HelpLink sub="Extra help your teachers offer; book a spot" /><P muted>Message the teachers of your classes. Your parents can read these conversations too.</P></>}
      ListEmptyComponent={<Card><P muted>Your teachers show up here once the school adds you to your classes.</P></Card>}
      renderItem={({ item: t }) => (
        <Row title={t.teacherName} sub={t.classes} last={t.lastBody} at={t.lastMessageAt} unread={t.unread}
          onPress={() => router.push(t.threadId ? `/teachers/${t.threadId}` : { pathname: '/teachers/[id]', params: { id: 'new', student: me.id, teacher: t.teacherId } })} />
      )} />
  );

  // Everyone else: the sides they have. Teachers (and reviewers) get their students' and their parents'; parents their
  // children's teachers.
  const staff = isSchoolStaff(me);
  const kids = data.kids.filter((k) => !child || k.studentId === child);
  const kidIds = new Set(data.kids.map((k) => k.studentId));
  const views: [View_, string][] = [
    ...(staff ? [['students', 'Students'], ['parents', 'Parents']] as [View_, string][] : []),
    ...(data.kids.length ? [['children', staff ? 'My children' : "Your children's teachers"]] as [View_, string][] : []),
  ];
  const asked = (show === 'students' || show === 'parents' || show === 'children') && views.some(([k]) => k === show) ? show : null;
  const view: View_ = picked ?? asked ?? (child && data.kids.length ? 'children' : views[0]?.[0] ?? 'children');
  const unreadIn = (v: View_) => v === 'students' ? data.conversations.some((c) => c.unread && !kidIds.has(c.studentId))
    : data.families.some((c) => c.unread && (v === 'parents' ? !kidIds.has(c.studentId) : kidIds.has(c.studentId)));
  const top = (
    <>
      {header}
      {views.length > 1 && <ViewSwitch views={views} view={view} onChange={setPicked} dot={unreadIn} />}
    </>
  );

  if (view === 'children') return <ChildrenView top={top} me={me} kids={kids} data={data} kidIds={kidIds} />;

  // A teacher's side, the same three steps on both tabs: write to someone new, your conversations, and (for admins who
  // review student messages) other teachers' conversations, kept apart and folded away.
  const parents = view === 'parents';
  const mineAll = parents ? data.families.filter((c) => !kidIds.has(c.studentId)) : data.conversations.filter((c) => !kidIds.has(c.studentId));
  const mine = mineAll.filter((c) => c.teacherId === me.id);
  const others = mineAll.filter((c) => c.teacherId !== me.id);
  const started = new Set(mine.map((c) => c.studentId));
  const people: Pick[] = parents
    ? data.contacts.filter((x) => !started.has(x.studentId)).map((x) => ({
      id: x.studentId, title: `${x.studentName}'s parents`, sub: [x.parents, gradeLabel(x.grade), x.classes].filter(Boolean).join(' · '),
      go: () => router.push({ pathname: '/teachers/[id]', params: { id: 'new', student: x.studentId, teacher: me.id, family: '1', who: `${x.studentName}'s parents` } }),
    }))
    : data.students.filter((x) => !started.has(x.studentId)).map((x) => ({
      id: x.studentId, title: x.studentName, sub: [gradeLabel(x.grade), x.classes].filter(Boolean).join(' · '),
      go: () => router.push({ pathname: '/teachers/[id]', params: { id: 'new', student: x.studentId, teacher: me.id } }),
    }));
  const teaches = (parents ? data.contacts : data.students).length > 0 || mine.length > 0;
  const open = (c: { id: string }) => router.push(parents ? `/teachers/${c.id}?family=1` : `/teachers/${c.id}`);
  const row = (c: TeacherConversation | FamilyConversation, theirs: boolean) => (
    <Row key={c.id} title={parents ? `${c.studentName}'s parents` : c.studentName}
      sub={[parents ? (c as FamilyConversation).parents : null, theirs ? `with ${c.teacherName}` : null].filter(Boolean).join(' · ') || undefined}
      last={c.lastBody} at={c.lastMessageAt} unread={c.unread} onPress={() => open(c)} />
  );

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      {top}
      <P muted>{parents
        ? 'You and a student\'s parents, about their child. The student doesn\'t see these.'
        : 'You and the students in your classes. Their parents can read along.'}</P>

      {people.length > 0 && <NewMessage label={parents ? 'Write to a student\'s parents' : 'Write to a student'} people={people} />}

      {teaches && (<>
        <SectionTitle icon="chatbubbles-outline" title="Your conversations" />
        {mine.length ? mine.map((c) => row(c, false))
          : <Card><P muted>None yet. Use {parents ? 'Write to a student\'s parents' : 'Write to a student'} above to start one.</P></Card>}
      </>)}

      {others.length > 0 && <Others count={others.length} startOpen={!teaches}>{others.map((c) => row(c, true))}</Others>}
      {!teaches && !others.length && <Card><P muted>Nothing here: you don't lead a class yet.</P></Card>}

      {teaches && <View style={{ marginTop: 12 }}><HelpLink sub="Offer extra help to the classes you lead" /></View>}
    </ScrollView>
  );
}

type Pick = { id: string; title: string; sub: string; go: () => void };

/** Step one: a button that opens a searchable list of the people this teacher can write to. */
function NewMessage({ label, people }: { label: string; people: Pick[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const shown = people.filter((p) => !term || `${p.title} ${p.sub}`.toLowerCase().includes(term));
  if (!open) return <Button label={`＋ ${label}`} onPress={() => setOpen(true)} />;
  return (
    <Card style={{ gap: 8 }}>
      <View style={s.row}>
        <Text style={{ flex: 1, fontWeight: '800', color: C.ink }}>{label}</Text>
        <Text onPress={() => { setOpen(false); setQ(''); }} accessibilityRole="button" style={{ color: C.muted, fontWeight: '700' }}>Cancel</Text>
      </View>
      {people.length > 6 && <Field label="Search" placeholder="Name or class" value={q} onChangeText={setQ} autoFocus />}
      {shown.slice(0, 40).map((p) => (
        <Pressable key={p.id} onPress={p.go} accessibilityRole="button" accessibilityLabel={p.title}
          style={({ pressed }) => [s.row, { paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }, pressed && { opacity: 0.6 }]}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', color: C.ink }}>{p.title}</Text>
            {!!p.sub && <Text style={{ color: C.muted }} numberOfLines={1}>{p.sub}</Text>}
          </View>
          <Ionicons name="create-outline" size={18} color={C.primary} />
        </Pressable>
      ))}
      {!shown.length && <P muted>Nobody matches.</P>}
    </Card>
  );
}

/** Other teachers' conversations, which admins with Student messages may read: apart from the person's own, folded. */
function Others({ count, startOpen, children }: { count: number; startOpen: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      <SectionTitle icon="eye-outline" title={`Other teachers' conversations (${count})`}
        right={<Text onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }}
          style={{ color: C.primary, fontWeight: '700' }}>{open ? 'Hide' : 'Show'}</Text>} />
      {open && <P muted>You can read these because you review student messages; only the teacher and the family write in them.</P>}
      {open && children}
    </View>
  );
}

/** A parent's side: each child's teachers (the conversation with each, or a way to start it), then the children's own. */
function ChildrenView({ top, me, kids, data, kidIds }: { top: React.ReactNode; me: Person; kids: ChildTeachers[]; data: Data; kidIds: Set<string> }) {
  const own = data.conversations.filter((c) => kidIds.has(c.studentId) && kids.some((k) => k.studentId === c.studentId));
  return (
    <FlatList style={s.screen} contentContainerStyle={s.pad} data={kids} keyExtractor={(k) => k.studentId}
      ListHeaderComponent={<>{top}<P muted>Write to your children's teachers. You, your child's other parent and the teacher write here; your child doesn't see these.</P></>}
      ListEmptyComponent={<Card><P muted>Your children's teachers show up here once the school adds them to their classes.</P></Card>}
      renderItem={({ item: k }) => (
        <View style={{ gap: 8, marginBottom: 8 }}>
          {kids.length > 1 && <SectionTitle icon="person-outline" title={k.name} />}
          {k.teachers.length === 0 && <Card><P muted>{k.name}'s teachers show up here once the school adds {k.name} to classes.</P></Card>}
          {k.teachers.map((t) => {
            const c = data.families.find((f) => f.studentId === k.studentId && f.teacherId === t.id);
            const sub = [kids.length === 1 ? `${k.name}'s teacher` : null, t.classes.join(', ')].filter(Boolean).join(' · ');
            return (
              <Row key={t.id} title={t.name} sub={sub} last={c ? c.lastBody : 'Start a conversation'} at={c?.lastMessageAt} unread={c?.unread}
                onPress={() => router.push(c ? `/teachers/${c.id}?family=1`
                  : { pathname: '/teachers/[id]', params: { id: 'new', student: k.studentId, teacher: t.id, family: '1', who: t.name } })} />
            );
          })}
        </View>
      )}
      ListFooterComponent={own.length > 0 ? (
        <View style={{ gap: 8, marginTop: 8 }}>
          <SectionTitle icon="eye-outline" title="Your children's own conversations" />
          <P muted>What your children and their teachers write to each other. You can read these; only your child and the teacher write.</P>
          {own.map((c) => (
            <Row key={c.id} title={c.studentId === me.id ? c.teacherName : `${c.studentName} · ${c.teacherName}`}
              last={c.lastBody} at={c.lastMessageAt} unread={c.unread} onPress={() => router.push(`/teachers/${c.id}`)} />
          ))}
        </View>
      ) : null} />
  );
}

/** Students / Parents / My children at the top, with a dot where something's new. */
function ViewSwitch({ views, view, onChange, dot }: { views: [View_, string][]; view: View_; onChange: (v: View_) => void; dot: (v: View_) => boolean }) {
  return (
    <View style={{ flexDirection: 'row', padding: 4, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: C.outline, marginBottom: 12 }}>
      {views.map(([k, label]) => (
        <Pressable key={k} onPress={() => onChange(k)} accessibilityRole="button" accessibilityState={{ selected: view === k }}
          accessibilityLabel={`${label}${dot(k) ? ', new messages' : ''}`}
          style={{ flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, paddingVertical: 9, borderRadius: 999,
            backgroundColor: view === k ? C.primary : 'transparent' }}>
          <Text style={{ fontWeight: '800', color: view === k ? '#fff' : C.muted }} numberOfLines={1}>{label}</Text>
          {dot(k) && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: C.accent }} />}
        </Pressable>
      ))}
    </View>
  );
}

/** The way into Help sessions. */
function HelpLink({ sub }: { sub: string }) {
  return (
    <Pressable onPress={() => router.push('/teachers/help')} accessibilityRole="button" accessibilityLabel={`Help sessions. ${sub}`}
      style={({ pressed }) => [s.card, s.row, { gap: 12, marginBottom: 4 }, pressed && { opacity: 0.85 }]}>
      <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: SCHOOL.theme.dark, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="hand-left-outline" size={22} color="#FFD54A" />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 16, fontWeight: '800', color: C.ink }}>Help sessions</Text>
        <Text style={{ color: C.muted }}>{sub}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={C.muted} />
    </Pressable>
  );
}

/** A person to message, with the latest message and a dot when it's unread. */
function Row({ title, sub, last, at, unread, onPress }: {
  title: string; sub?: string; last?: string | null; at?: string | null; unread?: boolean; onPress: () => void;
}) {
  const when = at ? new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : null;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}${unread ? ', new message' : ''}`}
      style={({ pressed }) => [s.card, s.row, { gap: 12 }, pressed && { opacity: 0.85 }]}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: `${C.primary}1A`, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: C.primary, fontWeight: '900' }}>{title.split(/\s+/).map((w) => w[0]).slice(0, 2).join('')}</Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={s.row}>
          <Text style={{ flex: 1, fontSize: 16, fontWeight: unread ? '900' : '700', color: C.ink }} numberOfLines={1}>{title}</Text>
          {!!when && <Text style={{ color: C.muted, fontSize: 12 }}>{when}</Text>}
        </View>
        {!!sub && <Text style={{ color: C.muted }} numberOfLines={1}>{sub}</Text>}
        {!!last && <Text style={{ color: unread ? C.ink : C.muted, fontWeight: unread ? '700' : '400' }} numberOfLines={2}>{last}</Text>}
      </View>
      {unread ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: C.accent }} />
        : <Ionicons name="chevron-forward" size={18} color={C.muted} />}
    </Pressable>
  );
}
