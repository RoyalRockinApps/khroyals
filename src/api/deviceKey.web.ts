/**
 * This browser's secret for its sign-in (deviceProof.ts): a WebCrypto HMAC key that can't be read back out
 * (non-extractable), kept in IndexedDB. A script on the page could use it while the page is open, but nobody can copy
 * it to another computer. The phone's is deviceKey.ts.
 */
export type DeviceKey = { sessionId: string; offset: number; sign: (message: string) => Promise<string> };

const DB = 'khroyals-device', STORE = 'keys', ID = 'device-key';
let pending: { keyHex: string; raw: Uint8Array<ArrayBuffer> } | null = null;

const toHex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const req = run(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  }).finally(() => db.close());
}

const wrap = (sessionId: string, offset: number, key: CryptoKey): DeviceKey => ({
  sessionId, offset,
  sign: async (m) => toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(m))),
});

export async function makeKey(): Promise<string> {
  const raw = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(32)));
  pending = { keyHex: toHex(raw), raw };
  return pending.keyHex;
}

export async function storeKey(sessionId: string, keyHex: string, offset: number): Promise<DeviceKey> {
  if (!pending || pending.keyHex !== keyHex) throw new Error('No new device key to keep');
  const key = await crypto.subtle.importKey('raw', pending.raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  pending.raw.fill(0); pending = null;
  await tx('readwrite', (s) => s.put({ sessionId, offset, key }, ID)).catch(() => {});
  return wrap(sessionId, offset, key);
}

export async function loadKey(): Promise<DeviceKey | null> {
  try {
    const v = await tx<{ sessionId: string; offset: number; key: CryptoKey } | undefined>('readonly', (s) => s.get(ID));
    return v?.key && typeof v.sessionId === 'string' ? wrap(v.sessionId, Number(v.offset) || 0, v.key) : null;
  } catch {
    return null;
  }
}

export async function clearKey(): Promise<void> {
  await tx('readwrite', (s) => s.delete(ID)).catch(() => {});
}
