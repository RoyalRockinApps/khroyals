/**
 * The database as the API sees it: one transaction per request. In Lambda this is node-postgres over RDS Proxy
 * (aws/README.md); the tests use PGlite. Nothing here imports a driver, so the app's typecheck covers it.
 */
export interface Tx {
  query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs a script of several statements (a migration), without parameters. */
  exec(sql: string): Promise<void>;
}
export interface Db {
  /** Runs `fn` in a transaction: committed when it resolves, rolled back when it throws. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/** What the database asked of AWS during a transaction (aws.outbox in aws/db/compat.sql). */
export type OutboxMessage =
  | { kind: 'invoke'; target: string; body: Record<string, unknown> }
  | { kind: 'poke'; target: string; body: Record<string, unknown> }
  | { kind: 'login.delete'; target: string; body: Record<string, unknown> }
  | { kind: 'file.delete'; target: string; body: Record<string, unknown> };
