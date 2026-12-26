/**
 * Admin portal → Who can sign up (ROADMAP → Clean start, step 4): the emails that may make an account while the
 * whitelist is on. Being on the list is the school's approval, so the office (people.approve) adds each person with the
 * role they'll have (Parent unless they pick another), one by one or pasted from a spreadsheet; they get it the moment
 * they sign up, with nothing to pick or wait for, and an administrator changes it later in People. A pasted list shows
 * every person with the role they'd get, and what changes for anyone already listed, before anything is saved
 * (whitelistText.ts); a line that isn't clear stops all of it. Removing an entry
 * stops new sign-ins only, so take the person's role away in People to close an account.
 * Directors (admins.manage) turn the whitelist on and off.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, Platform, ScrollView, Text, View } from 'react-native';
import {
  errorText, importAllowedEmails, myAccess, removeAllowedEmail, ROLE_LABELS, saveAllowedEmail, setWhitelistOn, whitelist,
  type Access, type Whitelist,
} from '../api/connect';
import { Button, C, Card, Field, H, Loading, P, s } from '../ui';
import { parseWhitelist, reviewWhitelist, rowsToSave, type ReviewedRow } from './whitelistText';

const ROLES = ['parent', 'teacher', 'staff', 'family', 'substitute'] as const;
const AMBER = '#B45309';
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
  const [role, setRole] = useState('parent');
  const [paste, setPaste] = useState('');
  const [pasteRole, setPasteRole] = useState('parent');
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { whitelist().then(setList, (e) => setError(errorText(e))); }, []);
  useEffect(() => { load(); myAccess().then(setAccess).catch(() => {}); }, [load]);
  const run = async (f: () => Promise<unknown>, done?: string) => {
    setBusy(true); setError(null); setNote(null);
    try { await f(); if (done) setNote(done); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
    load();   // after a failure too: with the answer lost it may be saved, and the preview then says so
  };
  if (!list) return error ? <Card><P>{error}</P></Card> : <Loading />;
  const parsed = parseWhitelist(paste, pasteRole);
  const review = reviewWhitelist(parsed, list.entries);
  const toSave = rowsToSave(review.rows);
  const changes = review.rows.filter((r) => r.state === 'change').length;
  const adds = toSave.length - changes;
  const saveWords = [adds ? `Add ${adds} ${adds === 1 ? 'person' : 'people'}` : '', changes ? `change ${changes}` : ''].filter(Boolean).join(' and ');
  const listed = list.entries.find((e) => e.email.toLowerCase() === email.trim().toLowerCase());
  const saveMany = () => run(() => importAllowedEmails(toSave).then(() => { setPaste(''); setPasteRole('parent'); }),
    [adds ? `Added ${adds}.` : '', changes ? `Changed ${changes}.` : ''].filter(Boolean).join(' '));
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
        <RolePicker value={role} onChange={setRole} />
        {!!listed && <Text style={{ color: AMBER }}>{`Already on the list as ${roleName(listed.role ?? 'parent')}${listed.tier ? ` with an admin role (${listed.tier}), which stays` : ''}. Saving changes that entry.`}</Text>}
        <P muted>{`They'll be ${roleName(role)} as soon as they sign up, with nothing to wait for. An administrator can change it later in People.`}</P>
        <Button label={busy ? 'Saving…' : listed ? 'Change the entry' : 'Add to the list'} disabled={busy || !email.trim()}
          onPress={() => run(() => saveAllowedEmail({
            email, firstName: first || listed?.firstName, lastName: last || listed?.lastName, role, tier: listed?.tier, note: listed?.note,
          }).then(() => {
            setEmail(''); setFirst(''); setLast(''); setRole('parent');
          }), listed ? 'Changed.' : 'Added.')} />
      </Card>

      <Card>
        <H>Add many at once</H>
        <P muted>Paste from a spreadsheet: one person a line, with the email, first name, last name and role (Parent, Teacher,
          Staff, Family or Substitute). For columns in another order, include the header row (Email, First name, Last name, Role).</P>
        <Text style={{ fontSize: 13, fontWeight: '700', color: C.ink }}>Role for lines without one</Text>
        <RolePicker value={pasteRole} onChange={setPasteRole} />
        <Field label="People" multiline value={paste} onChangeText={setPaste} placeholder={'jdoe@example.com, Jane, Doe, Teacher'}
          style={{ minHeight: 100, textAlignVertical: 'top' }} autoCapitalize="none" />
        {review.problems.length > 0 && (
          <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
            <Text style={{ color: C.danger, fontWeight: '800' }}>{`Fix ${review.problems.length === 1 ? 'this' : 'these'} first. Nothing is added until every line is clear.`}</Text>
            {review.problems.slice(0, 10).map((x) => <Text key={x} style={{ color: C.danger }}>{x}</Text>)}
            {review.problems.length > 10 && <Text style={{ color: C.danger }}>{`…and ${review.problems.length - 10} more.`}</Text>}
          </View>
        )}
        {review.rows.length > 0 && <PastePreview rows={review.rows} unused={parsed.unused} />}
        <Button label={busy ? 'Saving…' : saveWords ? saveWords.charAt(0).toUpperCase() + saveWords.slice(1) : 'Add'}
          disabled={busy || !toSave.length || review.problems.length > 0}
          onPress={() => (changes ? ask(`Change ${changes} already on the list?`, 'The preview shows each one\'s role now and after.', saveMany) : saveMany())} />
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
              <P muted>{[roleName(e.role ?? 'parent'), e.tier ? `admin role: ${e.tier}` : null,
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

/** Everyone in the paste with the role they'd get, and what changes for people already listed. Read before saving. */
function PastePreview({ rows, unused }: { rows: ReviewedRow[]; unused: string[] }) {
  const counts = ROLES.map((r) => [r, rows.filter((x) => x.role === r && x.state !== 'same').length] as const).filter(([, n]) => n);
  const same = rows.filter((r) => r.state === 'same').length;
  return (
    <View style={{ borderWidth: 1, borderColor: C.outline, borderRadius: 10, padding: 10, gap: 6 }}>
      <Text accessibilityRole="header" style={{ fontWeight: '800', color: C.ink }}>Check before saving</Text>
      {counts.length > 0 && <Text style={{ color: C.ink }}>{counts.map(([r, n]) => `${roleName(r)}: ${n}`).join(' · ')}</Text>}
      {same > 0 && <P muted>{`${same} already on the list like this, left alone.`}</P>}
      {unused.length > 0 && <P muted>{`Not used: ${unused.join(', ')}.`}</P>}
      <ScrollView nestedScrollEnabled style={{ maxHeight: 320 }}>
        {rows.map((r) => (
          <View key={r.email} style={[s.row, { alignItems: 'flex-start', paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line, opacity: r.state === 'same' ? 0.55 : 1 }]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontWeight: '700', color: C.ink }}>{`${r.firstName} ${r.lastName}`.trim() || 'No name'}</Text>
              <P muted>{r.email}</P>
              {r.state === 'change' && r.signedUp && r.role !== r.was && <Text style={{ color: AMBER, fontSize: 13 }}>Signed up already: change their account in People too.</Text>}
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={{ fontWeight: '800', color: r.state === 'change' && r.role !== r.was ? AMBER : C.ink }}>
                {r.state === 'change' && r.role !== r.was ? `${roleName(r.was ?? 'parent')} → ${roleName(r.role)}` : roleName(r.role)}
              </Text>
              <Text style={{ fontSize: 12, color: C.muted }}>
                {r.state === 'same' ? 'on the list' : r.state === 'change' && r.role === r.was ? 'new name' : r.defaulted ? 'no role given' : ''}
              </Text>
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

/** One role from the list, as chips. */
function RolePicker({ value, onChange }: { value: string | null; onChange: (r: string) => void }) {
  return (
    <View style={[s.row, { flexWrap: 'wrap' }]}>
      {ROLES.map((r) => (
        <Text key={r} onPress={() => onChange(r)} accessibilityRole="radio" accessibilityState={{ selected: value === r }}
          style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, overflow: 'hidden', borderWidth: 1, borderColor: C.outline,
            backgroundColor: value === r ? C.primary : '#fff', color: value === r ? '#fff' : C.ink }}>
          {roleName(r)}
        </Text>
      ))}
    </View>
  );
}
