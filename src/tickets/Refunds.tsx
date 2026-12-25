/**
 * Refunds on Sell tickets, for the activity's leaders: each order with its tickets, some or all of them sent back to the
 * card (the tickets stop working at once), and everyone in one go when the event was cancelled.
 */
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { errorText, refundTickets, type TicketEvent, type TicketSale } from '../api/connect';
import { centsOf, money, owed, refundable, refundLabel, refundOutcome, ticketCount } from './labels';
import { ask, Button, C, Card, P, s } from '../ui';

const AMBER = '#B45309';
type Said = { ok: boolean; text: string } | null;
const Note = ({ said }: { said: Said }) => said && (
  <Text accessibilityLiveRegion="polite" style={{ color: said.ok ? '#15803D' : C.danger, fontWeight: '700' }}>{said.text}</Text>
);

/** Sends the refund once at a time and says how it went. */
function useRefund(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  const send = async (what: Parameters<typeof refundTickets>[0]) => {
    if (busy) return;
    setBusy(true); setSaid(null);
    try { setSaid(refundOutcome(await refundTickets(what))); } catch (e) { setSaid({ ok: false, text: errorText(e) }); } finally { setBusy(false); onDone(); }
  };
  return { busy, said, send };
}

/** The event was cancelled and people still have tickets. */
export function RefundEveryone({ ev, sales, onDone }: { ev: TicketEvent; sales: TicketSale[]; onDone: () => void }) {
  const { busy, said, send } = useRefund(onDone);
  const left = owed(sales), tickets = left.flatMap(refundable), cents = centsOf(tickets);
  if (!ev.cancelled || (!left.length && !said)) return null;
  const orders = `${left.length} ${left.length === 1 ? 'order' : 'orders'}`;
  return (
    <Card style={{ borderColor: AMBER, borderWidth: 1 }}>
      <Text style={{ fontSize: 16, fontWeight: '800', color: C.ink }}>This event was cancelled</Text>
      <P>{left.length ? `${orders} (${ticketCount(tickets.length)}${cents ? `, ${money(cents)}` : ''}) not refunded yet.` : 'Everyone has been refunded.'}</P>
      {left.length > 0 && (
        <Button label={busy ? 'Refunding…' : cents ? `Refund everyone ${money(cents)}` : 'Cancel every ticket'} disabled={busy}
          onPress={() => ask('Refund everyone?', `${cents ? `${money(cents)} goes back to the cards of ${orders}` : `The tickets of ${orders} are cancelled`}, and each buyer is told. This can't be undone.`,
            'Refund everyone', () => send({ eventId: ev.eventId }))} />
      )}
      <Note said={said} />
    </Card>
  );
}

/** One order: who, what and when, and Refund. */
export function SaleCard({ o, onDone }: { o: TicketSale; onDone: () => void }) {
  const { busy, said, send } = useRefund(onDone);
  const [open, setOpen] = useState(false);
  const [off, setOff] = useState<string[]>([]);   // the tickets left out of the refund
  const left = refundable(o), chosen = o.refundDue ? left : left.filter((t) => !off.includes(t.id));
  const onWay = (o.items ?? []).some((t) => t.refund === 'asked');
  const go = () => ask(centsOf(chosen) ? `Refund ${o.buyer} ${money(centsOf(chosen))}?` : `Cancel ${o.buyer}'s ${ticketCount(chosen.length)}?`,
    `${centsOf(chosen) ? 'The money goes back to the card they paid with. ' : ''}${o.refundDue ? '' : `${ticketCount(chosen.length)} will stop working at the door. `}${o.buyer} is told. This can't be undone.`,
    refundLabel(chosen), () => { setOpen(false); setOff([]); send(o.refundDue || chosen.length === left.length ? { orderId: o.id } : { orderId: o.id, ticketIds: chosen.map((t) => t.id) }); });
  return (
    <Card style={{ gap: 4 }}>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={{ fontWeight: '800', color: C.ink, flex: 1 }}>{o.buyer}</Text>
        <Text style={{ fontWeight: '800', color: C.ink }}>{money(o.totalCents)}</Text>
      </View>
      {o.refundDue && <Text style={{ color: AMBER, fontWeight: '700' }}>Refund needed: paid after these sold out, so no tickets were given.</Text>}
      <P muted>{o.tickets} · {o.refundDue || !o.count ? '' : `${o.admitted} of ${o.count} in · `}{new Date(o.paidAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</P>
      {!!o.refundedCents && <Text style={{ color: C.muted, fontWeight: '700' }}>{`${money(o.refundedCents)} refunded${onWay ? ' (on its way)' : ''}`}</Text>}
      {!left.length && !o.refundedCents && <Text style={{ color: C.muted, fontWeight: '700' }}>Cancelled</Text>}
      {!!o.refundTrouble && <Text style={{ color: C.danger, fontWeight: '700' }}>{"The last refund didn't go through: "}{o.refundTrouble}</Text>}
      {left.length > 0 && !open && (
        <Text accessibilityRole="button" onPress={busy ? undefined : () => {
          if (o.refundDue || left.length === 1) return go();
          setOff(left.filter((t) => t.admitted).map((t) => t.id)); setOpen(true);   // one already used at the door is only refunded on purpose
        }}
          style={{ color: C.primary, fontWeight: '700', paddingVertical: 6 }}>{busy ? 'Refunding…' : centsOf(left) ? 'Refund' : 'Cancel tickets'}</Text>
      )}
      {open && (
        <View style={{ gap: 4, paddingTop: 4 }}>
          {left.map((t) => {
            const on = !off.includes(t.id);
            return (
              <Pressable key={t.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }} aria-checked={on} onPress={() => setOff((x) => (on ? [...x, t.id] : x.filter((y) => y !== t.id)))}
                style={[s.row, { gap: 10, minHeight: 40 }]}>
                <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? C.primary : C.muted} />
                <Text style={{ flex: 1, color: C.ink }}>{t.type}{t.admitted ? ' (used)' : ''}</Text>
                <Text style={{ color: C.muted }}>{money(t.priceCents)}</Text>
              </Pressable>
            );
          })}
          <Button label={chosen.length ? refundLabel(chosen) : 'Choose tickets'} disabled={!chosen.length || busy} onPress={go} />
          <Button kind="ghost" label="Not now" onPress={() => { setOpen(false); setOff([]); }} />
        </View>
      )}
      <Note said={said} />
    </Card>
  );
}
