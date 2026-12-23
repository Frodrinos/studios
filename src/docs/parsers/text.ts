/**
 * Plain text, Markdown, and source-code parser with UTF-8 BOM handling,
 * automatic `windows-1251` fallback for RU/UK university files, and binary/minified rejection.
 */
import { MAX_DOC_TEXT_CHARS } from '../store';
import { looksMinified, MAX_TEXT_FILE_BYTES } from '../safety';
import type { DocumentKind, SkipReason } from '../types';

export interface ParsedTextDocument {
  ok: true;
  text: string;
  truncated: boolean;
  warnings: string[];
}

export interface ParsedError {
  ok: false;
  reason: SkipReason;
  detail?: string;
}

export type ParseTextResult = ParsedTextDocument | ParsedError;

/** Truncates text cleanly at a line/paragraph boundary without exceeding `maxChars`. */
export function truncateTextCleanly(text: string, maxChars = MAX_DOC_TEXT_CHARS): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  let cut = text.lastIndexOf('\n\n', maxChars);
  if (cut < maxChars * 0.75) cut = text.lastIndexOf('\n', maxChars);
  if (cut < maxChars * 0.75) cut = maxChars;
  return { text: text.slice(0, cut).trimEnd(), truncated: true };
}

export function decodeTextBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  // Strip UTF-8 BOM if present.
  const slice =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(slice);
  } catch {
    // Fallback for legacy Russian/Ukrainian university text files encoded in Windows-1251.
    return new TextDecoder('windows-1251').decode(slice);
  }
}

export function parseTextFile(
  bytes: Uint8Array,
  kind: Extract<DocumentKind, 'text' | 'code'>,
  language?: string,
): ParseTextResult {
  if (bytes.byteLength > MAX_TEXT_FILE_BYTES) {
    return { ok: false, reason: 'too-large' };
  }
  const raw = decodeTextBytes(bytes).replace(/\r\n?/g, '\n');
  // UTF-16 has ordinary zero bytes. Check decoded characters, allowing tabs and line breaks.
  let noise = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    if (ch === 0) return { ok: false, reason: 'binary' };
    if ((ch < 32 && ch !== 9 && ch !== 10 && ch !== 12) || (ch >= 127 && ch < 160) || ch === 0xfffd) noise++;
  }
  if (noise > raw.length * 0.05) return { ok: false, reason: 'binary' };
  if (!raw.trim()) {
    return { ok: false, reason: 'empty' };
  }
  if (looksMinified(raw, kind, language)) {
    return { ok: false, reason: 'minified' };
  }
  const { text, truncated } = truncateTextCleanly(raw);
  return {
    ok: true,
    text,
    truncated,
    warnings: truncated ? ['text-capped'] : [],
  };
}
