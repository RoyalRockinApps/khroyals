/**
 * Group Chat's events and sign-up lists, drawn inside the message (and on a forum post's card). An event shows its day,
 * times and place with Going / Maybe / Can't go and who's going; a sign-up list ("Who's bringing what?") shows each line
 * with its spots and who took them, and a button to take one or give it back, and the day it's for if it has one (once
 * that day is over, nobody takes a line). The list's author and the group's moderators take someone else off with the ×
 * by their name. Answering and taking lines need the group's react setting. What someone answers Going or Maybe to, and
 * the lines they take, show on their Planner (my_chat_plans, src/info/plan.ts).
 */
import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { errorText, eventRsvp, signupClaim, signupUnclaim } from '../api/connect';
import { isPastDay } from '../calendar/past';
import { dateLabel, timeLabel } from '../forms/dates';
import { C, s } from '../ui';
import type { Post, PostEvent, RsvpAnswer, SignupSlot } from './types';

const WIDTH = 248;
const ANSWERS: { key: RsvpAnswer; label: string; icon: 'checkmark-circle' | 'help-circle' | 'close-circle'; color: string }[] = [
  { key: 'going', label: 'Going', icon: 'checkmark-circle', color: '#047857' },
  { key: 'maybe', label: 'Maybe', icon: 'help-circle', color: '#B45309' },
  { key: 'no', label: 'Can’t go', icon: 'close-circle', color: '#B42318' },
];
const fail = (e: unknown) => Alert.alert('Couldn’t do that', errorText(e));

/** "Mon, Dec 8 · 6:00 PM–8:00 PM" */
export function eventWhen(e: Pick<PostEvent, 'startsOn' | 'startTime' | 'endTime'>): string {
  const day = dateLabel(e.startsOn).replace(/, \d{4}$/, '');
  const time = e.startTime ? `${timeLabel(e.startTime)}${e.endTime ? `–${timeLabel(e.endTime)}` : ''}` : 'All day';
  return `${day} · ${time}`;
}

const monthDay = (v: string) => {
  const [y, m, d] = v.split('-').map(Number);
  return { month: new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short' }).toUpperCase(), day: String(d) };
};

export function EventCard({ p, event, canAnswer, onChange }: { p: Post; event: PostEvent; canAnswer: boolean; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const over = isPastDay(event.startsOn);
  const { month, day } = monthDay(event.startsOn);
  const answer = (a: RsvpAnswer) => {
    setBusy(true);
    eventRsvp(p.id, event.mine === a ? null : a).then(onChange).catch(fail).finally(() => setBusy(false));
  };
  const counts = [event.going && `${event.going} going`, event.maybe && `${event.maybe} maybe`, event.no && `${event.no} can’t go`]
    .filter(Boolean).join(' · ');
  return (
    <View style={{ width: WIDTH, backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.outline, padding: 10, gap: 8 }}>
      <View style={[s.row, { gap: 10, alignItems: 'center' }]}>
        <View style={{ width: 46, borderRadius: 10, overflow: 'hidden', borderWidth: 1, borderColor: C.outline, alignItems: 'center' }}
          accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={{ width: '100%', textAlign: 'center', backgroundColor: '#B42318', color: '#fff', fontSize: 11, fontWeight: '800', paddingVertical: 1 }}>{month}</Text>
          <Text style={{ fontSize: 20, fontWeight: '800', color: C.ink, paddingVertical: 2 }}>{day}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontWeight: '800', color: C.ink }}>{eventWhen(event)}</Text>
          {!!event.location && (
            <View style={[s.row, { gap: 4 }]}>
              <Ionicons name="location-outline" size={14} color={C.muted} />
              <Text style={{ color: C.muted, fontSize: 13, flex: 1 }} numberOfLines={2}>{event.location}</Text>
            </View>
          )}
        </View>
      </View>
      {!!counts && <Text style={{ color: C.muted, fontSize: 13, fontWeight: '700' }}>{counts}</Text>}
      {over ? (
        <Text style={{ color: C.muted, fontSize: 13 }}>This event is over.</Text>
      ) : canAnswer && (
        <View style={[s.row, { gap: 6 }]}>
          {ANSWERS.map((a) => {
            const on = event.mine === a.key;
            return (
              <Pressable key={a.key} onPress={() => answer(a.key)} disabled={busy} accessibilityRole="button"
                accessibilityState={{ selected: on, disabled: busy }} accessibilityLabel={on ? `${a.label}, your answer. Tap to take it back` : a.label}
                style={({ pressed }) => [{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3, paddingVertical: 7,
                  borderRadius: 999, borderWidth: 1, borderColor: on ? a.color : C.outline, backgroundColor: on ? `${a.color}1A` : C.card },
                  pressed && { opacity: 0.7 }]}>
                {on && <Ionicons name={a.icon} size={14} color={a.color} />}
                <Text style={{ fontSize: 13, fontWeight: '800', color: on ? a.color : C.ink }} numberOfLines={1}>{a.label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {event.goingNames.length > 0 && (
        <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={2}>
          Going: {event.goingNames.slice(0, 6).join(', ')}{event.goingNames.length > 6 ? ` and ${event.goingNames.length - 6} more` : ''}
        </Text>
      )}
    </View>
  );
}

export function SignupList({ p, slots, meId, canTake, canManage, onChange }: {
  p: Post; slots: SignupSlot[]; meId: string | null; canTake: boolean; canManage: boolean; onChange: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = (slot: string, fn: () => Promise<unknown>) => {
    setBusy(slot);
    fn().then(onChange).catch(fail).finally(() => setBusy(null));
  };
  const takeOff = (slot: SignupSlot, person: { id: string; name: string }) => Alert.alert(`Take ${person.name} off “${slot.label}”?`,
    'They can sign up again while there’s a spot.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Take off', style: 'destructive', onPress: () => run(slot.id, () => signupUnclaim(slot.id, person.id)) },
    ]);
  const taken = slots.reduce((n, sl) => n + sl.people.length, 0);
  const spots = slots.reduce((n, sl) => n + sl.spots, 0);
  const over = !!p.listDay && isPastDay(p.listDay);
  const open = canTake && !over;
  return (
    <View style={{ width: WIDTH, backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.outline, overflow: 'hidden' }}
      accessibilityLabel={`Sign-up list for ${p.title ?? 'this'}`}>
      <View style={[s.row, { gap: 6, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: `${C.primary}10` }]}>
        <Ionicons name="list" size={15} color={C.primary} />
        <Text style={{ flex: 1, fontSize: 12, fontWeight: '800', color: C.primary }}>SIGN-UP LIST</Text>
        <Text style={{ fontSize: 12, fontWeight: '700', color: C.muted }}>{taken} of {spots} taken</Text>
      </View>
      {!!p.listDay && (
        <View style={[s.row, { gap: 5, paddingHorizontal: 10, paddingTop: 7 }]}>
          <Ionicons name="calendar-outline" size={14} color={over ? C.muted : C.primary} />
          <Text style={{ fontSize: 13, fontWeight: '700', color: over ? C.muted : C.ink }}>
            {over ? 'This list’s day has passed.' : `For ${dateLabel(p.listDay).replace(/, \d{4}$/, '')}`}
          </Text>
        </View>
      )}
      {slots.map((slot, i) => {
        const mine = !!meId && slot.people.some((x) => x.id === meId);
        const full = slot.people.length >= slot.spots;
        return (
          <View key={slot.id} style={{ paddingHorizontal: 10, paddingVertical: 8, gap: 5, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
            <View style={[s.row, { gap: 8 }]}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: C.ink }}>{slot.label}</Text>
                <Text style={{ color: C.muted, fontSize: 12 }}>{slot.spots === 1 ? (full ? 'Taken' : '1 spot') : `${slot.people.length} of ${slot.spots}`}</Text>
              </View>
              {open && (mine || !full) && (
                <Pressable onPress={() => run(slot.id, () => (mine ? signupUnclaim(slot.id) : signupClaim(slot.id)))} disabled={busy === slot.id}
                  accessibilityRole="button" accessibilityLabel={mine ? `Give back ${slot.label}` : `Take ${slot.label}`}
                  style={({ pressed }) => [{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999,
                    backgroundColor: mine ? C.card : C.primary, borderWidth: 1, borderColor: mine ? C.outline : C.primary },
                    (pressed || busy === slot.id) && { opacity: 0.6 }]}>
                  <Text style={{ fontWeight: '800', fontSize: 13, color: mine ? C.ink : '#fff' }}>{mine ? 'Give back' : 'I’ll take it'}</Text>
                </Pressable>
              )}
            </View>
            {slot.people.length > 0 && (
              <View style={[s.row, { flexWrap: 'wrap', gap: 5 }]}>
                {slot.people.map((person) => {
                  const me = person.id === meId;
                  return (
                    <View key={person.id} style={[s.row, { gap: 3, paddingLeft: 8, paddingRight: canManage && !me ? 4 : 8, paddingVertical: 2,
                      borderRadius: 999, backgroundColor: me ? `${C.primary}1A` : C.bg }]}>
                      <Text style={{ fontSize: 12, fontWeight: '700', color: me ? C.primary : C.ink }}>{me ? 'You' : person.name}</Text>
                      {canManage && !me && (
                        <Pressable onPress={() => takeOff(slot, person)} hitSlop={8} accessibilityRole="button"
                          accessibilityLabel={`Take ${person.name} off ${slot.label}`}>
                          <Ionicons name="close-circle" size={15} color={C.muted} />
                        </Pressable>
                      )}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
