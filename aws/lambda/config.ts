/**
 * What the Lambdas know about the platform, from their environment (set by the infrastructure code): the region, the
 * database proxy, and each school's own pieces. A school is reached at /<id>/… and never shares a database, user pool,
 * bucket or live-update API with another.
 */
import type { Db } from '../api/db';
import { pgDb, type PgPool } from '../api/pg';
import { rdsAuthToken, type Credentials } from '../api/sigv4';

export type School = {
  id: string;                 // 'kh', 'wca': the first segment of the API's paths
  name: string;               // shown by authenticator apps next to the code
  database: string;           // its database on the cluster
  userPoolId: string;
  clientIds: string[];        // its apps (iPhone, Android and web share one public client)
  bucket: string;
  eventsHost: string;         // its AppSync Events API's HTTP host
  origins: string[];          // its web app
};

export type Platform = { region: string; dbHost: string; dbPort: number; dbUser: string; schools: School[] };

export function platform(env: Record<string, string | undefined> = process.env): Platform {
  const need = (k: string) => {
    const v = env[k];
    if (!v) throw new Error(`${k} isn't set`);
    return v;
  };
  return {
    region: need('AWS_REGION'),
    dbHost: need('DB_PROXY_HOST'),
    dbPort: Number(env.DB_PORT ?? 5432),
    dbUser: need('DB_USER'),
    // The Cognito triggers get none: their pool can't depend on its own id (each trigger serves one school instead).
    schools: JSON.parse(env.SCHOOLS ?? '[]') as School[],
  };
}

export const issuerOf = (p: Platform, s: School) => `https://cognito-idp.${p.region}.amazonaws.com/${s.userPoolId}`;

/** The Lambda's own credentials (its role), from the environment Lambda sets. */
export function lambdaCredentials(env: Record<string, string | undefined> = process.env): Credentials {
  return { accessKeyId: env.AWS_ACCESS_KEY_ID ?? '', secretAccessKey: env.AWS_SECRET_ACCESS_KEY ?? '', sessionToken: env.AWS_SESSION_TOKEN };
}

const dbs = new Map<string, Db>();

/** A small pool per school database, kept between requests, signing in with IAM (no database password anywhere). */
export async function schoolDb(p: Platform, s: Pick<School, 'id' | 'database'>): Promise<Db> {
  let db = dbs.get(s.id);
  if (!db) {
    // node-postgres comes with the Lambda bundle (aws/README.md), not the app.
    const { Pool } = (await import('pg' as string)) as { Pool: new (config: object) => PgPool };
    db = pgDb(new Pool({
      host: p.dbHost, port: p.dbPort, database: s.database, user: p.dbUser, ssl: { rejectUnauthorized: true }, max: 2,
      password: () => rdsAuthToken({ host: p.dbHost, port: p.dbPort, user: p.dbUser, region: p.region, credentials: lambdaCredentials(), date: new Date() }),
    }));
    dbs.set(s.id, db);
  }
  return db;
}
