/**
 * The Admin portal's sections (People, Students, Classes, Admins & roles, Activity log), each opened from the
 * dashboard (app/admin/index.tsx) on its own screen (app/admin/[section].tsx), and the admin tools that live in
 * other apps. What each admin sees follows their role and permissions; the database enforces the same rules.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { ComponentProps } from 'react';
import { Alert, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { router, useFocusEffect, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  adminDeleteRole, adminFamilyLinks, adminListPeople, adminRoles, adminSaveRole, getUser, listAudit, permissionCatalog, ROLE_LABELS,
  roleRequestsWaiting, type Access, type WaitingRequest, type AdminPerson, type AdminRole, type FamilyLink, type PeopleFilter,
  type PermissionInfo, type StaffToday,
} from '../api/connect';
import { gradeLabel } from '../comms/grades';
import { Avatar, Button, C, Card, Chip, Field, H, Loading, P, s } from '../ui';
import { SCHOOL } from '../school';
import { SectionPage, useScrollTop } from './SectionPage';

const PAGE = 20;
const FILTERS: [PeopleFilter, string][] = [
  ['all', 'All'], ['pending', 'Needs approval'], ['staff', 'Staff'], ['parents', 'Parents'], ['family', 'Family'], ['students', 'Students'], ['admins', 'Admins'],
];

const pill = (label: string, on: boolean, onPress: () => void, color = C.primary) => (
  <Text key={label} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}
    style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, overflow: 'hidden', borderWidth: 1,
      borderColor: C.outline, backgroundColor: on ? color : '#fff', color: on ? '#fff' : C.ink }}>{label}</Text>
);
/** Choices in one line that scrolls sideways, so a pinned filter row stays short. */
const pillRow = (pills: ReactNode[]) => (
  <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ marginHorizontal: -16 }}
    contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>{pills}</ScrollView>
);
const link = (label: string, onPress: () => void, color = C.primary) => (
  <Text onPress={onPress} accessibilityRole="button" style={{ color, fontWeight: '700' }}>{label}</Text>
);
const label = (t: string) => <Text style={{ fontSize: 12, fontWeight: '700', color: C.muted, marginTop: 6 }}>{t}</Text>;
const confirm = (title: string, msg: string, onYes: () => void) => {
  if (Platform.OS === 'web') { if (globalThis.confirm?.(`${title}\n\n${msg}`)) onYes(); return; }
  Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel' }, { text: 'Yes', style: 'destructive', onPress: onYes }]);
};
const fail = (e: any) => Alert.alert('Not allowed', e.message);
export const fullName = (p: { firstName: string; lastName: string }) => (p.firstName || p.lastName ? `${p.firstName} ${p.lastName}`.trim() : '(no name yet)');

/** Debounced server search: one page of people matching the term and filter. */
function usePeople(search: string, filter: PeopleFilter, limit: number, offset: number, reload = 0, enabled = true) {
  const [res, setRes] = useState<{ people: AdminPerson[]; total: number } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const t = setTimeout(() => adminListPeople({ search, filter, limit, offset })
      .then((r) => live && setRes(r)).catch((e) => { if (live) { setRes({ people: [], total: 0 }); fail(e); } }), search ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [search, filter, limit, offset, reload, enabled]);
  return res;
}

// ------------------------------------------------------------------ people

/** One person in the list: photo, name, kind and badges. Tapping opens their page (src/admin/PersonPage.tsx). */
function PersonRow({ p, roles, links, waiting }: { p: AdminPerson; roles: AdminRole[]; links: FamilyLink[]; waiting: boolean }) {
  const roleName = p.adminTier === 'director' ? 'Director' : roles.find((r) => r.id === p.adminTier)?.name ?? p.adminTier;
  const children = links.filter((l) => l.guardianId === p.id);
  const parents = links.filter((l) => l.studentId === p.id);
  const family = children.length
    ? `${p.schoolRole === 'family' ? 'Picks up' : 'Parent of'} ${children.map((c) => c.studentName).join(', ')}`
    : parents.length ? `Parents: ${parents.map((c) => c.guardianName).join(', ')}` : '';
  return (
    <Pressable onPress={() => router.push({ pathname: '/admin/person/[id]', params: { id: p.id } })} accessibilityRole="button"
      accessibilityLabel={fullName(p)}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12,
        backgroundColor: pressed ? C.bg : '#fff', borderWidth: 1, borderColor: C.outline }]}>
      <Avatar person={getUser(p.id) ?? p} size={40} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ fontWeight: '700', color: C.ink }} numberOfLines={1}>{fullName(p)}</Text>
        <Text style={{ color: C.muted, fontSize: 13 }} numberOfLines={1}>
          {p.pending ? (waiting ? 'Asked for a role' : 'Waiting') : ROLE_LABELS[p.schoolRole] ?? p.schoolRole}
          {p.grade != null ? ` · ${gradeLabel(p.grade)}` : ''}{p.email ? ` · ${p.email}` : ' · No login'}
        </Text>
        {!!family && <Text style={{ color: C.muted, fontSize: 13 }} numberOfLines={1}>{family}</Text>}
        {(roleName || p.carlineDuty || p.volunteerLead || p.pending) && (
          <View style={[s.row, { flexWrap: 'wrap', gap: 4 }]}>
            {p.pending && <Chip label="Needs approval" color="#B45309" />}
            {roleName && <Chip label={roleName} color={C.accent} />}
            {p.carlineDuty && <Chip label="Car line lead" color="#15803D" />}
            {p.volunteerLead && <Chip label="Volunteer Leader" color="#DB2777" />}
          </View>
        )}
      </View>
      <Ionicons name="chevron-forward" size={18} color={C.muted} />
    </Pressable>
  );
}

function Pager({ offset, total, onPage }: { offset: number; total: number; onPage: (o: number) => void }) {
  const toTop = useScrollTop();
  if (total <= PAGE) return null;
  const go = (o: number) => { onPage(o); toTop(); };
  return (
    <View style={[s.row, { justifyContent: 'space-between' }]}>
      <Button label="‹ Previous" kind="ghost" disabled={offset === 0} onPress={() => go(Math.max(0, offset - PAGE))} />
      <Text style={{ color: C.muted }}>{offset + 1}–{Math.min(offset + PAGE, total)} of {total}</Text>
      <Button label="Next ›" kind="ghost" disabled={offset + PAGE >= total} onPress={() => go(offset + PAGE)} />
    </View>
  );
}

type PeopleTab = 'people' | 'roles';

function People({ access, initialFilter = 'all', initialTab = 'people' }: { access: Access; initialFilter?: PeopleFilter; initialTab?: PeopleTab }) {
  const manages = access.permissions.includes('admins.manage');
  const [tab, setTab] = useState<PeopleTab>(manages ? initialTab : 'people');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<PeopleFilter>(initialFilter);
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [links, setLinks] = useState<FamilyLink[]>([]);
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [catalog, setCatalog] = useState<PermissionInfo[]>([]);
  const [newRole, setNewRole] = useState(false);
  const toTop = useScrollTop();
  const page = usePeople(q.trim(), filter, PAGE, offset, reload, tab === 'people');
  const [requests, setRequests] = useState<WaitingRequest[]>([]);
  const approves = access.permissions.includes('people.approve');
  const loadRoles = useCallback(() => { adminRoles().then(setRoles).catch(() => setRoles([])); }, []);
  const loadRest = useCallback(() => {
    adminFamilyLinks().then(setLinks).catch(() => setLinks([]));
    if (approves) roleRequestsWaiting().then(setRequests).catch(() => setRequests([]));
  }, [approves]);
  useEffect(() => { loadRoles(); loadRest(); }, [loadRoles, loadRest]);
  useEffect(() => { if (manages) permissionCatalog().then(setCatalog).catch(() => setCatalog([])); }, [manages]);
  useEffect(() => setOffset(0), [q, filter]);
  // Coming back from a person's page shows what changed there.
  useFocusEffect(useCallback(() => { setReload((n) => n + 1); loadRest(); }, [loadRest]));
  const rolesChanged = () => { loadRoles(); setReload((n) => n + 1); };

  // The tabs, search, filters and count stay pinned on top while the list scrolls.
  const top = (
    <>
      {manages && pillRow(([['people', 'People'], ['roles', 'Admin roles']] as [PeopleTab, string][])
        .map(([k, l]) => pill(l, tab === k, () => { setTab(k); toTop(); })))}
      {tab === 'people' && (<>
        <Field label="Search people" placeholder="Name or email" autoCapitalize="none" value={q} onChangeText={setQ} />
        {pillRow(FILTERS.map(([k, l]) => pill(l, filter === k, () => setFilter(k))))}
        {page && <P muted>{page.total === 0 ? 'Nobody matches.' : `${page.total} ${page.total === 1 ? 'person' : 'people'} · tap someone to change their account, access, duties or family`}</P>}
      </>)}
    </>
  );
  return (
    <SectionPage top={top}>
      {tab === 'roles' ? (<>
        <H>Admin roles</H>
        <P muted>A role bundles permissions for a job (Office, IT, Athletics Director…). Give one to someone from their page under People; directors have every permission.</P>
        {roles.map((r) => <RoleCard key={`${r.id}:${r.name}:${r.permissions.join()}`} role={r} catalog={catalog} onChange={rolesChanged} />)}
        {newRole ? <RoleCard role={null} catalog={catalog} onChange={rolesChanged} startOpen onCancel={() => setNewRole(false)} />
          : <Button label="+ New role" kind="ghost" onPress={() => setNewRole(true)} />}
      </>) : !page ? <Loading /> : (
        <View style={{ gap: 8 }}>
          {page.people.map((p) => <PersonRow key={p.id} p={p} roles={roles} links={links} waiting={requests.some((r) => r.userId === p.id)} />)}
          <Pager offset={offset} total={page.total} onPage={setOffset} />
        </View>
      )}
    </SectionPage>
  );
}

// ------------------------------------------------------------------ admins & roles (directors)

function PermissionChecks({ catalog, value, fixed = [], onChange, disabled }: {
  catalog: PermissionInfo[]; value: string[]; fixed?: string[]; onChange: (v: string[]) => void; disabled?: boolean;
}) {
  return (
    <View style={{ gap: 6 }}>
      {catalog.filter((c) => c.key !== 'admins.manage').map((c) => {
        const fromRole = fixed.includes(c.key);
        const on = fromRole || value.includes(c.key);
        return (
          <Text key={c.key} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: fromRole || disabled }}
            onPress={fromRole || disabled ? undefined : () => onChange(on ? value.filter((g) => g !== c.key) : [...value, c.key])}
            style={{ color: fromRole ? C.muted : C.ink }}>
            {on ? '☑' : '☐'} <Text style={{ fontWeight: '700' }}>{c.label}</Text>{fromRole ? ' (from role)' : ''}{'\n'}
            <Text style={{ color: C.muted, fontSize: 13 }}>{c.description}</Text>
          </Text>
        );
      })}
    </View>
  );
}

function RoleCard({ role, catalog, onChange, startOpen = false, onCancel }: {
  role: AdminRole | null; catalog: PermissionInfo[]; onChange: () => void; startOpen?: boolean; onCancel?: () => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [perms, setPerms] = useState<string[]>(role?.permissions ?? []);
  const save = () => adminSaveRole({ id: role?.id ?? null, name, description, permissions: perms })
    .then(() => { if (!role) onCancel?.(); else setOpen(false); onChange(); }).catch(fail);

  if (role?.isSystem) {
    return (
      <Card>
        <View style={s.row}><Text style={{ flex: 1, fontWeight: '800', color: C.ink }}>{role.name}</Text><Chip label="Built in" color={C.accent} /></View>
        <P muted>{role.description}</P>
      </Card>
    );
  }
  return (
    <Card onPress={open ? undefined : () => setOpen(true)}>
      {role && (
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '800', color: C.ink }}>{role.name}</Text>
            <P muted>{role.description || 'No description'} · {role.permissions.length} permission{role.permissions.length === 1 ? '' : 's'}</P>
          </View>
          {open && link('Close', () => setOpen(false), C.muted)}
        </View>
      )}
      {open && (
        <View style={{ gap: 10 }}>
          <Field label="Role name" placeholder="e.g. Athletics Director" value={name} onChangeText={setName} maxLength={60} />
          <Field label="Description" placeholder="What this role is for" value={description} onChangeText={setDescription} maxLength={200} />
          {label('PERMISSIONS')}
          <PermissionChecks catalog={catalog} value={perms} onChange={setPerms} />
          <Button label={role ? 'Save role' : 'Create role'} disabled={!name.trim()} onPress={save} />
          {role ? link('Delete role…', () => confirm(`Delete "${role.name}"?`, 'Everyone with this role loses the admin access it gave them.',
            () => adminDeleteRole(role.id).then(onChange).catch(fail)), C.danger)
            : link('Cancel', () => onCancel?.(), C.muted)}
        </View>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ activity log

/** "user.deleted" → "User deleted", for the activity log. */
export const actionLabel = (action: string) => {
  const t = action.replace(/[._]/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
/** Who did it, from the people directory. */
export const personName = (id: string | null) => { const p = id ? getUser(id) : undefined; return p ? fullName(p) : 'Someone'; };

function Audit() {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => { listAudit().then(setRows).catch((e) => { setRows([]); fail(e); }); }, []);
  if (!rows) return <Loading />;
  const name = personName;
  return rows.length === 0 ? <P muted>No activity yet.</P> : (
    <>{rows.map((a) => (
      <Card key={a.id}>
        <Text style={{ fontWeight: '700', color: C.ink }}>{actionLabel(a.action)}</Text>
        <P muted>{name(a.actor_id)}{a.groups?.name ? ` · ${a.groups.name}` : ''} · {new Date(a.at).toLocaleString()}</P>
        {a.target_id && getUser(a.target_id) && <P muted>→ {name(a.target_id)}</P>}
      </Card>
    ))}</>
  );
}

/**
 * Admin tools that live in their app, by the permission that opens them: the portal lists the
 * ones this admin holds, so nobody has to remember where each went.
 */
type Icon = ComponentProps<typeof Ionicons>['name'];
export const ELSEWHERE: { perm: string; label: string; where: string; href: Href; icon: Icon }[] = [
  { perm: 'push.send', label: 'Announcements: notifications and splash pages', where: 'Announcements (Staff view)', href: '/announcements', icon: 'megaphone-outline' },
  { perm: 'push.send', label: 'A/B tests', where: `${SCHOOL.newsName} → the gear`, href: '/experiments', icon: 'flask-outline' },
  { perm: 'alerts.send', label: 'Send critical alerts', where: 'Alerts', href: '/alerts', icon: 'warning-outline' },
  { perm: 'alerts.map', label: 'Alert map', where: 'Alerts', href: '/alerts/map', icon: 'wifi-outline' },
  { perm: 'questions.manage', label: 'Route questions', where: 'Ask the School → All questions', href: '/questions', icon: 'git-branch-outline' },
  { perm: 'checkin.manage', label: 'Check students in and out', where: 'Classes', href: '/checkin', icon: 'log-in-outline' },
  { perm: 'checkin.manage', label: 'On-site attendance and visitors', where: 'Classes', href: '/onsite', icon: 'location-outline' },
  { perm: 'people.family', label: 'Extended care students and staff', where: 'Classes → Extended care', href: '/extended-care', icon: 'home-outline' },
  { perm: 'subs.manage', label: 'Schedule substitutes', where: 'Classes → Substitutes', href: '/subs', icon: 'swap-horizontal-outline' },
  { perm: 'messages.review', label: 'Student messages', where: 'Classes → Messages', href: '/teachers', icon: 'chatbubbles-outline' },
  { perm: 'lunch.manage', label: 'Lunch times and rules', where: 'Lunch Visits', href: '/lunch/settings', icon: 'restaurant-outline' },
  { perm: 'calendar.school', label: 'School calendar and dress-up days', where: 'Calendar', href: '/calendar', icon: 'calendar-outline' },
  { perm: 'forms.send', label: 'Send forms to grades or the school', where: 'Folder', href: '/forms', icon: 'document-text-outline' },
  { perm: 'sports.manage', label: 'Add activities and coaches', where: 'Activities', href: '/activities', icon: 'basketball-outline' },
  { perm: 'gallery.manage', label: 'Photo albums and categories', where: 'Photos', href: '/photos', icon: 'images-outline' },
  { perm: 'feedback.triage', label: 'Triage feedback', where: 'Feedback → Triage', href: '/feedback', icon: 'chatbubble-ellipses-outline' },
  { perm: 'college.manage', label: 'College counseling', where: 'College & Career → the gear', href: '/college/counsel', icon: 'school-outline' },
  { perm: 'groups.manage', label: 'Reported messages', where: 'Chats → a message\'s Report', href: '/reports', icon: 'flag-outline' },
  { perm: 'safety.reports', label: 'Tell Someone reports', where: 'Tell Someone', href: '/safety/reports', icon: 'heart-circle-outline' },
];

/** The portal's own sections: the dashboard's tiles, each its own screen (/admin/<key>), for the permission that opens it. */
export const SECTIONS: { key: 'people' | 'whitelist' | 'students' | 'classes' | 'resets' | 'activity' | 'usage'; title: string; sub: string; icon: Icon; perm: string }[] = [
  { key: 'people', title: 'People & access', sub: 'Accounts, admin roles, duties and families', icon: 'people-outline', perm: 'people.view' },
  { key: 'whitelist', title: 'Who can sign up', sub: 'The emails that may make an account', icon: 'mail-unread-outline', perm: 'people.approve' },
  { key: 'students', title: 'Students', sub: 'Children, family requests, logins', icon: 'school-outline', perm: 'people.family' },
  { key: 'classes', title: 'Classes', sub: 'Sections, teachers and students', icon: 'easel-outline', perm: 'people.family' },
  { key: 'resets', title: 'Authenticator resets', sub: 'People who lost their authenticator app', icon: 'phone-portrait-outline', perm: 'mfa.reset' },
  { key: 'activity', title: 'Activity log', sub: 'Who changed what, and when', icon: 'time-outline', perm: 'audit.view' },
  { key: 'usage', title: 'App usage', sub: 'Which apps people use, and how often', icon: 'stats-chart-outline', perm: 'audit.view' },
];

/** People & access (`filter`: start on one, like Needs approval; `tab`: 'roles' opens the admin roles, for directors). */
export function PeopleSection({ access, filter, tab }: { access: Access; filter?: PeopleFilter; tab?: 'people' | 'roles' }) {
  return <People access={access} initialFilter={filter} initialTab={tab} />;
}

export const ActivitySection = Audit;
export const PEOPLE_FILTERS = FILTERS.map(([k]) => k);

/** What needs attention, by the staff_today key that counts it and the permission that shows it. */
export const NEEDS: { key: keyof StaffToday; perm: string; label: string; href: Href }[] = [
  { key: 'accountsWaiting', perm: 'people.approve', label: 'Accounts waiting for approval', href: { pathname: '/admin/[section]', params: { section: 'people', filter: 'pending' } } },
  { key: 'familyRequests', perm: 'people.family', label: 'Family requests', href: '/admin/students' },
  { key: 'questionsToRoute', perm: 'questions.manage', label: 'Questions to route', href: '/questions' },
  { key: 'feedbackNew', perm: 'feedback.triage', label: 'New feedback', href: '/feedback' },
  { key: 'absencesToSee', perm: 'checkin.manage', label: 'Absence reports to mark seen', href: '/forms/excused-absence' },
];
