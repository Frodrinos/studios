/**
 * Strictly in-memory duplicate cache for the Tests feature: keyed by tab id and a hash of the normalized OCR
 * text, crop dimensions and active model/language scope. Holds up to 10 entries per tab and clears when the tab
 * closes or navigates. Never writes anything to chrome.storage.
 */
import type { ScreenText } from '@/src/core/contracts';
import type { ImageDimensions } from './crop';

export const TESTS_CACHE_MAX_ENTRIES = 10;

export function normalizeOcrForHash(text: ScreenText): string {
  // Collapse whitespace only: preserve case, superscripts (x² vs x2), and math symbols.
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  const options = text.options.map((o) => `${norm(o.label)}|${norm(o.text)}`).join('\n');
  return `${norm(text.question)}\n---\n${options}\n---\n${text.multiSelect ? '1' : '0'}`;
}

/** SHA-256 hex digest of the cropped image bytes so visual changes invalidate vision cache entries. */
export async function digestImageBase64(base64: string): Promise<string> {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  } catch {
    bytes = new TextEncoder().encode(base64) as Uint8Array<ArrayBuffer>;
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Deterministic 64-bit FNV-1a (two independent 32-bit lanes) hex hash; fast, synchronous, memory-only. */
function fnv64Hex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (code + i) & 0xffff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function hashTestQuestion(
  text: ScreenText,
  cropSize: ImageDimensions,
  scope: string,
  imageDigest?: string,
): string {
  const payload = `${scope}\n${cropSize.width}x${cropSize.height}\n${imageDigest ?? ''}\n${normalizeOcrForHash(text)}`;
  return fnv64Hex(payload);
}

export interface TestsCache<T> {
  get(tabId: number, hash: string): T | undefined;
  set(tabId: number, hash: string, value: T): void;
  clearTab(tabId: number): void;
  clearAll(): void;
  size(tabId: number): number;
}

export function createTestsCache<T>(maxEntries = TESTS_CACHE_MAX_ENTRIES): TestsCache<T> {
  const byTab = new Map<number, Map<string, T>>();

  return {
    get(tabId, hash) {
      const bucket = byTab.get(tabId);
      if (!bucket || !bucket.has(hash)) return undefined;
      const value = bucket.get(hash)!;
      // Refresh LRU order.
      bucket.delete(hash);
      bucket.set(hash, value);
      return value;
    },
    set(tabId, hash, value) {
      let bucket = byTab.get(tabId);
      if (!bucket) {
        bucket = new Map();
        byTab.set(tabId, bucket);
      }
      if (bucket.has(hash)) bucket.delete(hash);
      bucket.set(hash, value);
      while (bucket.size > maxEntries) {
        const oldest = bucket.keys().next().value;
        if (oldest !== undefined) bucket.delete(oldest);
      }
    },
    clearTab(tabId) {
      byTab.delete(tabId);
    },
    clearAll() {
      byTab.clear();
    },
    size(tabId) {
      return byTab.get(tabId)?.size ?? 0;
    },
  };
}
