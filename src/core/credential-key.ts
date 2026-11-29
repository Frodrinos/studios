const DATABASE = 'suflyor/secrets';
const KEY_STORE = 'keys';
const KEY_ID = 'credentials';

function usableKey(value: unknown): value is CryptoKey {
  return value instanceof CryptoKey && value.type === 'secret' && !value.extractable &&
    value.algorithm.name === 'AES-GCM' && value.usages.includes('encrypt') && value.usages.includes('decrypt');
}

/**
 * Reads the stored credential key. With a candidate, stores it when no usable key is stored yet and
 * returns whichever key the database keeps.
 */
export async function readCredentialKey(candidate?: CryptoKey): Promise<CryptoKey | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(KEY_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      // A read/write transaction chooses one key even if extension contexts start together.
      const tx = db.transaction(KEY_STORE, candidate ? 'readwrite' : 'readonly');
      const store = tx.objectStore(KEY_STORE);
      const request = store.get(KEY_ID);
      let key: CryptoKey | undefined;
      request.onsuccess = () => {
        key = usableKey(request.result) ? request.result : candidate;
        if (key && key === candidate) store.put(key, KEY_ID);
      };
      tx.oncomplete = () => resolve(key);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
