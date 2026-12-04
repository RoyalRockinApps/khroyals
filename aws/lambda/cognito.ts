/**
 * The Cognito trigger Lambda (pre token generation). One per school (SCHOOL_ID, SCHOOL_DATABASE): a user pool's trigger
 * can't be told its own pool's id without a circular dependency, and one per school keeps them apart anyway.
 */
import { linkSignIn, type SignInEvent } from '../api/cognito';
import { platform, schoolDb } from './config';

export async function handler<E extends SignInEvent>(event: E): Promise<E> {
  const id = process.env.SCHOOL_ID;
  const database = process.env.SCHOOL_DATABASE;
  if (!id || !database) throw new Error('SCHOOL_ID and SCHOOL_DATABASE must be set');
  return linkSignIn(event, await schoolDb(platform(), { id, database }));
}
