/**
 * Staff side of the car line: arrivals appear live with pickup numbers; tap when each child is in the car. Under them,
 * who's on the way ("I'm on my way"), soonest first with when they'll arrive. Big screen opens the board for a TV, For students the display
 * where children line up (app/carline-inside.tsx); the
 * traffic flow map is at the bottom. "Live" shows only while changes are coming in (freshness in freshLine.ts); a confirmed
 * pickup moves down at once, and one that's refused loads the line again. Scan their code checks who has come; a child the office
 * marked can only be picked up that way (src/checkin/ReleaseCheck.tsx).
 */
import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { carlineConfirm, carlineReopen, errorText, type BoardRow, type ComingRow, type Pickup } from '../api/connect';
import { PickupNote, ReleaseCheck } from '../checkin/ReleaseCheck';
import { useFlags } from '../checkin/useFlags';
import { C, Card, P, s, HEADING_GROWS } from '../ui';
import { clock, gradeLabel, minutesSince } from './format';
import type { freshness } from './freshLine';
import { distanceLabel } from './location';
import { comingIn, comingOrder, minutesUntil } from './onTheWay';
import { TrafficFlow } from './TrafficFlow';
import { VehicleIcon } from './VehicleIcon';

const GREEN = '#15803D';
const AMBER = '#B45309';

export function DutyView({ board, coming, fresh, inside, onSaved, onFailed }: {
  board: BoardRow[]; coming: ComingRow[]; fresh: ReturnType<typeof freshness>;
  /** Staff may open the display for students (not a sub on duty). */
  inside: boolean;
  /** The pickup as the school has it now; `onFailed`: it was refused, or no answer came back, so what's shown may be wrong. */
  onSaved: (p: Pickup) => void; onFailed: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const waiting = board.filter((p) => p.status === 'waiting');
  const done = board.filter((p) => p.status === 'picked_up').sort((a, b) => (b.pickedUpAt ?? '').localeCompare(a.pickedUpAt ?? ''));
  const onWay = comingOrder(coming, now);
  const [flags, loadFlags] = useFlags(waiting.map((p) => p.studentId).join());
  const [checking, setChecking] = useState<string | null>(null);   // the car whose driver is being checked
  const run = (id: string, fn: () => Promise<Pickup>) => {
    setBusy(id);
    return fn().then((p) => { setChecking(null); onSaved(p); }, (e) => { onFailed(); loadFlags(); Alert.alert('Car line', errorText(e)); }).finally(() => setBusy(null));
  };

  return (
    <View style={{ gap: 12 }}>
      <View style={[s.row, { justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 6 }]}>
        <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ fontSize: 22, fontWeight: '800', color: C.ink }}>{waiting.length} waiting</Text>
        <View style={[s.row, { gap: 14 }]}>
          <Pressable onPress={() => router.push('/carline-board')} accessibilityRole="button" hitSlop={8} style={[s.row, { gap: 5 }]}>
            <Ionicons name="tv-outline" size={18} color={C.primary} />
            <Text style={{ color: C.primary, fontWeight: '700' }}>Big screen</Text>
          </Pressable>
          {inside && (
            <Pressable onPress={() => router.push('/carline-inside')} accessibilityRole="button" accessibilityLabel="Pickup display for students" hitSlop={8} style={[s.row, { gap: 5 }]}>
              <Ionicons name="people-outline" size={18} color={C.primary} />
              <Text style={{ color: C.primary, fontWeight: '700' }}>For students</Text>
            </Pressable>
          )}
          <View style={s.row}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: fresh.state === 'stale' ? AMBER : fresh.state === 'live' ? GREEN : C.muted }} />
            <Text style={{ color: fresh.state === 'stale' ? AMBER : C.muted, fontSize: 13, fontWeight: fresh.state === 'stale' ? '700' : '400' }}>{fresh.label}</Text>
          </View>
        </View>
      </View>

      {waiting.length === 0 && <Card><P muted>No one is waiting right now. Parents show up here as soon as they announce.</P></Card>}
      {waiting.map((p) => {
        const mins = minutesSince(p.arrivedAt, now);
        return (
          <Card key={p.id} style={{ gap: 10 }}>
            <View style={[s.row, { gap: 12, alignItems: 'center' }]}>
              <View style={{ minWidth: 76, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 8, borderRadius: 12, backgroundColor: C.primary }}>
                <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>PICKUP #</Text>
                <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ color: '#fff', fontSize: 30, fontWeight: '900' }}>{p.number ?? '—'}</Text>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 20, fontWeight: '800', color: C.ink }}>{p.name}</Text>
                {!!p.vehicle && (
                  <View style={[s.row, { gap: 8 }]} accessibilityLabel={`Arriving in a ${p.vehicle}`}>
                    <VehicleIcon kind={p.vehicleKind} color={p.vehicleColor} size={24} />
                    <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink, flexShrink: 1 }}>{p.vehicle}</Text>
                  </View>
                )}
                <P muted>{[gradeLabel(p.grade), p.parent && `Driver: ${p.parent}`].filter(Boolean).join(' · ')}</P>
                <P muted>
                  {clock(p.arrivedAt)}{p.via === 'arrival' ? ' (automatic)' : ''} · {mins < 1 ? 'just now' : `${mins} min`}
                  {p.distanceM != null ? ` · ${distanceLabel(p.distanceM)} away` : ''}
                </P>
              </View>
            </View>
            {checking === p.id ? (
              <ReleaseCheck child={{ id: p.studentId, name: p.name }} note={flags[p.studentId]} onRelease={() => run(p.id, () => carlineConfirm(p.id))} />
            ) : flags[p.studentId] ? <PickupNote note={flags[p.studentId]} /> : (
              <Pressable disabled={busy === p.id} onPress={() => run(p.id, () => carlineConfirm(p.id))} accessibilityRole="button"
                style={({ pressed }) => [s.btn, { backgroundColor: GREEN, paddingVertical: 14, flexDirection: 'row', justifyContent: 'center', gap: 8 },
                  (pressed || busy === p.id) && { opacity: 0.7 }]}>
                <Ionicons name="checkmark-circle" size={22} color="#fff" />
                <Text style={[s.btnT, { fontSize: 17 }]}>Picked up</Text>
              </Pressable>
            )}
            <Pressable onPress={() => setChecking(checking === p.id ? null : p.id)} accessibilityRole="button" hitSlop={6}
              accessibilityLabel={checking === p.id ? 'Close' : `Check who is taking ${p.name}`} style={[s.row, { gap: 6, justifyContent: 'center', paddingVertical: 4 }]}>
              <Ionicons name={checking === p.id ? 'close' : 'qr-code-outline'} size={16} color={C.primary} />
              <Text style={{ color: C.primary, fontWeight: '700' }}>{checking === p.id ? 'Close' : 'Check who’s here'}</Text>
            </Pressable>
          </Card>
        );
      })}

      {onWay.length > 0 && (
        <>
          <View style={[s.row, { gap: 6, marginTop: 8 }]}>
            <Ionicons name="navigate" size={14} color={C.primary} />
            <Text style={{ fontSize: 12, fontWeight: '700', color: C.primary }}>ON THE WAY ({onWay.length})</Text>
          </View>
          {onWay.map((c) => <Coming key={c.id} c={c} now={now} />)}
        </>
      )}

      {done.length > 0 && (
        <>
          <Text style={{ fontSize: 12, fontWeight: '700', color: C.muted, marginTop: 8 }}>PICKED UP TODAY ({done.length})</Text>
          {done.map((p) => (
            <Card key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Ionicons name="checkmark-done-circle" size={24} color={GREEN} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: C.ink }}>#{p.number ?? '—'} · {p.name}</Text>
                <P muted>{p.pickedUpAt ? clock(p.pickedUpAt) : ''}{p.pickedUpBy ? ` · by ${p.pickedUpBy}` : ''}</P>
              </View>
              <Text accessibilityRole="button" style={{ color: C.primary, fontWeight: '600' }} onPress={() => run(p.id, () => carlineReopen(p.id))}>Undo</Text>
            </Card>
          ))}
        </>
      )}

      <TrafficFlow />
    </View>
  );
}

/** Someone on their way: the pickup number outlined (they aren't in line yet), what to look for, and when. */
function Coming({ c, now }: { c: ComingRow; now: number }) {
  const soon = minutesUntil(c.eta, now) < 1;
  return (
    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View accessible accessibilityLabel={`Pickup number ${c.number ?? 'none'}`} style={{ minWidth: 64, alignItems: 'center', paddingVertical: 6, paddingHorizontal: 6, borderRadius: 12, borderWidth: 2, borderColor: C.primary }}>
        <Text style={{ color: C.primary, fontSize: 9, fontWeight: '700' }}>PICKUP #</Text>
        <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ color: C.primary, fontSize: 22, fontWeight: '900' }}>{c.number ?? '—'}</Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 17, fontWeight: '800', color: C.ink }}>{c.name}</Text>
        {!!c.vehicle && (
          <View style={[s.row, { gap: 6 }]}>
            <VehicleIcon kind={c.vehicleKind} color={c.vehicleColor} size={20} />
            <Text style={{ fontWeight: '600', color: C.ink, flexShrink: 1 }}>{c.vehicle}</Text>
          </View>
        )}
        <P muted>{[gradeLabel(c.grade), c.driver && `Driver: ${c.driver}`].filter(Boolean).join(' · ')}</P>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ fontSize: 12, color: C.muted, fontWeight: '600' }}>about</Text>
        <Text style={{ fontSize: 20, fontWeight: '800', color: C.ink, fontVariant: ['tabular-nums'] }}>{clock(c.eta)}</Text>
        <Text style={{ fontSize: 13, fontWeight: '700', color: soon ? '#B45309' : C.primary }}>{comingIn(c.eta, now)}</Text>
      </View>
    </Card>
  );
}
