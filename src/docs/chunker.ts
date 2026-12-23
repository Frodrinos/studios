/**
 * Prose and code-aware document chunker with lossless overlap tracking (`overlapPrefixChars`).
 * Joining `chunks.map(c => c.text.slice(c.overlapPrefixChars)).join('')` recovers the full
 * document text without storing a duplicate blob in IndexedDB.
 */
import { estimateContextTokens } from '@/src/prompts/context';
import { tokenizeText } from './tokenizer';
import type { ContextChunkRecord, DocumentKind } from './types';

const PROSE_TARGET_TOKENS = 320;
const PROSE_MAX_TOKENS = 460;
const PROSE_OVERLAP_CHARS = 180;

const CODE_TARGET_TOKENS = 360;
const CODE_MAX_TOKENS = 540;
const CODE_OVERLAP_LINES = 5;

export interface ParsedPage {
  page: number;
  text: string;
}

export interface ParsedSlide {
  slide: number;
  title?: string;
  text: string;
  notes?: string;
}

export interface ChunkDocumentInput {
  docId: string;
  kind: DocumentKind;
  text: string;
  language?: string;
  pages?: ParsedPage[];
  slides?: ParsedSlide[];
}

export type ChunkDraft = Omit<ContextChunkRecord, 'setId' | 'docId'>;

const HEADING_RE = /^#{1,6}\s+(.+?)\s*#*$/;
const CODE_DECL_RE =
  /^(?:export\s+(?:default\s+)?)?(?:public\s+|private\s+|protected\s+|static\s+|abstract\s+|async\s+|inline\s+|virtual\s+|override\s+)*(?:def|class|function|interface|type|enum|struct|trait|impl|fn|func|sub|procedure|module|namespace|const|let|var)\s+([A-Za-z_$][\w$]*)/;
const C_LIKE_FUNC_RE =
  /^(?:(?:static|inline|extern|virtual|constexpr|public|private|protected|final|synchronized)\s+)*[A-Za-z_][\w:<>*&\s]{1,48}\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*(?:const\s*)?(?:\{|$)/;

function buildChunk(
  docId: string,
  index: number,
  text: string,
  overlapPrefixChars: number,
  heading?: string,
  location?: string,
): ChunkDraft {
  const { tf, tokenLen } = tokenizeText(text);
  return {
    id: `${docId}:${index}`,
    index,
    ...(heading ? { heading } : {}),
    ...(location ? { location } : {}),
    text,
    overlapPrefixChars,
    approxTokens: estimateContextTokens(text),
    tf,
    tokenLen,
  };
}

/** Finds a clean overlap prefix from the tail of `previous` without breaking surrogate pairs. */
function tailOverlap(previous: string, maxChars: number): string {
  if (!previous || maxChars <= 0) return '';
  if (previous.length <= maxChars) return previous;
  let start = previous.length - maxChars;
  // Prefer starting at a newline or whitespace boundary inside the overlap window.
  const newline = previous.indexOf('\n', start);
  if (newline >= 0 && previous.length - newline >= 40) {
    start = newline + 1;
  } else {
    const space = previous.indexOf(' ', start);
    if (space >= 0 && previous.length - space >= 40) {
      start = space + 1;
    }
  }
  return previous.slice(start);
}

/** Splits a segment into contiguous offset-preserving sentence spans so `spans.join('') === segment`. */
export function splitIntoSentenceSpans(segment: string): string[] {
  if (!segment) return [];
  const spans: string[] = [];
  let start = 0;
  let i = 0;
  const len = segment.length;

  while (i < len) {
    const ch = segment[i]!;
    if (ch === '\n') {
      while (i < len && segment[i] === '\n') i++;
      spans.push(segment.slice(start, i));
      start = i;
      continue;
    }
    if ((ch === '.' || ch === '!' || ch === '?') && i > start) {
      let j = i;
      while (j < len && (segment[j] === '.' || segment[j] === '!' || segment[j] === '?')) j++;
      if (j === len) {
        spans.push(segment.slice(start, j));
        start = j;
        i = j;
        continue;
      }
      const next = segment[j]!;
      if (next === ' ' || next === '\t' || next === '\n') {
        while (j < len && (segment[j] === ' ' || segment[j] === '\t' || segment[j] === '\n')) j++;
        spans.push(segment.slice(start, j));
        start = j;
        i = j;
        continue;
      }
      i = j;
      continue;
    }
    i++;
  }
  if (start < len) {
    spans.push(segment.slice(start));
  }
  return spans;
}

/** Splits a single oversized paragraph at sentence boundaries so chunk sizes stay bounded. */
function splitLongSegment(segment: string, maxTokens: number): string[] {
  if (estimateContextTokens(segment) <= maxTokens) return [segment];
  // Offset-based split guarantees lossless concatenation even with leading punctuation (`...`, `!!!`).
  const sentences = splitIntoSentenceSpans(segment);
  const pieces: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (current && estimateContextTokens(current + sentence) > maxTokens) {
      pieces.push(current);
      current = sentence;
    } else {
      current += sentence;
    }
    if (estimateContextTokens(current) > maxTokens) {
      // Hard char split on very long line without punctuation.
      const approxCharCap = Math.max(200, Math.floor(maxTokens * 2.4));
      while (current.length > approxCharCap) {
        let cut = current.lastIndexOf(' ', approxCharCap);
        if (cut < approxCharCap * 0.5) cut = approxCharCap;
        pieces.push(current.slice(0, cut));
        current = current.slice(cut);
      }
    }
  }
  if (current) pieces.push(current);
  return pieces;
}

/** Splits prose into lossless chunks while tracking nearest Markdown headings. */
function chunkProseStream(
  docId: string,
  text: string,
  startIndex: number,
  location?: string,
  initialHeading?: string,
): ChunkDraft[] {
  if (!text) return [];
  // Keep delimiters attached to segments so concatenation is 100% lossless.
  const rawParagraphs = text.split(/(?<=\n\n)/);
  const segments: Array<{ text: string; heading?: string }> = [];
  let currentHeading = initialHeading;

  for (const para of rawParagraphs) {
    if (!para) continue;
    const firstLine = para.split('\n', 1)[0]?.trim() ?? '';
    const headingMatch = HEADING_RE.exec(firstLine);
    if (headingMatch) currentHeading = headingMatch[1]!.slice(0, 120);
    for (const piece of splitLongSegment(para, PROSE_MAX_TOKENS)) {
      segments.push({ text: piece, heading: currentHeading });
    }
  }

  const chunks: ChunkDraft[] = [];
  let body = '';
  let chunkHeading = segments[0]?.heading;
  let prevBody = '';
  let idx = startIndex;

  const flush = () => {
    if (!body) return;
    const overlap = chunks.length > 0 ? tailOverlap(prevBody, PROSE_OVERLAP_CHARS) : '';
    chunks.push(buildChunk(docId, idx++, overlap + body, overlap.length, chunkHeading, location));
    prevBody = body;
    body = '';
  };

  for (const seg of segments) {
    const nextHeadingChanged = body && seg.heading && seg.heading !== chunkHeading && estimateContextTokens(body) >= 120;
    if (nextHeadingChanged || (body && estimateContextTokens(body + seg.text) > PROSE_TARGET_TOKENS)) {
      flush();
      chunkHeading = seg.heading;
    }
    if (!body) chunkHeading = seg.heading;
    body += seg.text;
  }
  flush();
  return chunks;
}

function detectCodeSymbol(line: string): string | undefined {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*')) return undefined;
  const match = CODE_DECL_RE.exec(trimmed) ?? C_LIKE_FUNC_RE.exec(trimmed);
  if (!match) return undefined;
  return trimmed.slice(0, 96);
}

/** Splits source code along top-level declarations with exact 1-based line numbers and lossless overlap. */
function chunkCode(docId: string, text: string): ChunkDraft[] {
  if (!text) return [];
  // Split preserving '\n' on every line so joining is 100% lossless.
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [text];
  const chunks: ChunkDraft[] = [];
  let startLine = 0;
  let currentHeading: string | undefined;
  let idx = 0;

  while (startLine < lines.length) {
    let endLine = startLine;
    let body = '';
    let chunkHeading = currentHeading;
    let hasOwnHeading = false;

    while (endLine < lines.length) {
      const line = lines[endLine]!;
      const isTopLevel = !/^[ \t]/.test(line);
      const symbol = isTopLevel ? detectCodeSymbol(line) : undefined;

      // Start a new chunk at a top-level declaration once we have a solid chunk already.
      if (
        symbol &&
        endLine > startLine &&
        estimateContextTokens(body) >= Math.floor(CODE_TARGET_TOKENS * 0.55)
      ) {
        break;
      }

      const candidate = body + line;
      if (endLine > startLine && estimateContextTokens(candidate) > CODE_MAX_TOKENS) {
        break;
      }

      if (symbol) {
        currentHeading = symbol;
        if (!hasOwnHeading) {
          chunkHeading = symbol;
          hasOwnHeading = true;
        }
      }
      body = candidate;
      endLine++;

      if (estimateContextTokens(body) >= CODE_TARGET_TOKENS && line.trim() === '') {
        break;
      }
    }

    // Handle a single giant line cleanly.
    if (endLine === startLine) {
      body = lines[startLine]!;
      endLine = startLine + 1;
    }

    const overlapStart = chunks.length > 0 ? Math.max(0, startLine - CODE_OVERLAP_LINES) : startLine;
    const overlapText = overlapStart < startLine ? lines.slice(overlapStart, startLine).join('') : '';
    const location = `lines ${startLine + 1}-${endLine}`;
    chunks.push(buildChunk(docId, idx++, overlapText + body, overlapText.length, chunkHeading, location));
    startLine = endLine;
  }

  return chunks;
}

/** Chunks a parsed document into searchable chunks with lossless overlapPrefixChars. */
export function chunkDocument(input: ChunkDocumentInput): ChunkDraft[] {
  if (input.kind === 'code') {
    return chunkCode(input.docId, input.text);
  }

  if (input.pages?.length) {
    const out: ChunkDraft[] = [];
    let idx = 0;
    for (let i = 0; i < input.pages.length; i++) {
      const page = input.pages[i]!;
      const separator = i > 0 ? '\n\n' : '';
      const pageText = separator + page.text;
      if (!page.text.trim()) continue;
      const pageChunks = chunkProseStream(input.docId, pageText, idx, `p. ${page.page}`);
      for (const c of pageChunks) {
        out.push(c);
        idx++;
      }
    }
    return out;
  }

  if (input.slides?.length) {
    const out: ChunkDraft[] = [];
    let idx = 0;
    for (let i = 0; i < input.slides.length; i++) {
      const slide = input.slides[i]!;
      const parts = [slide.text.trim()];
      if (slide.notes?.trim()) parts.push(`Notes: ${slide.notes.trim()}`);
      const combined = parts.filter(Boolean).join('\n\n');
      if (!combined) continue;
      const prefix = i > 0 ? '\n\n' : '';
      const heading = slide.title?.trim() || `Slide ${slide.slide}`;
      const slideChunks = chunkProseStream(input.docId, prefix + combined, idx, `slide ${slide.slide}`, heading);
      for (const c of slideChunks) {
        out.push(c);
        idx++;
      }
    }
    return out;
  }

  return chunkProseStream(input.docId, input.text, 0);
}

/** Losslessly reconstructs full text from ordered document chunks. */
export function reconstructDocumentText(chunks: ReadonlyArray<Pick<ContextChunkRecord, 'text' | 'overlapPrefixChars'>>): string {
  return chunks.map((c) => c.text.slice(c.overlapPrefixChars)).join('');
}
