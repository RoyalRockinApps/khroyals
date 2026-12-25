/**
 * Where a phone keeps what the app stores about people: the sign-in, the school's directory, the Main Page and Folder
 * as last loaded, and the phone's own notices. Each entry is encrypted (AES-256-GCM, done by the phone) before it's
 * written to the app's storage, under a key in the keychain (iPhone) or the keystore (Android) that never leaves this
 * phone: not in a backup, not on a new phone. It's readable after the first unlock, so the car line's background
 * check-in works. Used like AsyncStorage, and entries keep their names: one an older app wrote in the clear is
 * encrypted where it is the first time it's read, so updating the app signs nobody out.
 *
 *   * A key that can't be read right now (a phone nobody has unlocked since it restarted) makes a read fail. That's
 *     "can't tell", never "nobody is signed in".
 *   * An entry whose key is gone (the app's files were copied to another phone) reads as nothing.
 *   * Nothing is replaced before the phone has opened something it encrypted itself, once each time the app runs.
 *   * If the phone can't encrypt, the entry is kept in memory, never written in the clear, and each read tries again.
 *
 * Changes to an entry go one at a time, so encrypting an old sign-in never overwrites one renewed meanwhile. A
 * computer's browser has no such place: vault.web.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

const KEY_NAME = 'vault-key';
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
/** Starts every encrypted entry, so one written before this (always JSON) is told apart. */
const SEALED = 'sealed1:';
/** The nonce comes first: 12 bytes, so 16 letters of base64, and the rest is base64 by itself. */
const NONCE = 16;

/** Text to base64 and back, by the phone rather than letter by letter (the directory is long). */
const toBase64 = (text: string) => btoa(/^[\x00-\x7f]*$/.test(text) ? text : unescape(encodeURIComponent(text)));
const fromBase64 = (base64: string) => {
  const raw = atob(base64);
  return /^[\x00-\x7f]*$/.test(raw) ? raw : decodeURIComponent(escape(raw));
};

let key: AESEncryptionKey | null = null;
let making: Promise<AESEncryptionKey> | null = null;

/** This phone's key, or null when it has none. Fails when it can't be read right now. */
async function readKey(): Promise<AESEncryptionKey | null> {
  if (key) return key;
  const hex = await SecureStore.getItemAsync(KEY_NAME, OPTIONS);
  if (hex) key ??= await AESEncryptionKey.import(hex, 'hex');
  return key;
}

/** This phone's key, made the first time it's needed. */
function ownKey(): Promise<AESEncryptionKey> {
  making ??= (async () => {
    const kept = await readKey();
    if (kept) return kept;
    await SecureStore.setItemAsync(KEY_NAME, await (await AESEncryptionKey.generate()).encoded('hex'), OPTIONS);
    const made = await readKey();   // as stored: what's encrypted now has to open after a restart
    if (!made) throw new Error('This phone could not keep a key.');
    return made;
  })().finally(() => { making = null; });
  return making;
}

/** The entry's name is part of the seal, so one entry can't be put in another's place. */
async function seal(name: string, text: string): Promise<string> {
  const sealed = await aesEncryptAsync(toBase64(text), await ownKey(), { additionalData: toBase64(name) });
  return SEALED + await sealed.combined('base64');
}

/** What it says, or null when this phone's key doesn't open it (then nothing ever will). */
async function open(name: string, raw: string): Promise<string | null> {
  const own = await readKey();
  if (!own) return null;
  try {
    // Not fromCombined: on Android it takes only bytes, whatever its types say.
    const text = raw.slice(SEALED.length), sealed = AESSealedData.fromParts(text.slice(0, NONCE), text.slice(NONCE));
    return fromBase64(await aesDecryptAsync(sealed, own, { output: 'base64', additionalData: toBase64(name) }));
  } catch { return null; }
}

/**
 * What was last read or written, by its encrypted text: storage is still asked every time, but not decrypted again. For
 * the sign-in, which every request reads; the long ones are read once.
 */
const opened = new Map<string, { raw: string; text: string }>();
const remember = (name: string, raw: string, text: string) => { if (text.length < 20_000) opened.set(name, { raw, text }); else opened.delete(name); };
/** Entries this phone couldn't encrypt yet. */
const unsaved = new Map<string, string>();

/** This phone has opened something it encrypted since the app started. */
let proven = false;

async function write(name: string, text: string) {
  const raw = await seal(name, text);
  if (!proven && (await open(name, raw)) !== text) throw new Error('This phone could not open what it encrypted.');
  proven = true;
  await AsyncStorage.setItem(name, raw);
  remember(name, raw, text);
}

const lines = new Map<string, Promise<unknown>>();
/** After whatever is already under way with this entry. */
function inLine<T>(name: string, run: () => Promise<T>): Promise<T> {
  const done = (lines.get(name) ?? Promise.resolve()).then(run);
  lines.set(name, done.catch(() => {}));
  return done;
}

const vault = {
  getItem: (name: string): Promise<string | null> => inLine(name, async () => {
    const waiting = unsaved.get(name);
    if (waiting !== undefined) {
      await write(name, waiting).then(() => unsaved.delete(name), () => {});
      return waiting;
    }
    const raw = await AsyncStorage.getItem(name);
    if (!raw) return null;
    if (!raw.startsWith(SEALED)) {   // from an older app
      await write(name, raw).catch(() => { /* still readable: tried again the next time */ });
      return raw;
    }
    const last = opened.get(name);
    if (last?.raw === raw) return last.text;
    const text = await open(name, raw);
    if (text !== null) remember(name, raw, text);
    return text;
  }),
  setItem: (name: string, text: string): Promise<void> => inLine(name, async () => {
    try {
      await write(name, text);
      unsaved.delete(name);
    } catch {
      unsaved.set(name, text);
      opened.delete(name);
      await AsyncStorage.removeItem(name).catch(() => {});   // what's there is out of date
    }
  }),
  removeItem: (name: string): Promise<void> => inLine(name, async () => {
    unsaved.delete(name);
    opened.delete(name);
    await AsyncStorage.removeItem(name);
  }),
};
export default vault;
