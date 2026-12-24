import { accessSchema } from './schemas';
/** access: internal API implementation. Screens import the connect facade. */
import type { Access } from './types';
import { live, run, sb, rpc } from './client';
import { current, session } from './session';

/** What the signed-in person may do. Asked before the app knows who that is (a screen opened from a notification), it waits. */
export async function myAccess(): Promise<Access | null> {
  if (!live || !(current ?? await session())) return null;
  return accessSchema.parse(await rpc('my_access'));
}
