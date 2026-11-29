import { readCredentialKey } from './credential-key';

export interface EncryptedSecret {
  version: 1;
  iv: string;
  ciphertext: string;
}

function encode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decode(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

/** The extension's IndexedDB stores the non-extractable key. Each record gets a fresh IV. */
export async function sealSecret(scope: string, value: object): Promise<EncryptedSecret> {
  const key = await readCredentialKey() ?? await readCredentialKey(await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  ));
  if (!key) throw new Error('Could not store the credential key');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoder = new TextEncoder();
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(scope) }, key, encoder.encode(JSON.stringify(value)),
  );
  return { version: 1, iv: encode(iv), ciphertext: encode(new Uint8Array(data)) };
}

/** A lost key or a damaged envelope leaves the connection readable without its credentials. */
export async function openSecret<T extends object>(scope: string, secret: EncryptedSecret): Promise<T | undefined> {
  try {
    if (secret.version !== 1) return undefined;
    const key = await readCredentialKey();
    if (!key) return undefined;
    const data = await crypto.subtle.decrypt({
      name: 'AES-GCM', iv: decode(secret.iv), additionalData: new TextEncoder().encode(scope),
    }, key, decode(secret.ciphertext));
    return JSON.parse(new TextDecoder().decode(data)) as T;
  } catch {
    return undefined;
  }
}
