/**
 * The scheduler Lambda's work for one school, every minute (EventBridge Scheduler): run the jobs due now (aws/db/jobs.ts,
 * as pg_cron ran them, each in its own transaction so one failing doesn't stop the rest), then send everything waiting
 * in the outbox: what the jobs left, and anything an API call couldn't send.
 */
import type { Db, OutboxMessage } from './db';
import { JOBS, isDue, type Job } from '../db/jobs';

export type SweepResult = { ran: string[]; failedJobs: string[]; sent: number; requeued: number };

export async function sweep(db: Db, at: Date, send: (m: OutboxMessage[]) => Promise<OutboxMessage[]>, jobs: Job[] = JOBS,
  log: (message: string, detail?: unknown) => void = () => {}): Promise<SweepResult> {
  const result: SweepResult = { ran: [], failedJobs: [], sent: 0, requeued: 0 };
  for (const job of jobs.filter((j) => isDue(j.schedule, at))) {
    try {
      await db.transaction((tx) => tx.query(job.command));
      result.ran.push(job.name);
    } catch (e) {
      result.failedJobs.push(job.name);
      log(`job ${job.name} failed`, e);
    }
  }
  // Take a batch at a time, so a backlog can't outrun the minute.
  for (let round = 0; round < 10; round++) {
    const batch = await db.transaction(async (tx) => {
      await tx.query(`select set_config('role', 'service_role', true)`);
      return tx.query<OutboxMessage>(`select kind, target, body from aws.drain(true) limit 500`);
    });
    if (!batch.length) break;
    const failed = await send(batch).catch(() => batch);
    result.sent += batch.length - failed.length;
    if (failed.length) {
      await db.transaction(async (tx) => {
        await tx.query(`select set_config('role', 'service_role', true)`);
        await tx.query(`select aws.requeue($1::jsonb)`, [JSON.stringify(failed)]);
      });
      result.requeued += failed.length;
      break;   // AWS is having trouble: try again next minute
    }
    if (batch.length < 500) break;
  }
  return result;
}
