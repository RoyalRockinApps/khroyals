/** Delivery policy, independent of Deno/Supabase so failures can be tested locally. */
export type Note = {
  id: string; title: string; body: string; data: Record<string, unknown>;
  push_claim_id: string; push_remaining: string[];
};
/** What Expo said about one phone: the ticket to ask about later, or why it refused. */
export type PushResult = { token: string; ticket: string | null; error: string | null };
/** What Apple or Google did with a push Expo took: no error when they took it too. */
export type ReceiptResult = { ticket: string; error: string | null };
export type DeliveryStore = {
  progress: (note: Note, processed: string[], sent: number, error: string | undefined, results: PushResult[]) => Promise<boolean>;
  release: (note: Note, error?: string) => Promise<void>;
  removeDead: (tokens: string[]) => Promise<void>;
};
export type ReceiptStore = {
  /** The next tickets to ask about (none: nothing is due). */
  claim: () => Promise<string[]>;
  save: (results: ReceiptResult[]) => Promise<void>;
};
type Ticket = { status: 'ok' | 'error'; id?: string; details?: { error?: string }; message?: string };
const EXPO = 'https://exp.host/--/api/v2/push/send';
const RECEIPTS = 'https://exp.host/--/api/v2/push/getReceipts';

/** Alerts use the phone's "Emergency alerts" channel (src/alerts/loudness.ts: alarm volume, lock screen). */
function loudness(n: Note) {
  if (!n.data.alertId) return { sound: 'default', channelId: 'default' };
  const critical = n.data.level === 'critical';
  return {
    sound: critical ? { critical: true, name: 'default', volume: 1 } : 'default',
    interruptionLevel: critical ? 'critical' : 'time-sensitive', channelId: 'emergency', priority: 'high',
  };
}

const known = (t: unknown): t is Ticket => !!t && typeof t === 'object' && 'status' in t && (t.status === 'ok' || t.status === 'error');

function tickets(value: unknown, expected: number): Ticket[] {
  if (!value || typeof value !== 'object' || !('data' in value) || !Array.isArray(value.data)
      || value.data.length !== expected || !value.data.every(known)) {
    throw new Error('Expo returned an invalid ticket response.');
  }
  return value.data as Ticket[];
}

/** Accepted batches are checkpointed; a retry sends only the remaining devices. */
export async function deliver(note: Note, store: DeliveryStore, request: typeof fetch = fetch): Promise<number> {
  let sent = 0;
  let retry: string | undefined;
  try {
    for (let i = 0; i < note.push_remaining.length; i += 100) {
      const batch = note.push_remaining.slice(i, i + 100);
      const response = await request(EXPO, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify(batch.map((to) => ({ to, ...loudness(note), title: note.title, body: note.body,
          data: { ...note.data, notificationId: note.id } }))),
      });
      if (!response.ok) throw new Error(`Expo returned HTTP ${response.status}.`);
      const result = tickets(await response.json(), batch.length);
      const results: PushResult[] = [], dead: string[] = [];
      let accepted = 0, permanent: string | undefined;
      result.forEach((ticket, index) => {
        const token = batch[index], error = ticket.details?.error;
        if (ticket.status === 'ok') { accepted++; results.push({ token, ticket: ticket.id ?? null, error: null }); }
        else if (error === 'DeviceNotRegistered') { dead.push(token); results.push({ token, ticket: null, error }); }
        else if (error && ['MessageTooBig', 'InvalidCredentials', 'MismatchSenderId'].includes(error)) {
          results.push({ token, ticket: null, error }); permanent = error;
        } else retry = error ?? 'Expo rejected a push ticket.';
      });
      if (!await store.progress(note, results.map((r) => r.token), accepted, permanent, results)) return sent;
      sent += accepted;
      if (dead.length) await store.removeDead(dead);
    }
  } catch (error) {
    retry = error instanceof Error ? error.message : String(error);
  }
  await store.release(note, retry);
  return sent;
}

/**
 * Asks Expo what Apple and Google did with the pushes that are due, up to 1,000 at a time. One with no answer yet is left out
 * of Expo's reply and stays waiting: the database asks about it again later. Returns how many got an answer. Only Expo's
 * error codes are kept, never its messages (they carry the phone's push token).
 */
export async function checkReceipts(store: ReceiptStore, request: typeof fetch = fetch): Promise<number> {
  let answered = 0;
  for (let batch = 0; batch < 10; batch++) {
    const ids = await store.claim();
    if (!ids.length) break;
    const response = await request(RECEIPTS, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000), body: JSON.stringify({ ids }),
    });
    if (!response.ok) throw new Error(`Expo returned HTTP ${response.status} for receipts.`);
    const value = await response.json();
    const data = value && typeof value === 'object' && !Array.isArray(value.data) ? value.data : null;
    if (!data || typeof data !== 'object') throw new Error('Expo returned an invalid receipt response.');
    const results = ids.filter((id) => known(data[id])).map((id): ReceiptResult => {
      const r = data[id] as Ticket;
      return { ticket: id, error: r.status === 'ok' ? null : r.details?.error ?? 'Rejected' };
    });
    if (results.length) await store.save(results);
    answered += results.length;
  }
  return answered;
}
