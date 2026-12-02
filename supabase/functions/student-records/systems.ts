/**
 * The student information systems a school can connect, by source (sis_students.source and the student_system setting).
 * scripts/student_system.mjs reads this list to set a school up, or to move it from one system to another, and sets each
 * system's keys as function secrets from the environment variables of the same names (never in the repo).
 *
 * Every one gives class rosters through OneRoster 1.1 (oneroster.ts): the nightly sync links students and keeps class
 * sections. Grades and attendance need each system's own API, read by its provider (providers.ts) once one is built.
 * No Deno imports, so tests and the script read it.
 */
import type { Conn } from './oneroster.ts';

export type Env = (key: string) => string | undefined;

export type SystemDef = {
  /** Shown in the app ("From FACTS") and by the script. */
  name: string;
  /** The families' portal, for what the app doesn't show (report cards). A school's own address is given at setup. */
  portal: { name: string; url: string | null };
  /** Function secrets it needs, each set from the environment variable of the same name. */
  secrets: string[];
  roster: (env: Env) => Conn;
  /** Where its keys come from, for the script's help. */
  keysFrom: string;
};

const need = (env: Env, key: string) => {
  const v = env(key);
  if (!v) throw new Error(`${key} isn't set: run scripts/student_system.mjs with it.`);
  return v;
};

export const SYSTEMS: Record<string, SystemDef> = {
  facts: {
    name: 'FACTS',
    portal: { name: 'FACTS Family Portal', url: 'https://sis.factsmgt.com/family-portal' },
    secrets: ['FACTS_CLIENT_ID', 'FACTS_CLIENT_SECRET'],
    // FACTS SIS OneRoster API v1.1 (https://rwfs.renweb.com/renweb/ims/oneroster/): rostering only, no grade book.
    roster: (env) => ({
      tokenUrl: 'https://cfapi.renweb.com/oauth2/token', baseUrl: 'https://cfapi.renweb.com/ims/oneroster/v1p1',
      clientId: need(env, 'FACTS_CLIENT_ID'), clientSecret: need(env, 'FACTS_CLIENT_SECRET'),
    }),
    keysFrom: 'FACTS SIS → System → Configuration → SIS Integrations → OneRoster → API Export (FACTS sends the client ID and secret)',
  },
  blackbaud: {
    name: 'Blackbaud',
    portal: { name: 'Blackbaud parent portal', url: null },
    secrets: ['BLACKBAUD_CLIENT_ID', 'BLACKBAUD_CLIENT_SECRET', 'BLACKBAUD_SUBSCRIPTION_KEY'],
    roster: (env) => ({
      tokenUrl: 'https://oauth2.sky.blackbaud.com/token', baseUrl: 'https://api.sky.blackbaud.com/afe-rostr/ims/oneroster/v1p1',
      clientId: need(env, 'BLACKBAUD_CLIENT_ID'), clientSecret: need(env, 'BLACKBAUD_CLIENT_SECRET'),
      scope: 'roster.readonly roster-demographics.readonly',
      headers: { 'Bb-Api-Subscription-Key': need(env, 'BLACKBAUD_SUBSCRIPTION_KEY') },
    }),
    keysFrom: 'Blackbaud Education Management → OneRoster settings (key and secret); SKY developer account (subscription key)',
  },
  oneroster: {
    name: 'OneRoster',
    portal: { name: 'family portal', url: null },
    secrets: ['ONEROSTER_TOKEN_URL', 'ONEROSTER_URL', 'ONEROSTER_CLIENT_ID', 'ONEROSTER_CLIENT_SECRET'],
    // Any other system with a OneRoster 1.1 API and OAuth 2 client credentials (PowerSchool, Infinite Campus, …).
    roster: (env) => ({
      tokenUrl: need(env, 'ONEROSTER_TOKEN_URL'), baseUrl: need(env, 'ONEROSTER_URL'),
      clientId: need(env, 'ONEROSTER_CLIENT_ID'), clientSecret: need(env, 'ONEROSTER_CLIENT_SECRET'),
    }),
    keysFrom: "the system's OneRoster settings: its token address, its OneRoster address (…/ims/oneroster/v1p1), a client ID and secret",
  },
};

export const systemFor = (source: string): SystemDef | null => (Object.hasOwn(SYSTEMS, source) ? SYSTEMS[source] : null);
