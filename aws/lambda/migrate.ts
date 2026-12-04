/**
 * The migration Lambda: run after every deploy (CI invokes it, as the Supabase workflow runs supabase_setup.mjs today).
 * For each school (or the one named): create its database if it's new, bring it up to date (aws/db/migrate.ts), and
 * make sure the API's login role can reach it. Signs in as the cluster's admin, whose password stays in Secrets Manager.
 * The SQL files ride along in the Lambda's bundle under sql/ (see the infrastructure code).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from '../api/db';
import { pgDb, type PgPool } from '../api/pg';
import { signRequest } from '../api/sigv4';
import { migrate, ordered, type Migration } from '../db/migrate';
import { lambdaCredentials, platform } from './config';

const SQL = join(__dirname, 'sql');

/** A secret's JSON from Secrets Manager. */
async function secret(arn: string, region: string): Promise<Record<string, string>> {
  const host = `secretsmanager.${region}.amazonaws.com`;
  const body = JSON.stringify({ SecretId: arn });
  const headers = signRequest({ method: 'POST', host, path: '/', body, region, service: 'secretsmanager', credentials: lambdaCredentials(), date: new Date(),
    headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'secretsmanager.GetSecretValue' } });
  const res = await fetch(`https://${host}/`, { method: 'POST', headers, body });
  if (!res.ok) throw new Error(`Couldn't read the secret (${res.status})`);
  return JSON.parse(((await res.json()) as { SecretString: string }).SecretString);
}

const files = (dir: string): Migration[] => (existsSync(dir)
  ? readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => ({ name: f, sql: readFileSync(join(dir, f), 'utf8') })) : []);

const quoteIdent = (s: string) => `"${s.replace(/"/g, '""')}"`;
const quoteLiteral = (s: string) => `'${s.replace(/'/g, "''")}'`;

export async function handler(event: { school?: string } = {}): Promise<Record<string, unknown>> {
  const p = platform();
  const admin = await secret(process.env.DB_ADMIN_SECRET_ARN ?? '', p.region);
  const api = await secret(process.env.DB_API_SECRET_ARN ?? '', p.region);
  const { Pool } = (await import('pg' as string)) as { Pool: new (config: object) => PgPool & { end(): Promise<void> } };
  const connect = (database: string) => new Pool({ host: admin.host ?? process.env.DB_WRITER_HOST, port: Number(admin.port ?? 5432), database,
    user: admin.username, password: admin.password, ssl: { rejectUnauthorized: true }, max: 1 });

  const compat = readFileSync(join(SQL, 'compat.sql'), 'utf8');
  const shared = files(join(SQL, 'migrations'));
  const results: Record<string, unknown> = {};
  const root = connect('postgres');
  try {
    for (const school of p.schools.filter((s) => !event.school || s.id === event.school)) {
      if (!/^[a-z][a-z0-9_]{1,30}$/.test(school.database)) throw new Error(`Not a database name: ${school.database}`);
      const exists = await pgDb(root).transaction((tx) => tx.query(`select 1 from pg_database where datname = $1`, [school.database]));
      if (!exists.length) {
        // create database can't run in a transaction.
        const c = await root.connect();
        try { await c.query(`create database ${quoteIdent(school.database)}`); } finally { c.release(); }
      }
      const pool = connect(school.database);
      try {
        const db: Db = pgDb(pool);
        const applied = await migrate(db, compat, ordered(shared, files(join(SQL, 'schools', school.id)), school.id));
        await db.transaction(async (tx) => {
          // The API's login role: a password only RDS Proxy knows (from its secret), and the three API roles to switch to.
          await tx.exec(`do $$ begin
              if not exists (select 1 from pg_roles where rolname = ${quoteLiteral(p.dbUser)}) then
                create role ${quoteIdent(p.dbUser)} login noinherit;
              end if;
            end $$;
            alter role ${quoteIdent(p.dbUser)} password ${quoteLiteral(api.password)};
            grant anon, authenticated, service_role to ${quoteIdent(p.dbUser)};
            grant connect on database ${quoteIdent(school.database)} to ${quoteIdent(p.dbUser)};
            update app.settings set value = 'aws:' where key = 'functions_url';`);
        });
        results[school.id] = { applied };
      } finally {
        await pool.end();
      }
    }
  } finally {
    await root.end();
  }
  return results;
}
