/**
 * Central-directory validation and strictly memory-bounded ZIP entry inflation.
 *
 * 1. Validates EOCD + Central Directory (CD) metadata BEFORE inflating a single byte
 *    (catching encryption flags, entry-count bombs, ZIP64 sentinels, out-of-bounds offsets,
 *    deceptive data-descriptor entries, and excessive declared sizes/ratios).
 * 2. Locates each allowed entry's compressed payload via its validated CD `localHeaderOffset`
 *    and `compressedSize` (handling bit-3 data descriptors cleanly without trusting local-header 0s).
 * 3. Feeds raw deflate streams to `fflate.Inflate` in 256-byte compressed slices (at theoretical
 *    max deflate ratio ~1032:1, each slice yields <= ~264 KiB) and stops immediately the moment
 *    actual output exceeds per-entry, declared, total, or ratio limits.
 */
import { Inflate } from 'fflate';
import type { SkipReason } from '../types';

export const INFLATE_INPUT_SLICE_BYTES = 256;

export interface ZipCentralDirEntry {
  name: string;
  flags: number;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  hasDataDescriptor: boolean;
}

export type ParseCentralDirResult =
  | { ok: true; entries: ZipCentralDirEntry[]; cdOffset: number; byName: Map<string, ZipCentralDirEntry[]> }
  | { ok: false; reason: SkipReason; detail?: string };

class StopInflateSignal extends Error {
  constructor() {
    super('stop-inflate');
  }
}

function readU16(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

const UTF8_NAME_FLAG = 0x0800;

/** Archives without the UTF-8 flag may hold names in the Cyrillic OEM code page, as Windows Explorer writes them. */
function decodeEntryName(bytes: Uint8Array, flags: number): string {
  if ((flags & UTF8_NAME_FLAG) !== 0) return new TextDecoder('utf-8').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('ibm866').decode(bytes);
  }
}

/** Parses and validates the ZIP Central Directory without allocating or inflating entry payloads. */
export function parseZipCentralDirectory(
  bytes: Uint8Array,
  maxEntries: number,
): ParseCentralDirResult {
  if (bytes.length < 22) {
    return { ok: false, reason: 'parse-error', detail: 'truncated-zip' };
  }
  const minEocd = Math.max(0, bytes.length - 22 - 65_535);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocd; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      const commentLen = readU16(bytes, i + 20);
      if (i + 22 + commentLen === bytes.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    return { ok: false, reason: 'parse-error', detail: 'missing-eocd' };
  }

  const diskNumber = readU16(bytes, eocdOffset + 4);
  const cdDisk = readU16(bytes, eocdOffset + 6);
  const entryCount = readU16(bytes, eocdOffset + 10);
  const cdSize = readU32(bytes, eocdOffset + 12);
  const cdOffset = readU32(bytes, eocdOffset + 16);

  if (diskNumber !== 0 || cdDisk !== 0) {
    return { ok: false, reason: 'parse-error', detail: 'multi-disk-unsupported' };
  }
  if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    return { ok: false, reason: 'zip-limit', detail: 'zip64-unsupported' };
  }
  if (entryCount > maxEntries) {
    return { ok: false, reason: 'zip-limit', detail: 'entry-count' };
  }
  if (cdOffset + cdSize > eocdOffset) {
    return { ok: false, reason: 'parse-error', detail: 'invalid-cd-bounds' };
  }

  const entries: ZipCentralDirEntry[] = [];
  const byName = new Map<string, ZipCentralDirEntry[]>();
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > cdEnd) {
      return { ok: false, reason: 'parse-error', detail: 'truncated-cd-entry' };
    }
    if (
      bytes[pos] !== 0x50 ||
      bytes[pos + 1] !== 0x4b ||
      bytes[pos + 2] !== 0x01 ||
      bytes[pos + 3] !== 0x02
    ) {
      return { ok: false, reason: 'parse-error', detail: 'bad-cd-signature' };
    }

    const flags = readU16(bytes, pos + 8);
    if ((flags & 0x0001) !== 0) {
      return { ok: false, reason: 'encrypted' };
    }
    const compressionMethod = readU16(bytes, pos + 10);
    const compressedSize = readU32(bytes, pos + 20);
    const uncompressedSize = readU32(bytes, pos + 24);
    const nameLen = readU16(bytes, pos + 28);
    const extraLen = readU16(bytes, pos + 30);
    const commentLen = readU16(bytes, pos + 32);
    const localHeaderOffset = readU32(bytes, pos + 42);

    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      return { ok: false, reason: 'zip-limit', detail: 'zip64-entry-unsupported' };
    }

    const nextPos = pos + 46 + nameLen + extraLen + commentLen;
    if (nextPos > cdEnd) {
      return { ok: false, reason: 'parse-error', detail: 'truncated-cd-name' };
    }
    if (localHeaderOffset + 30 > cdOffset) {
      return { ok: false, reason: 'parse-error', detail: 'invalid-local-offset' };
    }
    if (
      bytes[localHeaderOffset] !== 0x50 ||
      bytes[localHeaderOffset + 1] !== 0x4b ||
      bytes[localHeaderOffset + 2] !== 0x03 ||
      bytes[localHeaderOffset + 3] !== 0x04
    ) {
      return { ok: false, reason: 'parse-error', detail: 'bad-local-signature' };
    }
    const localFlags = readU16(bytes, localHeaderOffset + 6);
    if ((localFlags & 0x0001) !== 0) {
      return { ok: false, reason: 'encrypted' };
    }

    const name = decodeEntryName(bytes.subarray(pos + 46, pos + 46 + nameLen), flags);
    const entry: ZipCentralDirEntry = {
      name,
      flags,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      hasDataDescriptor: (flags & 0x0008) !== 0 || (localFlags & 0x0008) !== 0,
    };
    entries.push(entry);
    const list = byName.get(name);
    if (list) list.push(entry);
    else byName.set(name, [entry]);
    pos = nextPos;
  }

  return { ok: true, entries, cdOffset, byName };
}

export interface BoundedPushOptions {
  onFile: (
    file: {
      name: string;
      size: number;
      originalSize: number;
      cdEntry: ZipCentralDirEntry;
    },
    abortAll: (reason: SkipReason, detail?: string) => never,
  ) =>
    | {
        maxEntryBytes: number;
        onComplete: (data: Uint8Array) => void;
        onEntrySkip?: (reason: SkipReason, detail?: string) => void;
      }
    | null;
  cd: ParseCentralDirResult & { ok: true };
  maxTotalBytes: number;
  ratioFloorBytes: number;
  maxRatio: number;
  sliceBytes?: number;
  /** Optional hook for tests to observe peak in-memory output bytes during inflation. */
  onProgressBytes?: (inflatedTotal: number) => void;
}

export type BoundedUnzipOutcome =
  | { ok: true; totalInflated: number }
  | { ok: false; reason: SkipReason; detail?: string };

/**
 * Extracts selected entries directly from their validated Central Directory offsets,
 * feeding compressed deflate data in tiny 256-byte slices so peak memory stays strictly bounded
 * even against deceptive headers or data-descriptor zip bombs.
 */
export function runBoundedUnzip(bytes: Uint8Array, opts: BoundedPushOptions): BoundedUnzipOutcome {
  const sliceSize = opts.sliceBytes ?? INFLATE_INPUT_SLICE_BYTES;
  let totalInflated = 0;
  const state: { fatal: { reason: SkipReason; detail?: string } | null } = { fatal: null };
  const abortAll: (reason: SkipReason, detail?: string) => never = (reason, detail) => {
    state.fatal = { reason, ...(detail ? { detail } : {}) };
    throw new StopInflateSignal();
  };

  try {
    for (const cdEntry of opts.cd.entries) {
      if (state.fatal) break;

      const plan = opts.onFile(
        {
          name: cdEntry.name,
          size: cdEntry.compressedSize,
          originalSize: cdEntry.uncompressedSize,
          cdEntry,
        },
        abortAll,
      );
      if (!plan) continue;

      if (cdEntry.compressionMethod !== 0 && cdEntry.compressionMethod !== 8) {
        if (plan.onEntrySkip) {
          plan.onEntrySkip('parse-error', 'unsupported-compression');
          continue;
        }
        abortAll('parse-error', 'unsupported-compression');
      }

      // Compute exact payload start from local file header (handles data descriptors seamlessly).
      const localNameLen = readU16(bytes, cdEntry.localHeaderOffset + 26);
      const localExtraLen = readU16(bytes, cdEntry.localHeaderOffset + 28);
      const dataStart = cdEntry.localHeaderOffset + 30 + localNameLen + localExtraLen;
      const dataEnd = dataStart + cdEntry.compressedSize;
      if (dataEnd > opts.cd.cdOffset || dataEnd > bytes.length) {
        abortAll('parse-error', 'entry-out-of-bounds');
      }

      const compressedSize = Math.max(1, cdEntry.compressedSize);
      if (cdEntry.uncompressedSize > plan.maxEntryBytes) {
        if (plan.onEntrySkip) {
          plan.onEntrySkip('too-large');
          continue;
        }
        abortAll('zip-limit', 'part-size');
      }
      if (totalInflated + cdEntry.uncompressedSize > opts.maxTotalBytes) {
        abortAll('zip-limit', 'uncompressed-limit');
      }
      if (
        cdEntry.uncompressedSize > opts.ratioFloorBytes &&
        cdEntry.uncompressedSize / compressedSize > opts.maxRatio
      ) {
        abortAll('zip-limit', 'expansion-ratio');
      }

      const payload = bytes.subarray(dataStart, dataEnd);

      if (cdEntry.compressionMethod === 0) {
        // STORE: uncompressed bytes directly.
        if (payload.byteLength > plan.maxEntryBytes) {
          if (plan.onEntrySkip) {
            plan.onEntrySkip('too-large');
            continue;
          }
          abortAll('zip-limit', 'part-size');
        }
        totalInflated += payload.byteLength;
        opts.onProgressBytes?.(totalInflated);
        if (totalInflated > opts.maxTotalBytes) {
          abortAll('zip-limit', 'uncompressed-limit');
        }
        plan.onComplete(payload.slice());
        continue;
      }

      // DEFLATE: stream in bounded input slices so decoder cannot allocate unbounded output at once.
      const chunks: Uint8Array[] = [];
      let fileBytes = 0;
      let entrySkipped = false;
      let entryDone = false;

      const inflater = new Inflate((chunk, final) => {
        if (state.fatal || entrySkipped) return;
        fileBytes += chunk.byteLength;
        totalInflated += chunk.byteLength;
        opts.onProgressBytes?.(totalInflated);

        if (fileBytes > plan.maxEntryBytes) {
          chunks.length = 0;
          if (plan.onEntrySkip) {
            entrySkipped = true;
            plan.onEntrySkip('too-large');
            return;
          }
          abortAll('zip-limit', 'part-size');
        }
        if (cdEntry.uncompressedSize > 0 && fileBytes > cdEntry.uncompressedSize) {
          chunks.length = 0;
          abortAll('zip-limit', 'size-mismatch');
        }
        if (totalInflated > opts.maxTotalBytes) {
          chunks.length = 0;
          abortAll('zip-limit', 'uncompressed-limit');
        }
        if (fileBytes > opts.ratioFloorBytes && fileBytes / compressedSize > opts.maxRatio) {
          chunks.length = 0;
          abortAll('zip-limit', 'expansion-ratio');
        }

        if (chunk.byteLength > 0) chunks.push(chunk.slice());
        if (final) entryDone = true;
      });

      try {
        for (let off = 0; off < payload.length; off += sliceSize) {
          if (state.fatal || entrySkipped || entryDone) break;
          const end = Math.min(payload.length, off + sliceSize);
          inflater.push(payload.subarray(off, end), end === payload.length);
        }
        if (payload.length === 0 && !entryDone) {
          inflater.push(new Uint8Array(0), true);
        }
      } catch (cause) {
        if (cause instanceof StopInflateSignal) throw cause;
        if (plan.onEntrySkip) {
          entrySkipped = true;
          plan.onEntrySkip('parse-error', 'corrupt-entry');
          continue;
        }
        abortAll('parse-error', 'corrupt-entry');
      }

      if (entrySkipped) continue;
      if (state.fatal) break;

      const merged = new Uint8Array(fileBytes);
      let outOffset = 0;
      for (const c of chunks) {
        merged.set(c, outOffset);
        outOffset += c.byteLength;
      }
      chunks.length = 0;
      plan.onComplete(merged);
    }
  } catch (cause) {
    if (cause instanceof StopInflateSignal && state.fatal) {
      return { ok: false, ...state.fatal };
    }
    if (state.fatal) return { ok: false, ...state.fatal };
    return { ok: false, reason: 'parse-error' };
  }

  if (state.fatal) return { ok: false, ...state.fatal };
  return { ok: true, totalInflated };
}
