/**
 * Pieces of College & Career (app/college): a test or event card, a scholarship or grant card, a checklist step, a
 * transcript request, and a student's progress row for the counselors. The order and words have no app imports beyond
 * types, so tests run them (src/college/lists.ts).
 */
import { Linking, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { CollegeDate, CollegeOpportunity, CollegeProgress, CollegeStep, OpportunityStatus, TranscriptRequest } from '../api/connect';
import { GOLD, NAVY } from '../sports/ui';
import { C, Chip, P, rowActions, s } from '../ui';
import { KIND_LABEL, MARK_LABEL, METHOD_LABEL, OPPORTUNITY_LABEL, STATUS_LABEL, activityLine, deadlineLine, progressLine, registerLine, yearShare } from './lists';

const GREEN = '#15803D';
const RED = '#B42318';
const ICON = { test: 'create-outline', event: 'calendar-outline' } as const;
const AMBER = '#B54708';
export const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function DateCard({ d, today, onPress }: { d: CollegeDate; today: string; onPress?: () => void }) {
  const reg = registerLine(d, today);
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessible={!!onPress} accessibilityRole={onPress ? 'button' : undefined}
      {...rowActions(!!d.link && { label: 'Learn more', run: () => { Linking.openURL(d.link!); } })}
      style={({ pressed }) => [{ backgroundColor: C.card, borderRadius: 16, borderWidth: 1, borderColor: C.outline, padding: 14, gap: 6 }, pressed && { opacity: 0.85 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: NAVY, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={ICON[d.kind] ?? 'calendar-outline'} size={20} color={GOLD} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 16, fontWeight: '900', color: NAVY }}>{d.title}</Text>
          <Text style={{ color: C.muted, fontWeight: '600' }}>{KIND_LABEL[d.kind] ?? 'Date'} · {longDay(d.day)}</Text>
        </View>
      </View>
      {reg && <Text style={{ fontWeight: '800', color: reg.urgent ? RED : C.ink }}>{reg.text}</Text>}
      {!!d.details && <P>{d.details}</P>}
      {!!d.link && <Text style={{ color: C.primary, fontWeight: '700' }} accessibilityRole="link" onPress={() => Linking.openURL(d.link!)}>Learn more ↗</Text>}
    </Pressable>
  );
}

export function StepRow({ step, onToggle, onPress }: { step: CollegeStep; onToggle?: () => void; onPress?: () => void }) {
  const done = !!step.doneAt;
  return (
    <Pressable onPress={onPress ?? onToggle} disabled={!onPress && !onToggle} accessibilityRole={onToggle ? 'checkbox' : onPress ? 'button' : undefined}
      accessibilityState={onToggle ? { checked: done } : undefined}
      style={({ pressed }) => [{ flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 8 }, pressed && { opacity: 0.7 }]}>
      <Ionicons name={done ? 'checkmark-circle' : 'ellipse-outline'} size={26} color={done ? GREEN : onToggle ? NAVY : C.muted} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontWeight: '800', color: C.ink, textDecorationLine: done ? 'line-through' : 'none' }}>{step.title}</Text>
        {!!step.details && <Text style={{ color: C.muted }}>{step.details}</Text>}
      </View>
    </Pressable>
  );
}

export function RequestCard({ r, children }: { r: TranscriptRequest; children?: React.ReactNode }) {
  const tint = r.status === 'sent' ? GREEN : r.status === 'cancelled' ? C.muted : GOLD;
  return (
    <View style={{ backgroundColor: C.card, borderRadius: 16, borderWidth: 1, borderColor: C.outline, padding: 14, gap: 6, borderLeftWidth: 5, borderLeftColor: tint,
      opacity: r.status === 'cancelled' ? 0.6 : 1 }}>
      <View style={[s.row, { gap: 8 }]}>
        <Text style={{ flex: 1, fontSize: 16, fontWeight: '900', color: NAVY }}>{r.student ? `${r.student} → ${r.sendTo}` : r.sendTo}</Text>
        <Chip label={STATUS_LABEL[r.status]} color={r.status === 'sent' ? GREEN : r.status === 'cancelled' ? C.muted : '#92400E'} />
      </View>
      <Text style={{ color: C.muted }}>
        {[r.grade ? `${r.grade}th grade` : null, METHOD_LABEL[r.method], r.address || null, r.neededBy ? `needed by ${longDay(r.neededBy)}` : null].filter(Boolean).join(' · ')}
      </Text>
      {!!r.note && <P>{r.note}</P>}
      {r.status === 'sent' && <Text style={{ color: GREEN, fontWeight: '700' }}>Sent{r.handledAt ? ` ${longDay(r.handledAt.slice(0, 10))}` : ''}{r.counselorNote ? `: ${r.counselorNote}` : ''}</Text>}
      {children}
    </View>
  );
}

/** A student's mark on a scholarship or grant: Applied (gold) or Won (green). */
export function MarkChip({ status }: { status: OpportunityStatus }) {
  return <Chip label={MARK_LABEL[status]} color={status === 'awarded' ? GREEN : '#92400E'} />;
}

/**
 * A scholarship or grant: kind and amount, the deadline (red within a week), what it's for, the link, the student's mark,
 * and `below` (the student's buttons, or the counselors' who-it's-for and who applied). Tapping opens it (`onPress`).
 */
export function OpportunityCard({ o, today, status, sub, onPress, children }: {
  o: Pick<CollegeOpportunity, 'kind' | 'title' | 'amount' | 'deadline' | 'link' | 'details'>; today: string; status?: OpportunityStatus | null;
  sub?: string | null; onPress?: () => void; children?: React.ReactNode;
}) {
  const due = deadlineLine(o.deadline, today);
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessible={!!onPress} accessibilityRole={onPress ? 'button' : undefined}
      {...rowActions(!!o.link && { label: 'Learn more', run: () => { Linking.openURL(o.link!); } })}
      style={({ pressed }) => [{ backgroundColor: C.card, borderRadius: 16, borderWidth: 1, borderColor: C.outline, padding: 14, gap: 6 }, pressed && { opacity: 0.85 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: NAVY, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={o.kind === 'grant' ? 'ribbon-outline' : 'cash-outline'} size={20} color={GOLD} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 16, fontWeight: '900', color: NAVY }}>{o.title}</Text>
          <Text style={{ color: C.muted, fontWeight: '600' }}>{[OPPORTUNITY_LABEL[o.kind] ?? 'Scholarship', o.amount || null].filter(Boolean).join(' · ')}</Text>
        </View>
        {status && <MarkChip status={status} />}
      </View>
      <Text style={{ fontWeight: '800', color: due.urgent ? RED : due.closed ? C.muted : C.ink }}>{due.text}</Text>
      {!!sub && <Text style={{ color: C.muted, fontWeight: '600' }}>{sub}</Text>}
      {!!o.details && <P>{o.details}</P>}
      {!!o.link && <Text style={{ color: C.primary, fontWeight: '700' }} accessibilityRole="link" onPress={() => Linking.openURL(o.link!)}>Learn more ↗</Text>}
      {children}
    </Pressable>
  );
}

/** A 9th–12th grader's progress for the counselors: this year's bar, steps left from earlier years, applications. */
export function ProgressRow({ p, onPress }: { p: CollegeProgress; onPress: () => void }) {
  const share = yearShare(p);
  const more = activityLine(p);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${p.name}, ${p.grade}th grade. ${progressLine(p)}${more ? `. ${more}` : ''}`}
      style={({ pressed }) => [s.card, { gap: 6 }, pressed && { opacity: 0.85 }]}>
      <View style={[s.row, { gap: 8 }]}>
        <Text style={{ flex: 1, fontWeight: '800', color: C.ink, fontSize: 16 }}>{p.name}</Text>
        <Text style={{ color: C.muted, fontWeight: '700' }}>{p.grade}th</Text>
        <Ionicons name="chevron-forward" size={18} color={C.muted} />
      </View>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: C.bg, overflow: 'hidden' }}>
        <View style={{ width: `${Math.round(share * 100)}%`, height: 8, borderRadius: 4, backgroundColor: share >= 1 ? GREEN : NAVY }} />
      </View>
      <Text style={{ color: p.behind ? AMBER : C.muted, fontWeight: p.behind ? '700' : '400' }}>{progressLine(p)}</Text>
      {more && <Text style={{ color: C.muted }}>{more}</Text>}
    </Pressable>
  );
}
