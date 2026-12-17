/**
 * Admin portal → Who can sign up (ROADMAP → Clean start, step 4): the emails that may make an account while the
 * whitelist is on. The office (people.approve) adds them one by one or pasted from a spreadsheet, optionally with the
 * role they'll have (then they skip picking one); removing an entry stops new sign-ins only, so take the person's role
 * away in People to close an account. Directors (admins.manage) turn the whitelist on and off.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, Platform, Text, View } from 'react-native';
import {
  errorText, importAllowedEmails, myAccess, removeAllowedEmail, ROLE_LABELS, saveAllowedEmail, setWhitelistOn, whitelist,
  type Access, type Whitelist,
} from '../api/connect';
import { Button, C, Card, Field, H, Loading, P, s } from '../ui';
import { parseWhitelist } from './whitelistText';

const ROLES = ['parent', 'teacher', 'staff', 'family', 'substitute'] as const;
const roleName = (r: string) => (ROLE_LABELS as Record<string, string>)[r] ?? r;
const ask = (title: string, msg: string, onYes: () => void) => {
  if (Platform.OS === 'web') { if (globalThis.confirm?.(`${title}\n\n${msg}`)) onYes(); return; }
  Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel' }, { text: 'Yes', style: 'destructive', onPress: onYes }]);
};

export function WhitelistPanel() {
  const [list, setList] = useState<Whitelist | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [email, setEmail] = useState('');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [role, setRole] = useState<string | null>(null);
  const [paste, setPaste] = useState('');
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { whitelist().then(setList, (e) => setError(errorText(e))); }, []);
  useEffect(() => { load(); myAccess().then(setAccess).catch(() => {}); }, [load]);
  const run = async (f: () => Promise<unknown>, done?: string) => {
    setBusy(true); setError(null); setNote(null);
    try { await f(); if (done) setNote(done); load(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const parsed = parseWhitelist(paste);
  if (!list) return error ? <Card><P>{error}</P></Card> : <Loading />;
  const term = q.trim().toLowerCase();
  const shown = list.entries.filter((e) => !term || `${e.email} ${e.firstName} ${e.lastName}`.toLowerCase().includes(term));
  const directs = !!access?.permissions.includes('admins.manage');

  return (
    <View style={{ gap: 12 }}>
      <Card>
        <H>{list.on ? 'Only these emails can sign up' : 'Anyone can sign up right now'}</H>
        <P muted>{list.on
          ? 'Someone whose email isn\'t here can\'t make an account. People already in keep their accounts.'
          : 'The list is ready but not switched on: anyone can make an account and wait for the office.'}</P>
        {directs && (
          <Button kind={list.on ? 'ghost' : 'primary'} label={list.on ? 'Turn the whitelist off' : 'Turn the whitelist on'} disabled={busy}
            onPress={() => ask(list.on ? 'Turn it off?' : 'Turn it on?', list.on
              ? 'Anyone will be able to make an account and wait for approval.'
              : `Only the ${list.entries.length} email${list.entries.length === 1 ? '' : 's'} listed here will be able to make an account.`,
              () => run(() => setWhitelistOn(!list.on)))} />
        )}
      </Card>

      <Card>
        <H>Add someone</H>
        <Field label="Email" autoCapitalize="none" keyboardType="email-address" autoComplete="off" value={email} onChangeText={setEmail} />
        <View style={s.row}>
          <Field label="First name" value={first} onChangeText={setFirst} style={{ flex: 1, minWidth: 0 }} />
          <Field label="Last name" value={last} onChangeText={setLast} style={{ flex: 1, minWidth: 0 }} />
        </View>
        <Text style={{ fontSize: 13, fontWeight: '700', color: C.ink }}>Role</Text>
        <View style={[s.row, { flexWrap: 'wrap' }]}>
          {[null, ...ROLES].map((r) => (
            <Text key={r ?? 'pick'} onPress={() => setRole(r)} accessibilityRole="radio" accessibilityState={{ selected: role === r }}
              style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, overflow: 'hidden', borderWidth: 1, borderColor: C.line,
                backgroundColor: role === r ? C.primary : '#fff', color: role === r ? '#fff' : C.ink }}>
              {r ? roleName(r) : 'They pick'}
            </Text>
          ))}
        </View>
        <P muted>{role ? `They'll be ${roleName(role)} as soon as they sign up.` : 'They pick a role when they sign up, and you approve it.'}</P>
        <Button label={busy ? 'Saving…' : 'Add to the list'} disabled={busy || !email.trim()}
          onPress={() => run(() => saveAllowedEmail({ email, firstName: first, lastName: last, role }).then(() => {
            setEmail(''); setFirst(''); setLast(''); setRole(null);
          }), 'Added.')} />
      </Card>

      <Card>
        <H>Add many at once</H>
        <P muted>Paste from a spreadsheet: one person a line, with the email and, if you like, first name, last name and role
          (Parent, Teacher, Staff, Family or Substitute), separated by commas or tabs.</P>
        <Field label="People" multiline value={paste} onChangeText={setPaste} placeholder={'jdoe@example.com, Jane, Doe, Teacher'}
          style={{ minHeight: 100, textAlignVertical: 'top' }} autoCapitalize="none" />
        {parsed.problems.length > 0 && <Text style={{ color: C.danger }}>{parsed.problems.slice(0, 5).join('\n')}</Text>}
        <Button label={busy ? 'Adding…' : parsed.rows.length ? `Add ${parsed.rows.length} ${parsed.rows.length === 1 ? 'person' : 'people'}` : 'Add'}
          disabled={busy || !parsed.rows.length || parsed.problems.length > 0}
          onPress={() => run(() => importAllowedEmails(parsed.rows).then((n) => { setPaste(''); return n; }), `Added ${parsed.rows.length}.`)} />
      </Card>

      {!!error && <Text style={{ color: C.danger }}>{error}</Text>}
      {!!note && <Text style={{ color: '#15803D', fontWeight: '700' }}>{note}</Text>}

      <Card>
        <H>{`On the list (${list.entries.length})`}</H>
        <Field label="Search" autoCapitalize="none" value={q} onChangeText={setQ} />
        {shown.length === 0 && <P muted>{list.entries.length ? 'Nobody matches.' : 'Nobody yet.'}</P>}
        {shown.map((e) => (
          <View key={e.email} style={[s.row, { alignItems: 'flex-start', paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', color: C.ink }}>{`${e.firstName} ${e.lastName}`.trim() || e.email}</Text>
              <P muted>{e.email}</P>
              <P muted>{[e.role ? roleName(e.role) : 'Picks a role', e.tier ? `admin role: ${e.tier}` : null,
                e.usedAt ? 'signed up' : 'not signed up yet'].filter(Boolean).join(' · ')}</P>
            </View>
            <Text style={{ color: C.danger }} accessibilityRole="button" onPress={() => ask('Take off the list?',
              `${e.email} won't be able to make an account. If they already have one, take their role away in People.`,
              () => run(() => removeAllowedEmail(e.email)))}>Remove</Text>
          </View>
        ))}
      </Card>
    </View>
  );
}
