/**
 * One person on People & access (app/admin/person/[id].tsx; the Admin portal's People and Admins & roles are one
 * screen now, Dec 21, 2026). Everything about them in sections, each shown only to admins who can change it: their
 * account (kind and grade), admin access (one role with what it allows, single extra permissions, director), duties
 * (car line lead, Volunteer Leader, school nurse, extended care, the activities they coach or direct), what they can do,
 * and their family (children with mother, father or family pickup; or, for a student, their parents). Nobody deletes
 * another person's account here: people delete their own (My profile → Delete my account). The database enforces
 * every rule; this only shows what each admin may use.
 */
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Platform, Pressable, Switch, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  adminClearAvatar, adminLinkGuardian, adminListPeople, adminPerson, adminRoles, adminSetAccess, adminSetCarlineDuty, adminSetDirector,
  adminSetParentRelation, adminSetVolunteerLead, adminUpdateProfile, decideRoleRequest, getUser, listSports, me, permissionCatalog,
  roleRequestsWaiting, setExtendedCareStaff, setNurse, setSportCoach, ASKABLE_LABELS, ASKABLE_ROLES, ROLE_LABELS,
  type Access, type AdminPerson, type AdminPersonDetail, type AdminRole, type AskableRole, type ParentRelation, type PermissionInfo,
  type Sport, type WaitingRequest,
} from '../api/connect';
import { GradePicker } from '../comms/GradePicker';
import { gradeLabel } from '../comms/grades';
import type { SchoolRole } from '../comms/types';
import { Avatar, Button, C, Card, Chip, Field, Loading, P, s, HEADING_GROWS } from '../ui';
import { SCHOOL } from '../school';
import { PickupRecordCard } from './PickupRecordCard';
import { SectionPage } from './SectionPage';

/** The kinds of account, in the order the picker shows them. */
const KINDS: SchoolRole[] = ['parent', 'teacher', 'staff', 'admin', 'substitute', 'family', 'student'];
const KIND_HINT: Record<string, string> = {
  parent: 'A child’s mother or father.',
  teacher: 'Leads classes; gets staff tools.',
  staff: 'Works at the school; gets staff tools.',
  admin: 'School leadership; gets staff tools.',
  substitute: 'Covers classes only while on duty.',
  family: 'Grandparents and other relatives: car line pickup and a few apps.',
  student: 'A child at the school.',
};
/** Kinds that may hold an admin role (the database's admin_set_access agrees). */
export const ADMIN_KINDS = ['admin', 'teacher', 'staff', 'parent'];
const STAFF_KINDS = ['admin', 'teacher', 'staff'];

const fullName = (p: { firstName: string; lastName: string }) => (p.firstName || p.lastName ? `${p.firstName} ${p.lastName}`.trim() : '(no name yet)');
const day = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));
const confirm = (title: string, msg: string, onYes: () => void, yes = 'Yes') => {
  if (Platform.OS === 'web') { if (globalThis.confirm?.(`${title}\n\n${msg}`)) onYes(); return; }
  Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel' }, { text: yes, style: 'destructive', onPress: onYes }]);
};
const fail = (e: any) => Alert.alert('Not allowed', e?.message ?? String(e));

/** A titled block of the page. */
function Section({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <Card>
      <Text style={{ fontSize: 13, fontWeight: '800', color: C.muted, letterSpacing: 0.5 }}>{title.toUpperCase()}</Text>
      {!!sub && <P muted>{sub}</P>}
      <View style={{ gap: 10 }}>{children}</View>
    </Card>
  );
}

/** One choice of a list: a radio row with its own line of explanation. */
function Choice({ label, hint, on, onPress, disabled }: { label: string; hint?: string; on: boolean; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={disabled ? undefined : onPress} accessibilityRole="radio" accessibilityState={{ checked: on, disabled }}
      style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', padding: 10, borderRadius: 10, borderWidth: 1,
        borderColor: on ? C.primary : C.outline, backgroundColor: on ? '#EEF2FF' : '#fff', opacity: disabled ? 0.5 : 1 }}>
      <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? C.primary : C.muted} style={{ marginTop: 1 }} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '700', color: C.ink }}>{label}</Text>
        {!!hint && <Text style={{ color: C.muted, fontSize: 13 }}>{hint}</Text>}
      </View>
    </Pressable>
  );
}

/** A duty switched on or off at once. */
function Toggle({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <View style={[s.row, { gap: 12 }]}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '700', color: C.ink }}>{label}</Text>
        <Text style={{ color: C.muted, fontSize: 13 }}>{hint}</Text>
      </View>
      <Switch value={on} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

const textLink = (label: string, onPress: () => void, color: string = C.primary) => (
  <Text onPress={onPress} accessibilityRole="button" style={{ color, fontWeight: '700' }}>{label}</Text>
);

/** A small "Saved" line that fades after a moment. */
function useSaved() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 2200); return () => clearTimeout(t); }, [msg]);
  return [msg, setMsg] as const;
}

/** Search people to link: students for an adult, adults for a student. */
function LinkSearch({ want, exclude, onPick, onCancel }: {
  want: 'students' | 'adults'; exclude: string[]; onPick: (p: AdminPerson) => void; onCancel: () => void;
}) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<AdminPerson[] | null>(null);
  useEffect(() => {
    const term = q.trim();
    if (!term) { setFound(null); return; }
    let on = true;
    const t = setTimeout(() => adminListPeople({ search: term, filter: want === 'students' ? 'students' : 'all', limit: 8 })
      .then((r) => on && setFound(r.people.filter((p) => !exclude.includes(p.id)
        && (want === 'students' ? p.schoolRole === 'student' : !p.pending && p.schoolRole !== 'student'))))
      .catch(() => on && setFound([])), 250);
    return () => { on = false; clearTimeout(t); };
  }, [q, want, exclude]);
  return (
    <View style={{ gap: 8, padding: 10, borderRadius: 10, backgroundColor: C.bg }}>
      <Field label={want === 'students' ? 'Find a student' : 'Find a parent or family member'} placeholder="Start typing a name"
        value={q} onChangeText={setQ} autoFocus />
      {found?.map((p) => (
        <Pressable key={p.id} onPress={() => onPick(p)} accessibilityRole="button"
          style={[s.row, { gap: 10, padding: 8, borderRadius: 8, backgroundColor: '#fff' }]}>
          <Avatar person={getUser(p.id) ?? p} size={30} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', color: C.ink }}>{fullName(p)}</Text>
            <Text style={{ color: C.muted, fontSize: 13 }}>
              {p.schoolRole === 'student' ? (p.grade != null ? gradeLabel(p.grade) : 'No grade') : ROLE_LABELS[p.schoolRole] ?? p.schoolRole}
            </Text>
          </View>
          <Ionicons name="add-circle" size={22} color={C.primary} />
        </Pressable>
      ))}
      {found && found.length === 0 && <P muted>Nobody matches.</P>}
      {textLink('Cancel', onCancel, C.muted)}
    </View>
  );
}

/** Mother, father or (a Family account) family pickup, chosen before the link is made. */
function RelationPick({ name, family, onPick, onCancel }: {
  name: string; family: boolean; onPick: (r: ParentRelation | null) => void; onCancel: () => void;
}) {
  return (
    <View style={{ gap: 8, padding: 10, borderRadius: 10, backgroundColor: C.bg }}>
      <Text style={{ color: C.ink }}>{family ? `Let ${name} pick up at the car line?` : `How is ${name} related?`}</Text>
      <View style={[s.row, { gap: 8 }]}>
        {family
          ? <View style={{ flex: 1 }}><Button label="Link for pickup" onPress={() => onPick(null)} /></View>
          : (['mother', 'father'] as const).map((r) => (
            <View key={r} style={{ flex: 1 }}><Button label={r === 'mother' ? 'Mother' : 'Father'} onPress={() => onPick(r)} /></View>
          ))}
      </View>
      {textLink('Cancel', onCancel, C.muted)}
    </View>
  );
}

const relationLabel = (l: { relation: ParentRelation | null; pickupOnly: boolean }) =>
  l.pickupOnly ? 'Family pickup' : l.relation === 'mother' ? 'Mother' : l.relation === 'father' ? 'Father' : 'Parent';

export function PersonPage({ id, access }: { id: string; access: Access }) {
  const [p, setP] = useState<AdminPersonDetail | null | undefined>(undefined);
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [catalog, setCatalog] = useState<PermissionInfo[]>([]);
  const [sports, setSports] = useState<Sport[]>([]);
  const [request, setRequest] = useState<WaitingRequest | null>(null);
  const [grade, setGrade] = useState<number | null>(null);
  const [tier, setTier] = useState<string | null>(null);
  const [extra, setExtra] = useState<string[]>([]);
  const [showExtra, setShowExtra] = useState(false);
  const [linking, setLinking] = useState(false);
  const [pending, setPending] = useState<AdminPerson | null>(null);
  const [addCoach, setAddCoach] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useSaved();
  const wide = useWindowDimensions().width >= 900;
  const can = useCallback((x: string) => access.permissions.includes(x), [access.permissions]);
  const manages = access.permissions.includes('admins.manage');

  const load = useCallback(() => adminPerson(id).then((x) => {
    setP(x);
    if (x) { setGrade(x.grade); setTier(x.adminTier); setExtra(x.granted); }
  }).catch((e) => { setP(null); fail(e); }), [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    adminRoles().then(setRoles).catch(() => setRoles([]));
    permissionCatalog().then(setCatalog).catch(() => setCatalog([]));
    if (access.permissions.includes('sports.manage')) listSports().then((r) => setSports(r.sports)).catch(() => setSports([]));
  }, [access.permissions]);
  const approves = access.permissions.includes('people.approve');
  useEffect(() => {
    if (!approves || !p || p.schoolRole) { setRequest(null); return; }
    roleRequestsWaiting().then((r) => setRequest(r.find((x) => x.userId === p.id) ?? null)).catch(() => setRequest(null));
  }, [approves, p]);

  /** Run a change, then reload and say it's saved. */
  const act = useCallback((what: Promise<unknown>, msg = 'Saved') => {
    setBusy(true);
    return what.then(() => load()).then(() => setSaved(msg)).catch(fail).finally(() => setBusy(false));
  }, [load, setSaved]);

  const roleOf = useMemo(() => roles.find((r) => r.id === p?.adminTier) ?? null, [roles, p?.adminTier]);
  const label = useCallback((k: string) => catalog.find((c) => c.key === k)?.label ?? k, [catalog]);
  const canDo = useMemo(() => {
    if (!p) return [];
    if (p.adminTier === 'director') return catalog.map((c) => c.key);
    return Array.from(new Set([...(roleOf?.permissions ?? []), ...p.granted]));
  }, [p, roleOf, catalog]);

  if (p === undefined) return <Loading />;
  if (p === null) return <SectionPage><Card><P muted>This person isn’t here any more.</P></Card></SectionPage>;

  const self = p.id === me()?.id;
  const kind = p.schoolRole;
  const director = p.adminTier === 'director';
  const appAdmin = p.adminTier === 'app_admin';
  const adminAccount = !!p.adminTier || kind === 'admin';
  const kindChoices = KINDS.filter((r) => {
    if (r === 'admin' || adminAccount) return manages;
    if (!kind && (r === 'parent' || r === 'student' || r === 'family')) return can('people.approve') || can('people.roles');
    return can('people.roles');
  });
  const setKind = (r: SchoolRole | null) => {
    const name = r ? ROLE_LABELS[r] ?? r : null;
    const loses = r && p.adminTier && !ADMIN_KINDS.includes(r);
    confirm(r ? `Make ${p.firstName || 'them'} ${/^[aeiou]/i.test(name!) ? 'an' : 'a'} ${name}?` : 'Revoke access?',
      r ? `${fullName(p)} sees ${SCHOOL.connectName} as ${name === 'Admin' ? 'an' : 'a'} ${name}.${loses ? ' They lose their admin role.' : ''}`
        : `${fullName(p)} loses access to ${SCHOOL.connectName}. Everything of theirs stays, and you can give it back later.`,
      () => act(adminUpdateProfile(p.id, r, r === 'student' ? grade : p.grade)), r ? 'Change' : 'Revoke');
  };
  const accessChanged = tier !== p.adminTier || extra.slice().sort().join() !== p.granted.slice().sort().join();
  const fixed = roles.find((r) => r.id === tier)?.permissions ?? [];
  const assignable = roles.filter((r) => !r.isSystem);
  const holdsAdmin = !!kind && ADMIN_KINDS.includes(kind);
  const staff = !!kind && STAFF_KINDS.includes(kind);
  const showsDuties = !!kind && (can('people.family') || can('checkin.manage') || can('sports.manage'));
  const student = kind === 'student';
  const links = student ? p.parents : p.children;
  const decide = (role: AskableRole | null, reason = '') => act(decideRoleRequest(request!.id, role, reason), role ? 'Approved' : 'Declined');

  const header = (
    <Card>
      <View style={[s.row, { gap: 14 }]}>
        <Avatar person={getUser(p.id) ?? { firstName: p.firstName, lastName: p.lastName }} size={64} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ fontSize: 22, fontWeight: '800', color: C.ink }}>{fullName(p)}{self ? ' (you)' : ''}</Text>
          <Text style={{ color: C.muted }}>{p.email ?? 'No login'}</Text>
          <Text style={{ color: C.muted, fontSize: 13 }}>
            {p.managed && !p.email ? 'Added by the office' : `Joined ${day(p.createdAt)}`}{student && p.grade != null ? ` · ${gradeLabel(p.grade)}` : ''}
          </Text>
        </View>
      </View>
      <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
        {kind ? <Chip label={ROLE_LABELS[kind] ?? kind} /> : <Chip label="Needs approval" color="#B45309" />}
        {director && <Chip label="Director" color={C.accent} />}
        {!director && roleOf && <Chip label={roleOf.name} color={C.accent} />}
        {p.carlineDuty && <Chip label="Car line lead" color="#15803D" />}
        {p.volunteerLead && <Chip label="Volunteer Leader" color="#DB2777" />}
        {p.nurse && <Chip label="School nurse" color="#DC2626" />}
        {p.extendedCare && <Chip label="Extended care" color="#0891B2" />}
        {p.coaches.map((c) => <Chip key={c.id} label={`Coach: ${c.name}`} color="#7C3AED" />)}
      </View>
      {!!saved && <Text style={{ color: '#15803D', fontWeight: '700' }}>✓ {saved}</Text>}
    </Card>
  );

  const requestBox = !kind && (
    <Section title="Waiting for approval">
      {request ? (<>
        <Text style={{ color: C.ink }}>Asked to join as <Text style={{ fontWeight: '800' }}>{ASKABLE_LABELS[request.role]?.label ?? request.role}</Text></Text>
        {!!request.note && <P muted>“{request.note}”</P>}
        <View style={{ gap: 6 }}>
          {ASKABLE_ROLES.map((r) => (
            <Button key={r} kind={r === request.role ? 'primary' : 'ghost'} disabled={busy} label={`Approve as ${ASKABLE_LABELS[r].label}`}
              onPress={() => r === request.role ? decide(r) : confirm(`Approve as ${ASKABLE_LABELS[r].label}?`,
                `They asked for ${ASKABLE_LABELS[request.role]?.label}. They'll be told the office approved them as ${ASKABLE_LABELS[r].label}.`, () => decide(r))} />
          ))}
        </View>
        <DeclineBox onDecline={(reason) => decide(null, reason)} />
      </>) : <P muted>They haven’t picked a role yet. You can still give them one below.</P>}
    </Section>
  );

  const account = kindChoices.length > 0 && !director && !appAdmin && !self && (
    <Section title="Account" sub="What kind of account this is. It decides which apps and tools they see.">
      {kindChoices.map((r) => (
        <Choice key={r} label={ROLE_LABELS[r] ?? r} hint={KIND_HINT[r]} on={kind === r} disabled={busy} onPress={() => kind !== r && setKind(r)} />
      ))}
      {!!kind && textLink('Revoke access…', () => setKind(null), C.danger)}
    </Section>
  );

  const gradeBox = student && can('people.family') && (
    <Section title="Grade">
      <GradePicker value={grade} onChange={setGrade} />
      <Button label="Save grade" kind="ghost" disabled={busy || grade === p.grade} onPress={() => act(adminUpdateProfile(p.id, 'student', grade))} />
    </Section>
  );

  const accessBox = manages && kind && (
    <Section title="Admin access" sub={director ? undefined : 'Admin powers work only after they enter their authenticator code.'}>
      {director ? (<>
        <P>Directors have every permission, including managing admins and roles.</P>
        {textLink(self ? 'Step down as director…' : 'Remove director…', () => confirm(self ? 'Step down?' : 'Remove director?',
          `${self ? 'You' : fullName(p)} will become an Administrator. There must always be at least one director.`,
          () => act(adminSetDirector(p.id, false))), C.danger)}
      </>) : appAdmin ? (<>
        <P>App Admin has every permission. It’s for the people who build and test the app, and is given from the database.</P>
        {textLink('Remove App Admin…', () => confirm('Remove App Admin?', `${self ? 'You lose' : `${fullName(p)} loses`} every admin permission. It can only be given back from the database.`,
          () => act(adminSetAccess(p.id, null, []))), C.danger)}
      </>) : !holdsAdmin ? (
        <P muted>Students, Family accounts and substitutes can’t hold admin powers.</P>
      ) : (<>
        <Choice label="No admin role" on={tier === null} onPress={() => setTier(null)} />
        {assignable.map((r) => (
          <Choice key={r.id} label={r.name} on={tier === r.id} onPress={() => setTier(r.id)}
            hint={`${r.description}${r.description ? ' · ' : ''}${r.permissions.length} permission${r.permissions.length === 1 ? '' : 's'}`} />
        ))}
        {textLink(showExtra ? 'Hide single permissions' : `Single permissions${extra.length ? ` (${extra.length})` : ''}…`, () => setShowExtra(!showExtra))}
        {showExtra && catalog.filter((c) => c.key !== 'admins.manage').map((c) => {
          const fromRole = fixed.includes(c.key);
          const on = fromRole || extra.includes(c.key);
          return (
            <Pressable key={c.key} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: fromRole }}
              onPress={fromRole ? undefined : () => setExtra(on ? extra.filter((x) => x !== c.key) : [...extra, c.key])}
              style={[s.row, { gap: 10, alignItems: 'flex-start' }]}>
              <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={fromRole ? C.muted : on ? C.primary : C.muted} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: fromRole ? C.muted : C.ink }}>{c.label}{fromRole ? ' (from the role)' : ''}</Text>
                <Text style={{ color: C.muted, fontSize: 13 }}>{c.description}</Text>
              </View>
            </Pressable>
          );
        })}
        {accessChanged && (
          <View style={[s.row, { gap: 8 }]}>
            <View style={{ flex: 1 }}><Button kind="ghost" label="Undo" onPress={() => { setTier(p.adminTier); setExtra(p.granted); }} /></View>
            <View style={{ flex: 1 }}><Button label={busy ? 'Saving…' : 'Save access'} disabled={busy}
              onPress={() => act(adminSetAccess(p.id, tier, extra.filter((g) => !fixed.includes(g))))} /></View>
          </View>
        )}
        {staff && textLink(`Make ${p.firstName || 'them'} a director…`, () => confirm('Add a director?',
          `${fullName(p)} gets every permission, including managing admins, roles and other directors.`,
          () => act(adminSetDirector(p.id, true))), C.danger)}
      </>)}
    </Section>
  );

  const nonStudentAdult = !!kind && !['student', 'family', 'substitute'].includes(kind);
  const duties = showsDuties && (staff || nonStudentAdult) && (
    <Section title="Duties" sub="Jobs that open a few tools without being an admin role. Each switch saves at once.">
      {staff && can('people.family') && (
        <Toggle label="Car line lead" hint="Sets the car line’s place, hours and pickup numbers." on={p.carlineDuty}
          onChange={(on) => act(adminSetCarlineDuty(p.id, on))} />
      )}
      {nonStudentAdult && can('people.family') && (
        <Toggle label="Volunteer Leader" hint="Posts volunteer opportunities and sees volunteer analytics." on={p.volunteerLead}
          onChange={(on) => act(adminSetVolunteerLead(p.id, on))} />
      )}
      {staff && (can('people.family') || can('checkin.manage')) && (<>
        <Toggle label="School nurse" hint="Offered first for hall passes, with the reason the student is coming." on={p.nurse}
          onChange={(on) => act(setNurse(p.id, on))} />
        <Toggle label="Extended care staff" hint="Runs the after-school extended care check-out list." on={p.extendedCare}
          onChange={(on) => act(setExtendedCareStaff(p.id, on))} />
      </>)}
      {staff && can('sports.manage') && (
        <View style={{ gap: 8 }}>
          <Text style={{ fontWeight: '700', color: C.ink }}>Coach or director of</Text>
          {p.coaches.length === 0 && <P muted>No activities.</P>}
          {p.coaches.map((c) => (
            <View key={c.id} style={[s.row, { gap: 8 }]}>
              <Text style={{ flex: 1, color: C.ink }}>{c.name}</Text>
              {textLink('Remove', () => confirm(`Remove from ${c.name}?`, `${fullName(p)} stops running ${c.name}'s seasons, schedule and sign-ups.`,
                () => act(setSportCoach(c.id, p.id, false))), C.danger)}
            </View>
          ))}
          {addCoach ? (
            <View style={{ gap: 6, padding: 10, borderRadius: 10, backgroundColor: C.bg }}>
              {sports.filter((x) => !p.coaches.some((c) => c.id === x.id)).map((x) => (
                <Pressable key={x.id} onPress={() => { setAddCoach(false); act(setSportCoach(x.id, p.id, true)); }} accessibilityRole="button"
                  style={[s.row, { gap: 8, padding: 8, borderRadius: 8, backgroundColor: '#fff' }]}>
                  <Text style={{ fontSize: 18 }}>{x.icon}</Text>
                  <Text style={{ flex: 1, color: C.ink, fontWeight: '600' }}>{x.name}</Text>
                  <Ionicons name="add-circle" size={22} color={C.primary} />
                </Pressable>
              ))}
              {sports.length === 0 && <P muted>No activities yet. Add them in Activities.</P>}
              {textLink('Cancel', () => setAddCoach(false), C.muted)}
            </View>
          ) : textLink('+ Add an activity', () => setAddCoach(true))}
        </View>
      )}
    </Section>
  );

  const powers = canDo.length > 0 && (
    <Section title="What they can do" sub={director || appAdmin ? 'Every permission.' : 'From their admin role and single permissions.'}>
      <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
        {(director ? catalog.map((c) => c.key) : canDo).map((k) => (
          <Text key={k} style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, overflow: 'hidden', backgroundColor: C.bg, color: C.ink, fontSize: 13 }}>
            {label(k)}
          </Text>
        ))}
      </View>
    </Section>
  );

  const family = can('people.family') && !!kind && kind !== 'substitute' && (
    <Section title={student ? 'Parents and family' : kind === 'family' ? 'Children they pick up' : 'Children'}
      sub={student ? 'Who this student’s parents are, and family who may pick them up.'
        : kind === 'family' ? 'Family accounts pick up these children at the car line. They don’t join groups.'
        : 'Linked parents see their children and join their grade’s chat.'}>
      {links.length === 0 && <P muted>{student ? 'Nobody linked yet.' : 'No children linked yet.'}</P>}
      {links.map((l) => (
        <View key={l.id} style={[s.row, { gap: 10, padding: 8, borderRadius: 10, borderWidth: 1, borderColor: C.outline }]}>
          <Avatar person={getUser(l.id) ?? { firstName: l.name }} size={34} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', color: C.ink }}>{l.name}</Text>
            <Text style={{ color: C.muted, fontSize: 13 }}>
              {relationLabel(l)}{'grade' in l && typeof l.grade === 'number' ? ` · ${gradeLabel(l.grade)}` : ''}
            </Text>
          </View>
          {!l.pickupOnly && !l.relation && (['mother', 'father'] as const).map((r) => textLink(r === 'mother' ? 'Mother' : 'Father',
            () => act(student ? adminSetParentRelation(l.id, p.id, r) : adminSetParentRelation(p.id, l.id, r))))}
          {textLink('Unlink', () => confirm('Unlink?', student ? `${l.name} is no longer linked to ${fullName(p)}.` : `${fullName(p)} is no longer linked to ${l.name}.`,
            () => act(student ? adminLinkGuardian(l.id, p.id, false) : adminLinkGuardian(p.id, l.id, false), 'Unlinked')), C.danger)}
        </View>
      ))}
      {pending ? (
        <RelationPick name={student ? fullName(pending) : fullName(p)} family={(student ? pending.schoolRole : kind) === 'family'}
          onCancel={() => setPending(null)}
          onPick={(r) => {
            const go = student ? adminLinkGuardian(pending.id, p.id, true, r) : adminLinkGuardian(p.id, pending.id, true, r);
            setPending(null); setLinking(false); act(go, 'Linked');
          }} />
      ) : linking ? (
        <LinkSearch want={student ? 'adults' : 'students'} exclude={links.map((l) => l.id)} onCancel={() => setLinking(false)} onPick={setPending} />
      ) : textLink(student ? '+ Link a parent or family member' : '+ Link a child', () => setLinking(true))}
    </Section>
  );

  const extras = can('people.roles') && !!getUser(p.id)?.avatar && !self && (
    <Section title="Profile photo">
      {textLink('Remove profile photo…', () => confirm('Remove photo?', `${fullName(p)}'s profile photo will be removed.`,
        () => act(adminClearAvatar(p.id), 'Photo removed')), C.danger)}
    </Section>
  );

  const keyed = (els: ReactNode[]) => els.filter(Boolean).map((el, i) => <Fragment key={i}>{el}</Fragment>);
  const left = keyed([requestBox, account, gradeBox, accessBox]);
  const pickup = student && (can('checkin.manage') || can('people.family')) && <PickupRecordCard studentId={p.id} name={p.firstName || fullName(p)} />;
  const right = keyed([duties, powers, family, pickup, extras]);
  return (
    <SectionPage>
      <View style={{ gap: 12 }}>
        {header}
        {wide ? (
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 12 }}>{left}</View>
            <View style={{ flex: 1, gap: 12 }}>{right}</View>
          </View>
        ) : <View style={{ gap: 12 }}>{left}{right}</View>}
        <P muted>Accounts aren’t deleted here. People delete their own from My profile; to pause someone, revoke their access and give it back later.</P>
      </View>
    </SectionPage>
  );
}

function DeclineBox({ onDecline }: { onDecline: (reason: string) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open) return textLink('Decline…', () => setOpen(true), C.danger);
  return (
    <View style={{ gap: 6 }}>
      <Field label="Why (they'll read this)" placeholder="e.g. We don't have you on the staff list yet" value={reason} onChangeText={setReason} maxLength={500} />
      <View style={[s.row, { gap: 8 }]}>
        <View style={{ flex: 1 }}><Button kind="ghost" label="Cancel" onPress={() => setOpen(false)} /></View>
        <View style={{ flex: 1 }}><Button label="Decline" disabled={!reason.trim()} onPress={() => onDecline(reason)} /></View>
      </View>
    </View>
  );
}
