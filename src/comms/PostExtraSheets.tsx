/**
 * Making an event or a sign-up list (Group Chat's + → Event / Sign-up list), sent as the group's next message. An event
 * has a name, a day, times if it has them and a place; the group answers Going, Maybe or Can't go. A sign-up list
 * ("Who's bringing what?") has a name, the day it's for if it has one (the lines people take then show on their Planner),
 * and up to 30 lines, each with how many people can take it.
 */
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NewPostEvent, NewSignupSlot } from '../api/connect';
import { schoolToday } from '../calendar/past';
import { DateField, TimeField } from '../forms/DateTimeField';
import { Button, C, Input, P, s, useBottomInset } from '../ui';

export const SIGNUP_MAX_LINES = 30;
const SPOTS_MAX = 50;

function Sheet({ title, onClose, children, footer, closeLabel }: {
  title: string; onClose: () => void; children: ReactNode; footer: ReactNode; closeLabel: string;
}) {
  const bottom = useBottomInset();
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: '#0008' }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable accessibilityRole="button" style={{ flex: 1, minHeight: 60 }} onPress={onClose} accessibilityLabel="Close" />
        <View style={[s.sheet, { maxHeight: '90%', backgroundColor: C.card, borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden' }]}>
          <View style={[s.row, { justifyContent: 'space-between', padding: 16, paddingBottom: 8 }]}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }} accessibilityRole="header">{title}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={closeLabel}>
              <Ionicons name="close" size={24} color={C.muted} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 8, gap: 10 }}>
            {children}
          </ScrollView>
          <View style={{ padding: 16, paddingTop: 8, paddingBottom: 16 + bottom, gap: 6, borderTopWidth: 1, borderTopColor: C.line }}>
            {footer}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function EventSheet({ onClose, onSend, note }: {
  onClose: () => void; onSend: (title: string, event: NewPostEvent, details: string) => Promise<unknown>; note?: string;
}) {
  const [title, setTitle] = useState('');
  const [day, setDay] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [place, setPlace] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const badEnd = !!end && (!start || end <= start);
  const ready = !!title.trim() && !!day && !badEnd && !busy;
  const send = () => {
    setBusy(true);
    onSend(title.trim(), {
      startsOn: day, ...(start ? { startTime: start } : {}), ...(end ? { endTime: end } : {}), ...(place.trim() ? { location: place.trim() } : {}),
    }, details.trim()).finally(() => setBusy(false));
  };
  return (
    <Sheet title="New event" onClose={onClose} closeLabel="Cancel the event" footer={
      <>
        <Button label={busy ? 'Sending…' : 'Send event'} onPress={send} disabled={!ready} />
        {!!note && <P muted>{note}</P>}
      </>
    }>
      <Input value={title} onChangeText={setTitle} placeholder="What’s happening? (Team dinner)" maxLength={200} autoFocus
        accessibilityLabel="Event name" />
      <DateField label="Day" value={day} onChange={setDay} min={schoolToday()} />
      <View style={[s.row, { gap: 10, alignItems: 'flex-start' }]}>
        <View style={{ flex: 1 }}><TimeField label="Starts" value={start} onChange={setStart} optional initial="18:00" /></View>
        <View style={{ flex: 1 }}>
          <TimeField label="Ends" value={end} onChange={setEnd} optional initial={start || '19:00'}
            error={badEnd ? (start ? 'Ends after it starts' : 'Pick when it starts') : undefined} />
        </View>
      </View>
      <Input value={place} onChangeText={setPlace} placeholder="Where (optional)" maxLength={120} accessibilityLabel="Where" />
      <Input value={details} onChangeText={setDetails} placeholder="Anything else to know (optional)" maxLength={1000} multiline
        accessibilityLabel="Details" style={{ minHeight: 70 }} />
      <P muted>Everyone in the group can answer Going, Maybe or Can’t go.</P>
    </Sheet>
  );
}

type Line = { key: number; label: string; spots: number };

export function SignupSheet({ onClose, onSend, note }: {
  onClose: () => void; onSend: (title: string, slots: NewSignupSlot[], day?: string) => Promise<unknown>; note?: string;
}) {
  const [title, setTitle] = useState('');
  const [day, setDay] = useState('');
  const [lines, setLines] = useState<Line[]>([{ key: 1, label: '', spots: 1 }, { key: 2, label: '', spots: 1 }]);
  const [busy, setBusy] = useState(false);
  const filled = lines.filter((l) => l.label.trim());
  const ready = !!title.trim() && filled.length > 0 && !busy;
  const change = (key: number, part: Partial<Line>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...part } : l)));
  const add = () => setLines([...lines, { key: Math.max(0, ...lines.map((l) => l.key)) + 1, label: '', spots: 1 }]);
  const send = () => {
    setBusy(true);
    onSend(title.trim(), filled.map((l) => ({ label: l.label.trim(), spots: l.spots })), day || undefined).finally(() => setBusy(false));
  };
  return (
    <Sheet title="New sign-up list" onClose={onClose} closeLabel="Cancel the list" footer={
      <>
        <Button label={busy ? 'Sending…' : 'Send list'} onPress={send} disabled={!ready} />
        {!!note && <P muted>{note}</P>}
      </>
    }>
      <Input value={title} onChangeText={setTitle} placeholder="What’s it for? (Class party: who’s bringing what?)" maxLength={200} autoFocus
        accessibilityLabel="List name" />
      <DateField label="When is it for?" value={day} onChange={setDay} min={schoolToday()} optional
        hint="Optional. With a day, what people take shows on their Planner." />
      <Text style={{ fontSize: 13, fontWeight: '800', color: C.muted, marginTop: 4 }}>WHAT’S NEEDED</Text>
      {lines.map((l, i) => (
        <View key={l.key} style={[s.row, { gap: 8 }]}>
          <Input value={l.label} onChangeText={(t) => change(l.key, { label: t })} placeholder={i === 0 ? 'Cupcakes' : i === 1 ? 'Juice boxes' : `Thing ${i + 1}`}
            maxLength={80} accessibilityLabel={`Line ${i + 1}`} style={{ flex: 1 }} />
          <Spots value={l.spots} onChange={(n) => change(l.key, { spots: n })} line={i + 1} />
          {lines.length > 1 && (
            <Pressable onPress={() => setLines(lines.filter((x) => x.key !== l.key))} hitSlop={8} accessibilityRole="button"
              accessibilityLabel={`Remove line ${i + 1}`}>
              <Ionicons name="close-circle" size={22} color={C.muted} />
            </Pressable>
          )}
        </View>
      ))}
      {lines.length < SIGNUP_MAX_LINES && (
        <Pressable onPress={add} accessibilityRole="button" style={[s.row, { gap: 6, paddingVertical: 6 }]}>
          <Ionicons name="add-circle-outline" size={20} color={C.primary} />
          <Text style={{ color: C.primary, fontWeight: '700' }}>Add a line</Text>
        </Pressable>
      )}
      <P muted>The number is how many people can take a line (two people bringing drinks, say).</P>
    </Sheet>
  );
}

/** How many people can take a line: − n + */
function Spots({ value, onChange, line }: { value: number; onChange: (n: number) => void; line: number }) {
  const step = (d: number) => onChange(Math.max(1, Math.min(SPOTS_MAX, value + d)));
  const btn = (d: number, icon: 'remove' | 'add', label: string, off: boolean) => (
    <Pressable onPress={() => step(d)} disabled={off} hitSlop={6} accessibilityRole="button" accessibilityLabel={label}
      style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg, opacity: off ? 0.4 : 1 }}>
      <Ionicons name={icon} size={16} color={C.ink} />
    </Pressable>
  );
  return (
    <View style={[s.row, { gap: 4 }]} accessibilityLabel={`Line ${line}: ${value} ${value === 1 ? 'person' : 'people'}`}>
      {btn(-1, 'remove', `Fewer people for line ${line}`, value <= 1)}
      <Text style={{ minWidth: 18, textAlign: 'center', fontWeight: '800', color: C.ink }}>{value}</Text>
      {btn(1, 'add', `More people for line ${line}`, value >= SPOTS_MAX)}
    </View>
  );
}
