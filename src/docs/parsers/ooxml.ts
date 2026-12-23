/**
 * Bounded OOXML ZIP extraction and safe XML parsing (`fflate` + `DOMParser`).
 * Validates Central Directory metadata first, then streams bounded 64 KiB slices with
 * immediate decoder termination on any limit violation (entry count, part size, cumulative size,
 * expansion ratio, traversal, macro, encryption, DTD/entity, and XML depth).
 */
import {
  MAX_OOXML_ENTRIES,
  MAX_OOXML_PART_BYTES,
  MAX_OOXML_TOTAL_BYTES,
  MAX_XML_DEPTH,
  MAX_ZIP_EXPANSION_RATIO,
  MAX_ZIP_RATIO_FLOOR_BYTES,
  sanitizeRelativePath,
} from '../safety';
import type { SkipReason } from '../types';
import { parseZipCentralDirectory, runBoundedUnzip } from './zip-bounds';

export type OoxmlExtractResult =
  | { ok: true; parts: Map<string, Uint8Array> }
  | { ok: false; reason: SkipReason; detail?: string };

const MACRO_PART_RE = /(?:^|\/)(?:vbaProject\.bin|vbaData\.xml|activeX\/)/i;
const ENCRYPTED_PART_RE = /^(?:EncryptedPackage|EncryptionInfo)$/i;
const DTD_OR_ENTITY_RE = /<!(?:DOCTYPE|ENTITY)\b/i;

/** Element name without its namespace prefix. */
export function localName(el: Element): string {
  const name = el.localName || el.nodeName;
  const colon = name.indexOf(':');
  return colon >= 0 ? name.slice(colon + 1) : name;
}

/** Extracts allowlisted OOXML parts with Central Directory validation and bounded streaming decompression. */
export function extractOoxmlParts(
  bytes: Uint8Array,
  allowEntry: (path: string) => boolean,
  options?: { onProgressBytes?: (inflatedTotal: number) => void },
): OoxmlExtractResult {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    // Encrypted OLE2 container (password-protected DOCX/PPTX starts with D0 CF 11 E0).
    if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
      return { ok: false, reason: 'encrypted' };
    }
    return { ok: false, reason: 'parse-error', detail: 'invalid-zip' };
  }

  const cd = parseZipCentralDirectory(bytes, MAX_OOXML_ENTRIES);
  if (!cd.ok) return cd;

  // Validate all CD entries up front (macros, encryption, duplicate/unsafe paths, nested ZIP).
  const seenCd = new Set<string>();
  for (const entry of cd.entries) {
    if (entry.name.endsWith('/')) continue;
    const clean = sanitizeRelativePath(entry.name);
    if (!clean.ok) return { ok: false, reason: 'unsafe-path' };
    if (seenCd.has(clean.path)) return { ok: false, reason: 'parse-error', detail: 'duplicate-entry' };
    seenCd.add(clean.path);
    if (ENCRYPTED_PART_RE.test(clean.path)) return { ok: false, reason: 'encrypted' };
    if (MACRO_PART_RE.test(clean.path)) return { ok: false, reason: 'macro' };
    if (clean.path.toLowerCase().endsWith('.zip')) return { ok: false, reason: 'zip-limit', detail: 'nested-archive' };
  }

  const parts = new Map<string, Uint8Array>();
  const outcome = runBoundedUnzip(bytes, {
    cd,
    maxTotalBytes: MAX_OOXML_TOTAL_BYTES,
    ratioFloorBytes: MAX_ZIP_RATIO_FLOOR_BYTES,
    maxRatio: MAX_ZIP_EXPANSION_RATIO,
    onProgressBytes: options?.onProgressBytes,
    onFile(file, abortAll) {
      if (file.name.endsWith('/')) return null;
      const clean = sanitizeRelativePath(file.name);
      if (!clean.ok) return abortAll('unsafe-path');
      const path = clean.path;
      if (!allowEntry(path)) return null;
      return {
        maxEntryBytes: MAX_OOXML_PART_BYTES,
        onComplete(data) {
          parts.set(path, data);
        },
      };
    },
  });

  if (!outcome.ok) return outcome;
  return { ok: true, parts };
}

function checkXmlDepth(node: Node, depth: number): boolean {
  if (depth > MAX_XML_DEPTH) return false;
  let child = node.firstChild;
  while (child) {
    if (child.nodeType === 1 && !checkXmlDepth(child, depth + 1)) return false;
    child = child.nextSibling;
  }
  return true;
}

/** Parses an OOXML part with `DOMParser`, rejecting DTD/entity declarations and excessive depth. */
export function parseSafeXml(
  bytes: Uint8Array,
): { ok: true; doc: Document } | { ok: false; reason: SkipReason; detail?: string } {
  const xml = new TextDecoder('utf-8').decode(bytes);
  if (DTD_OR_ENTITY_RE.test(xml)) {
    return { ok: false, reason: 'parse-error', detail: 'dtd-forbidden' };
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0 || !doc.documentElement) {
    return { ok: false, reason: 'parse-error', detail: 'invalid-xml' };
  }
  if (!checkXmlDepth(doc.documentElement, 1)) {
    return { ok: false, reason: 'parse-error', detail: 'xml-depth' };
  }
  return { ok: true, doc };
}
