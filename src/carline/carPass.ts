/**
 * Android Auto car line: after a parent signs in, the app saves a car pass for
 * the car screen (modules/car-line), and removes it again on sign-out. The pass
 * can only show today's car line for their children and check them in. The phone
 * remembers whose pass it is, so another account never keeps using it, and a pass
 * that arrives after its account has left is given back.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CarLine } from '../../modules/car-line';
import { createCarPass, revokeCarPass, type Person } from '../api/connect';
import { supabaseKey, supabaseUrl } from '../api/supabase';

const OWNER = 'khroyals.carPass.owner';
let turn = 0;   // goes up when the pass is taken away: one asked for before isn't installed

/** Give the car screen a pass if this parent doesn't have one on this phone yet. */
export async function syncCarPass(p: Person | null) {
  if (!CarLine || !p) return;
  if (CarLine.token()) {
    const asked = turn;
    const owner = await AsyncStorage.getItem(OWNER).catch(() => null);
    if (owner === p.id || asked !== turn) return;
    await forgetCarPass();   // someone else's, or from before the phone remembered whose it is
  }
  if (p.pending || p.schoolRole === 'student' || !supabaseUrl || !supabaseKey) return;
  const asked = turn;
  try {
    const pass = await createCarPass();
    if (asked !== turn) { await revokeCarPass(pass); return; }
    CarLine.setPass(supabaseUrl, supabaseKey, pass);
    await AsyncStorage.setItem(OWNER, p.id);
  } catch {
    // Not a parent with linked children (yet): nothing for the car screen to show.
  }
}

/** Sign-out: the car screen stops working until the next sign-in. */
export async function forgetCarPass() {
  turn++;
  const token = CarLine?.token();
  if (!token) return;
  CarLine!.clearPass();
  await Promise.all([revokeCarPass(token), AsyncStorage.removeItem(OWNER)].map((x) => x.catch(() => {})));
}
