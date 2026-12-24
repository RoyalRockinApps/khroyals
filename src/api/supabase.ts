/**
 * Supabase client. Configured from app.json `extra` (or EXPO_PUBLIC_* env vars);
 * when nothing is configured the app falls back to the bundled demo data.
 * The publishable key is meant to ship in apps — row-level security and the
 * database functions in supabase/migrations decide what each user can do.
 * Reads are tried again after a dropped connection (retryFetch.ts), and on phones the
 * sign-in is kept fresh only while the app is in front, as Supabase advises. One sign-in per account, held by
 * this device: oneSession.ts.
 */
import 'react-native-url-polyfill/auto';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { retryingFetch } from './retryFetch';
import { attachClient, withDeviceProof } from './oneSession';
import { signedInAs, signInKeyFor, within } from './offline';
import { signInRenewer } from './renew';
// Read straight from app.json so web, Android and iOS builds all get it.
import appJson from '@school/app.json';

const extra = appJson.expo.extra;
// EXPO_PUBLIC_DEMO=1 builds on the bundled demo data, with no server (the screen-by-screen web test).
const demo = process.env.EXPO_PUBLIC_DEMO === '1';
const url = demo ? null : process.env.EXPO_PUBLIC_SUPABASE_URL || extra.supabaseUrl;
const key = demo ? null : process.env.EXPO_PUBLIC_SUPABASE_KEY || extra.supabaseKey;
/** For native code that calls the database itself (the Android Auto car line screen). */
export const supabaseUrl = url ?? null;
export const supabaseKey = key ?? null;
/** Where the sign-in is kept on the device, so it can be read without the network (offlineAccount in session.ts). */
export const signInKey = url ? signInKeyFor(url) : '';

// A sign-in that ran out without a connection is renewed before anything is asked with it (renew.ts).
const { renew, asMe } = signInRenewer({
  auth: () => supabase!.auth,
  // Storage that can't be read may well hold one.
  holds: () => AsyncStorage.getItem(signInKey).then((kept) => !!signedInAs(kept), () => true),
  reachable: async () => !!(await within(fetch(`${url}/auth/v1/settings`, { headers: { apikey: key! } }), 5_000).catch(() => null))?.ok,
});
export const renewSignIn = renew;

export const supabase = url && key
  ? createClient<Database>(url, key, {
      // PKCE: a sign-in link or a Google sign-in comes back with a code only the device that asked can redeem.
      auth: { storage: AsyncStorage, storageKey: signInKey, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'pkce' },
      // Each request carries this device's proof of its sign-in (oneSession.ts).
      global: { fetch: asMe(withDeviceProof(retryingFetch((input, init) => fetch(input, init)))) },
      // A background browser tab slows its timers, and a late heartbeat drops the live connection (a critical alert
      // arrives over it): on the web the heartbeat runs in a worker, which isn't slowed.
      ...(Platform.OS === 'web' ? { realtime: { worker: true } } : {}),
    })
  : null;

if (supabase) attachClient(supabase);

// Timers don't run while a phone app is in the background, so a sign-in can expire
// there. Refresh it as soon as the app is back in front, before screens start loading.
if (supabase && Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
