/**
 * The Db over node-postgres (`pg`'s Pool, through RDS Proxy in Lambda). Typed by shape, so the app's typecheck doesn't
 * need the driver installed; the Lambda bundle brings it (aws/README.md).
 */
import type { Db, Tx } from './db';

export type PgClient = { query(text: string, values?: unknown[]): Promise<{ rows: any[] }>; release(err?: Error | boolean): void };
export type PgPool = { connect(): Promise<PgClient> };

export function pgDb(pool: PgPool): Db {
  return {
    async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query('begin');
        const result = await fn({
          query: async (text, values) => (await client.query(text, values)).rows,
          // Without values node-postgres uses the simple protocol, which runs a whole script.
          exec: async (text) => { await client.query(text); },
        });
        await client.query('commit');
        return result;
      } catch (e) {
        try { await client.query('rollback'); } catch { broken = true; }
        throw e;
      } finally {
        // A connection that couldn't roll back is dropped rather than handed to the next request.
        client.release(broken);
      }
    },
  };
}
