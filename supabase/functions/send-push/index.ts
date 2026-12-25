/**
 * Called after inserts and every minute by the retry cron. Only already-queued notifications are sent; then it asks Expo what
 * became of the pushes it took earlier (their receipts).
 */
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { checkReceipts, deliver, type DeliveryStore, type ReceiptStore } from './delivery.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const store: DeliveryStore = {
  async progress(note, processed, sent, error, results) {
    const result = await db.rpc('push_progress', {
      p_id: note.id, p_claim: note.push_claim_id, p_processed: processed, p_sent: sent, p_error: error ?? null, p_results: results,
    });
    if (result.error) throw result.error;
    return result.data === true;
  },
  async release(note, error) {
    const result = await db.rpc('push_release', { p_id: note.id, p_claim: note.push_claim_id, p_error: error ?? null });
    if (result.error) throw result.error;
  },
  async removeDead(tokens) {
    const { error } = await db.from('push_tokens').delete().in('token', tokens);
    if (error) throw error;
  },
};
const receipts: ReceiptStore = {
  async claim() {
    const { data, error } = await db.rpc('push_receipts_claim');
    if (error) throw error;
    return data ?? [];
  },
  async save(results) {
    const { error } = await db.rpc('push_receipts_save', { p_results: results });
    if (error) throw error;
  },
};

Deno.serve(async () => {
  let processed = 0, sent = 0;
  try {
    for (; processed < 50; processed++) {
      const { data, error } = await db.rpc('push_claim');
      if (error) throw error;
      if (!data?.length) break;
      sent += await deliver(data[0], store);
    }
  } catch (error) {
    console.error('Push delivery failed', error instanceof Error ? error.message : String(error));
    return Response.json({ error: 'Push delivery will retry.', processed, sent }, { status: 503 });
  }
  try {
    return Response.json({ processed, sent, answered: await checkReceipts(receipts) });
  } catch (error) {
    console.error('Push receipts failed', error instanceof Error ? error.message : String(error));
    return Response.json({ error: 'Receipts will be asked for again.', processed, sent }, { status: 503 });
  }
});
