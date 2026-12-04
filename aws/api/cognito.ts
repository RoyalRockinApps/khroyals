/**
 * The school's Cognito user pool trigger: before Cognito issues tokens for a sign-in (email code, Apple or Google: the
 * pre token generation trigger runs for all of them, unlike post authentication), link the Cognito user to their
 * account (auth.sign_in: by Cognito user, else by email, else a new person waiting for approval, named from what Apple
 * or Google sent). Token refreshes are skipped: the link is already there.
 */
import type { Db } from './db';

export type SignInEvent = {
  triggerSource: string;
  userName: string;
  request: { userAttributes: Record<string, string | undefined> };
};

/** The names a provider sent, the way app.handle_new_user reads them (raw_user_meta_data). */
export function metaFrom(attrs: Record<string, string | undefined>): Record<string, string> {
  const meta: Record<string, string> = {};
  if (attrs.given_name) meta.given_name = attrs.given_name;
  if (attrs.family_name) meta.family_name = attrs.family_name;
  if (attrs.name) meta.full_name = attrs.name;
  return meta;
}

/** Whether this trigger call is a sign-in to link (not a token refresh). */
export const isSignIn = (triggerSource: string) => triggerSource.startsWith('TokenGeneration_') && triggerSource !== 'TokenGeneration_RefreshTokens';

export async function linkSignIn<E extends SignInEvent>(event: E, db: Db): Promise<E> {
  if (!isSignIn(event.triggerSource)) return event;
  const attrs = event.request.userAttributes;
  const sub = attrs.sub ?? event.userName;
  const email = attrs.email;
  if (!email) throw new Error('A sign-in without an email address');
  if (attrs.email_verified === 'false') throw new Error('Confirm your email address first');
  await db.transaction(async (tx) => {
    await tx.query(`select set_config('role', 'service_role', true)`);
    await tx.query(`select auth.sign_in($1, $2, $3::jsonb)`, [sub, email, JSON.stringify(metaFrom(attrs))]);
  });
  return event;
}
