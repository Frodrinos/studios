/**
 * Central-directory-validated, slice-bounded ZIP extractor (`fflate`) applying all Context
 * document safety filters (secrets, dot-dirs, dependency/build trees, lockfiles, sourcemaps,
 * minified files, traversal, ratio, entry count, and cumulative uncompressed size).
 */
import {
  checkPathSafety,
  classifyFile,
  MAX_ZIP_ENTRIES_INSPECTED,
  MAX_ZIP_EXPANSION_RATIO,
  MAX_ZIP_INCLUDED_FILES,
  MAX_ZIP_RATIO_FLOOR_BYTES,
  MAX_ZIP_RAW_BYTES,
  MAX_ZIP_UNCOMPRESSED_BYTES,
  sanitizeRelativePath,
} from '../safety';
import type { DocumentKind, SkipReason, SkippedFileEntry } from '../types';
import { parseZipCentralDirectory, runBoundedUnzip } from './zip-bounds';

export interface ExtractedZipEntry {
  path: string;
  kind: DocumentKind;
  language?: string;
  bytes: Uint8Array;
}

export type ExtractZipResult =
  | { ok: true; entries: ExtractedZipEntry[]; skipped: SkippedFileEntry[] }
  | { ok: false; reason: SkipReason; detail?: string; skipped: SkippedFileEntry[] };

export function extractZipEntries(
  bytes: Uint8Array,
  options?: { onProgressBytes?: (inflatedTotal: number) => void },
): ExtractZipResult {
  const skipped: SkippedFileEntry[] = [];
  if (bytes.byteLength > MAX_ZIP_RAW_BYTES) {
    return { ok: false, reason: 'too-large', skipped };
  }
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    return { ok: false, reason: 'parse-error', detail: 'invalid-zip', skipped };
  }

  const cd = parseZipCentralDirectory(bytes, MAX_ZIP_ENTRIES_INSPECTED);
  if (!cd.ok) {
    return { ok: false, reason: cd.reason, ...(cd.detail ? { detail: cd.detail } : {}), skipped };
  }

  const entries: ExtractedZipEntry[] = [];
  const seen = new Set<string>();
  let plannedCount = 0;

  const outcome = runBoundedUnzip(bytes, {
    cd,
    maxTotalBytes: MAX_ZIP_UNCOMPRESSED_BYTES,
    ratioFloorBytes: MAX_ZIP_RATIO_FLOOR_BYTES,
    maxRatio: MAX_ZIP_EXPANSION_RATIO,
    onProgressBytes: options?.onProgressBytes,
    onFile(file) {
      if (file.name.endsWith('/')) return null;

      const clean = sanitizeRelativePath(file.name);
      if (!clean.ok) {
        skipped.push({ name: file.name.slice(0, 120), reason: 'unsafe-path' });
        return null;
      }
      const path = clean.path;
      if (seen.has(path)) return null;
      seen.add(path);

      const safety = checkPathSafety(path);
      if (safety) {
        skipped.push({ name: path, reason: safety });
        return null;
      }

      const classified = classifyFile(path);
      if (!classified.supported) {
        skipped.push({
          name: path,
          reason: classified.reason,
          ...(classified.detail ? { detail: classified.detail } : {}),
        });
        return null;
      }
      if (classified.kind === 'zip') {
        skipped.push({ name: path, reason: 'zip-limit', detail: 'nested-archive' });
        return null;
      }
      if (plannedCount >= MAX_ZIP_INCLUDED_FILES) {
        skipped.push({ name: path, reason: 'zip-limit', detail: 'file-cap' });
        return null;
      }
      plannedCount++;

      return {
        maxEntryBytes: classified.maxBytes,
        onComplete(data) {
          entries.push({
            path,
            kind: classified.kind as DocumentKind,
            ...(classified.language ? { language: classified.language } : {}),
            bytes: data,
          });
        },
        onEntrySkip(reason, detail) {
          plannedCount = Math.max(0, plannedCount - 1);
          skipped.push({ name: path, reason, ...(detail ? { detail } : {}) });
        },
      };
    },
  });

  if (!outcome.ok) {
    return { ok: false, reason: outcome.reason, ...(outcome.detail ? { detail: outcome.detail } : {}), skipped };
  }
  return { ok: true, entries, skipped };
}
