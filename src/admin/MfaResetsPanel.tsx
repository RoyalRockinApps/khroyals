/**
 * Admin portal → Authenticator resets (`mfa.reset`: directors, Administrator, IT): people who lost their authenticator
 * app ask from the "Verify it's you" card. Check it's really them first, in person or by calling a number the school
 * already has (never by email or text: whoever took over an inbox could answer those), then reset it. That removes every
 * authenticator on the account and signs it out everywhere, and they link a new one when they sign in again. How you
 * checked goes into the activity log. Only another director resets a director's; nobody resets their own.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, Platform, Text, View } from 'react-native';
import {
  declineMfaReset, errorText, mfaResets, resetMfa, RESET_METHODS, ROLE_LABELS, type MfaResetRequest, type ResetMethod,
} from '../api/connect';
import { Button, C, Card, Chip, Field, H, Loading, P } from '../ui';

const when = (iso: string) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
}).format(new Date(iso));
const roleName = (r: string | null) => (r ? (ROLE_LABELS as Record<string, string>)[r] ?? r : '');
const ask = (title: string, msg: string, onYes: () => void) => {
  if (Platform.OS === 'web') { if (globalThis.confirm?.(`${title}\n\n${msg}`)) onYes(); return; }
  Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel' }, { text: 'Reset', style: 'destructive', onPress: onYes }]);
};

function Request({ r, onDone }: { r: MfaResetRequest; onDone: () => void }) {
  const [method, setMethod] = useState<ResetMethod | null>(null);
  const [note, setNote] = useState('');
  const [declining, setDeclining] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    try { await f(); onDone(); } catch (e) { Alert.alert('Authenticator reset', errorText(e)); }
    setBusy(false);
  };
  const reset = () => ask(`Reset ${r.name || 'their'} authenticator?`,
    'Their authenticator app stops working here, and they’re signed out everywhere. They link a new one when they sign in again.',
    () => run(() => resetMfa(r.personId, method!, note)));
  return (
    <Card>
      <H>{r.name || '(no name)'}</H>
      <P muted>{[roleName(r.role), r.director ? 'Director' : '', r.email ?? ''].filter(Boolean).join(' · ')}</P>
      <P muted>Asked {when(r.createdAt)}{r.factors === 0 ? ' · nothing linked now' : ''}</P>
      {!!r.note && <P>“{r.note}”</P>}
      {declining ? (
        <View style={{ gap: 8 }}>
          <Field label="Why (they'll read this)" value={note} onChangeText={setNote} maxLength={500} placeholder="It wasn’t them, or they found their phone" />
          <Button label={busy ? 'Please wait…' : 'Turn it down'} onPress={() => run(() => declineMfaReset(r.id, note))} disabled={busy} />
          <Button kind="ghost" label="Back" onPress={() => setDeclining(false)} />
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          <P>First check it’s really them. How did you check?</P>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {RESET_METHODS.map(([m, label]) => (
              <Text key={m} onPress={() => setMethod(m)} accessibilityRole="button" accessibilityState={{ selected: method === m }}
                style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, overflow: 'hidden', borderWidth: 1, borderColor: C.outline,
                  backgroundColor: method === m ? C.primary : '#fff', color: method === m ? '#fff' : C.ink }}>{label}</Text>
            ))}
          </View>
          <P muted>Call a number the school already has for them, not one in the request. Never check by email or text.</P>
          <Field label="Note for the activity log (optional)" value={note} onChangeText={setNote} maxLength={500} placeholder="Called their cell on file" />
          <Button label={busy ? 'Resetting…' : 'Reset authenticator'} onPress={reset} disabled={busy || !method} />
          <Button kind="ghost" label="Turn it down" onPress={() => setDeclining(true)} />
        </View>
      )}
    </Card>
  );
}

export function MfaResetsPanel() {
  const [list, setList] = useState<MfaResetRequest[] | null>(null);
  const [all, setAll] = useState(false);
  const load = useCallback(() => { mfaResets(all).then(setList, (e) => { setList([]); Alert.alert('Authenticator resets', errorText(e)); }); }, [all]);
  useEffect(() => { load(); }, [load]);
  if (!list) return <Loading />;
  const open = list.filter((r) => r.status === 'open');
  const handled = list.filter((r) => r.status !== 'open');
  return (
    <View style={{ gap: 12 }}>
      <P muted>People who lost their authenticator app ask from the code screen. Someone who can’t open the app can sign in with their email and tap Lost your authenticator?</P>
      {open.length === 0 && <Card><P muted>Nobody is waiting.</P></Card>}
      {open.map((r) => <Request key={r.id} r={r} onDone={load} />)}
      <Text onPress={() => setAll(!all)} accessibilityRole="button" style={{ color: C.primary, fontWeight: '700' }}>
        {all ? 'Hide handled requests' : 'Show the last 90 days'}
      </Text>
      {all && handled.map((r) => (
        <Card key={r.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <H>{r.name || '(no name)'}</H>
            <Chip label={r.status === 'done' ? 'Reset' : 'Turned down'} color={r.status === 'done' ? C.primary : C.muted} />
          </View>
          <P muted>{[r.handledAt ? when(r.handledAt) : '', r.handledBy ? `by ${r.handledBy}` : '',
            r.method ? RESET_METHODS.find(([m]) => m === r.method)?.[1].toLowerCase() : ''].filter(Boolean).join(' · ')}</P>
          {!!r.staffNote && <P>{r.staffNote}</P>}
        </Card>
      ))}
    </View>
  );
}
