/**
 * This device's secret for its sign-in (deviceProof.ts), on a phone: in the keychain (iPhone) or the keystore
 * (Android), readable only on this device, and after the first unlock so the car line's background check-in can sign
 * too. It's never backed up or moved to another phone. The web's is deviceKey.web.ts.
 */
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { hmacHex } from './deviceProof';

const NAME = 'device-key';
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export type DeviceKey = { sessionId: string; offset: number; sign: (message: string) => Promise<string> };

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** A new secret, in hex for session_claim. */
export async function makeKey(): Promise<string> {
  return toHex(Crypto.getRandomBytes(32));
}

/** Keep the claimed secret for this sign-in; `offset` = the server's clock minus this device's, in seconds. */
export async function storeKey(sessionId: string, keyHex: string, offset: number): Promise<DeviceKey> {
  await SecureStore.setItemAsync(NAME, JSON.stringify({ sessionId, key: keyHex, offset }), OPTIONS);
  return { sessionId, offset, sign: async (m) => hmacHex(keyHex, m) };
}

export async function loadKey(): Promise<DeviceKey | null> {
  const raw = await SecureStore.getItemAsync(NAME, OPTIONS).catch(() => null);
  if (!raw) return null;
  try {
    const { sessionId, key, offset } = JSON.parse(raw);
    if (typeof sessionId !== 'string' || typeof key !== 'string') return null;
    return { sessionId, offset: Number(offset) || 0, sign: async (m) => hmacHex(key, m) };
  } catch {
    return null;
  }
}

export async function clearKey(): Promise<void> {
  await SecureStore.deleteItemAsync(NAME, OPTIONS).catch(() => {});
}
