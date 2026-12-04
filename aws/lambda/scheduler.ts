/** The scheduler Lambda (EventBridge Scheduler, every minute): each school's due jobs, then its outbox. */
import { sendOutbox } from '../api/effects';
import { sweep } from '../api/scheduler';
import { lambdaCredentials, platform, schoolDb } from './config';

export async function handler(event: { time?: string }): Promise<Record<string, unknown>> {
  const p = platform();
  // The minute this run is for (EventBridge's time), so a late start still runs that minute's jobs.
  const at = new Date(event.time ?? Date.now());
  at.setUTCSeconds(0, 0);
  const results: Record<string, unknown> = {};
  await Promise.all(p.schools.map(async (s) => {
    try {
      results[s.id] = await sweep(await schoolDb(p, s), at, (m) => sendOutbox(m, { region: p.region, credentials: lambdaCredentials,
        functionPrefix: `${s.id}-`, eventsHost: s.eventsHost, userPoolId: s.userPoolId, bucket: s.bucket }),
      undefined, (message, detail) => console.error(`${s.id}: ${message}`, detail));
    } catch (e) {
      results[s.id] = { error: String(e) };
      console.error(`${s.id}: sweep failed`, e);
    }
  }));
  return results;
}
