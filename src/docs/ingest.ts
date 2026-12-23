/**
 * Local document ingestion pipeline running in the offscreen document (and inline paste in popup).
 * Reads staged files from IndexedDB (`suflyor/documents` -> `staging`), applies safety filters,
 * parses TXT/MD/code/PDF/DOCX/PPTX/ZIP/images, chunks, writes final records atomically, and
 * deletes staging blobs in `finally`.
 */
import { estimateContextTokens } from '@/src/prompts/context';
import { chunkDocument, type ParsedPage, type ParsedSlide } from './chunker';
import { parseDocx } from './parsers/docx';
import { parseImageDocument } from './parsers/image';
import { parsePdf } from './parsers/pdf';
import { parsePptx } from './parsers/pptx';
import { parseTextFile, truncateTextCleanly } from './parsers/text';
import { extractZipEntries } from './parsers/zip';
import { checkUploadedFile, redactSecrets } from './safety';
import { DocsStoreError, type DocsStore } from './store';
import type {
  ContextDocumentRecord,
  DocumentKind,
  IngestProgress,
  IngestResult,
  SkippedFileEntry,
} from './types';

export interface IngestJobOptions {
  store: DocsStore;
  workerSrc?: string;
  ocrImage?: (dataUrl: string, signal?: AbortSignal) => Promise<string>;
  onProgress?: (progress: IngestProgress) => void;
  signal?: AbortSignal;
}

export interface ParsedItem {
  title: string;
  kind: DocumentKind;
  language?: string;
  sourceBytes: number;
  text: string;
  pages?: ParsedPage[];
  slides?: ParsedSlide[];
  pageCount?: number;
  ocrPages?: number;
  truncated?: boolean;
  warnings?: string[];
}

/**
 * Redacts private keys and access tokens from every text field of a parsed document (body, pages,
 * slide titles and notes), whatever its format, and records a `secrets-redacted` warning.
 */
export function redactParsedItem(item: ParsedItem): ParsedItem {
  let total = 0;
  const clean = (value: string) => {
    const result = redactSecrets(value);
    total += result.redacted;
    return result.text;
  };
  const next: ParsedItem = {
    ...item,
    title: clean(item.title),
    text: clean(item.text),
    ...(item.pages ? { pages: item.pages.map((page) => ({ ...page, text: clean(page.text) })) } : {}),
    ...(item.slides
      ? {
          slides: item.slides.map((slide) => ({
            ...slide,
            text: clean(slide.text),
            ...(slide.title !== undefined ? { title: clean(slide.title) } : {}),
            ...(slide.notes !== undefined ? { notes: clean(slide.notes) } : {}),
          })),
        }
      : {}),
  };
  if (total === 0) return item;
  return { ...next, warnings: [...(item.warnings ?? []), 'secrets-redacted'] };
}

/** Instantly ingests pasted plain text or code directly inside the popup (no file picker or offscreen needed). */
export async function ingestInlineText(
  store: DocsStore,
  setId: string,
  title: string,
  rawText: string,
  kind: 'text' | 'code' = 'text',
): Promise<{ doc: ContextDocumentRecord }> {
  const safeTitle = redactSecrets(title);
  const cleanTitle = safeTitle.text.trim().replace(/\s+/g, ' ').slice(0, 120) || 'Pasted note.txt';
  const { text: normalized, redacted } = redactSecrets(rawText.replace(/\r\n?/g, '\n').trim());
  if (!normalized) throw new Error('Text is empty.');
  const { text, truncated } = truncateTextCleanly(normalized);
  const warnings = truncated ? ['text-capped'] : [];
  if (redacted || safeTitle.redacted) warnings.push('secrets-redacted');
  const docId = crypto.randomUUID();
  const chunks = chunkDocument({ docId, kind, text });
  const doc: Omit<ContextDocumentRecord, 'setId'> = {
    id: docId,
    title: cleanTitle,
    kind,
    enabled: true,
    sourceBytes: new TextEncoder().encode(rawText).byteLength,
    textChars: text.length,
    approxTokens: estimateContextTokens(text),
    chunkCount: chunks.length,
    ...(truncated ? { truncated: true } : {}),
    ...(warnings.length ? { warnings } : {}),
    createdAt: Date.now(),
  };
  const saved = await store.addDocument(setId, doc, chunks);
  return { doc: saved.doc };
}

async function parseSingleFile(
  path: string,
  kind: DocumentKind,
  bytes: Uint8Array,
  mimeType: string,
  language: string | undefined,
  opts: IngestJobOptions,
  onOcrProgress: (done: number, total: number) => void,
): Promise<{ ok: true; item: ParsedItem } | { ok: false; skip: SkippedFileEntry }> {
  if (kind === 'text' || kind === 'code') {
    const parsed = parseTextFile(bytes, kind, language);
    if (!parsed.ok) return { ok: false, skip: { name: path, reason: parsed.reason, detail: parsed.detail } };
    return {
      ok: true,
      item: {
        title: path,
        kind,
        ...(language ? { language } : {}),
        sourceBytes: bytes.byteLength,
        text: parsed.text,
        truncated: parsed.truncated,
        warnings: parsed.warnings,
      },
    };
  }

  if (kind === 'docx') {
    const parsed = parseDocx(bytes);
    if (!parsed.ok) return { ok: false, skip: { name: path, reason: parsed.reason, detail: parsed.detail } };
    return {
      ok: true,
      item: {
        title: path,
        kind: 'docx',
        sourceBytes: bytes.byteLength,
        text: parsed.text,
        truncated: parsed.truncated,
        warnings: parsed.warnings,
      },
    };
  }

  if (kind === 'pptx') {
    const parsed = parsePptx(bytes);
    if (!parsed.ok) return { ok: false, skip: { name: path, reason: parsed.reason, detail: parsed.detail } };
    return {
      ok: true,
      item: {
        title: path,
        kind: 'pptx',
        sourceBytes: bytes.byteLength,
        text: parsed.text,
        slides: parsed.slides,
        pageCount: parsed.slides.length,
        truncated: parsed.truncated,
        warnings: parsed.warnings,
      },
    };
  }

  if (kind === 'pdf') {
    const parsed = await parsePdf(bytes, {
      workerSrc: opts.workerSrc,
      ocrPage: opts.ocrImage,
      onOcrProgress,
      signal: opts.signal,
    });
    if (!parsed.ok) return { ok: false, skip: { name: path, reason: parsed.reason, detail: parsed.detail } };
    return {
      ok: true,
      item: {
        title: path,
        kind: 'pdf',
        sourceBytes: bytes.byteLength,
        text: parsed.text,
        pages: parsed.pages,
        pageCount: parsed.pageCount,
        ...(parsed.ocrPages > 0 ? { ocrPages: parsed.ocrPages } : {}),
        truncated: parsed.truncated,
        warnings: parsed.warnings,
      },
    };
  }

  // Image document
  if (!opts.ocrImage) {
    return { ok: false, skip: { name: path, reason: 'parse-error', detail: 'ocr-unavailable' } };
  }
  const parsed = await parseImageDocument(bytes, mimeType, opts.ocrImage);
  if (!parsed.ok) return { ok: false, skip: { name: path, reason: parsed.reason, detail: parsed.detail } };
  return {
    ok: true,
    item: {
      title: path,
      kind: 'image',
      sourceBytes: bytes.byteLength,
      text: parsed.text,
      ocrPages: 1,
      truncated: parsed.truncated,
      warnings: parsed.warnings,
    },
  };
}

type StoredText = { index: number; text: string; overlapPrefixChars?: number };

function joinStoredText(chunks: StoredText[]): string {
  return [...chunks].sort((a, b) => a.index - b.index).map((chunk) => chunk.text.slice(chunk.overlapPrefixChars ?? 0)).join('');
}

/**
 * Processes a staged ingestion job incrementally in offscreen (never buffering every file's raw
 * bytes at once) and deletes staging blobs in `finally`. Distinguishes missing-set errors from
 * quota/set limits and accounts for remaining unprocessed files when a limit is hit.
 */
export async function ingestStagingJob(jobId: string, opts: IngestJobOptions): Promise<IngestResult> {
  const { store, onProgress, signal } = opts;
  const added: ContextDocumentRecord[] = [];
  const skipped: SkippedFileEntry[] = [];
  let setId = '';

  try {
    const job = await store.getStagingJob(jobId);
    if (!job) {
      return { ok: false, jobId, setId: '', added, skipped, error: 'Upload job not found.' };
    }
    // The returned Blobs remain readable after deletion, even if the helper closes.
    await store.deleteStagingJob(jobId);
    setId = job.setId;

    // Verify target set still exists before reading any blobs.
    const targetSet = await store.getSet(setId);
    if (!targetSet) {
      const error = 'Target document set was deleted.';
      onProgress?.({
        jobId,
        setId,
        phase: 'error',
        fileIndex: 0,
        fileTotal: 0,
        addedCount: 0,
        skipped: [],
        error,
      });
      return { ok: false, jobId, setId, added, skipped, error };
    }

    let processedUnits = 0;
    let totalUnits = job.files.length;
    let stopLimitReason: 'library-limit' | 'set-limit' | null = null;
    let setDeletedError: string | null = null;

    const emit = (patch: Partial<IngestProgress>) => {
      onProgress?.({
        jobId,
        setId,
        phase: 'reading',
        fileIndex: processedUnits,
        fileTotal: totalUnits,
        addedCount: added.length,
        skipped: [...skipped],
        ...patch,
      });
    };

    // Compare the stored text of documents with the same kind and length. Uploading a file again
    // must not double its weight in answers.
    const alreadyInSet = async (kind: DocumentKind, textChars: number, chunks: StoredText[]): Promise<boolean> => {
      const candidates = new Set((await store.listDocuments(setId))
        .filter((doc) => doc.enabled && doc.kind === kind && doc.textChars === textChars)
        .map((doc) => doc.id));
      if (candidates.size === 0) return false;
      const stored = new Map<string, StoredText[]>();
      for (const chunk of (await store.getSetChunksForIndex(setId))?.chunks ?? []) {
        if (candidates.has(chunk.docId)) stored.set(chunk.docId, [...(stored.get(chunk.docId) ?? []), chunk]);
      }
      const text = joinStoredText(chunks);
      return [...stored.values()].some((docChunks) => joinStoredText(docChunks) === text);
    };

    const persistUnit = async (
      path: string,
      kind: DocumentKind,
      bytes: Uint8Array,
      mimeType: string,
      language?: string,
    ): Promise<boolean> => {
      if (stopLimitReason) {
        skipped.push({ name: path, reason: stopLimitReason });
        return true;
      }
      if (signal?.aborted) return false;

      processedUnits++;
      emit({ phase: 'reading', fileIndex: processedUnits, currentFile: path });

      const parsed = await parseSingleFile(
        path,
        kind,
        bytes,
        mimeType,
        language,
        opts,
        (ocrPage, ocrTotal) => emit({ phase: 'ocr', fileIndex: processedUnits, currentFile: path, ocrPage, ocrTotal }),
      );

      if (signal?.aborted) return false;

      if (!parsed.ok) {
        skipped.push(parsed.skip);
        return true;
      }

      emit({ phase: 'indexing', fileIndex: processedUnits, currentFile: path });
      const item = redactParsedItem(parsed.item);
      const docId = crypto.randomUUID();
      const chunks = chunkDocument({
        docId,
        kind: item.kind,
        text: item.text,
        language: item.language,
        pages: item.pages,
        slides: item.slides,
      });
      if (chunks.length === 0) {
        skipped.push({ name: path, reason: 'empty' });
        return true;
      }
      if (await alreadyInSet(item.kind, item.text.length, chunks)) {
        skipped.push({ name: path, reason: 'duplicate' });
        return true;
      }

      try {
        const saved = await store.addDocument(
          setId,
          {
            id: docId,
            title: item.title,
            kind: item.kind,
            ...(item.language ? { language: item.language } : {}),
            enabled: true,
            sourceBytes: item.sourceBytes,
            textChars: item.text.length,
            approxTokens: estimateContextTokens(item.text),
            chunkCount: chunks.length,
            ...(item.pageCount !== undefined ? { pageCount: item.pageCount } : {}),
            ...(item.ocrPages !== undefined ? { ocrPages: item.ocrPages } : {}),
            ...(item.truncated ? { truncated: true } : {}),
            ...(item.warnings?.length ? { warnings: item.warnings } : {}),
            createdAt: Date.now(),
          },
          chunks,
        );
        added.push(saved.doc);
        return true;
      } catch (cause) {
        if (cause instanceof DocsStoreError) {
          if (cause.code === 'not-found') {
            setDeletedError = cause.message;
            return false;
          }
          const reason: 'library-limit' | 'set-limit' =
            cause.code === 'library-limit' || cause.code === 'quota-exceeded' ? 'library-limit' : 'set-limit';
          skipped.push({ name: path, reason, detail: cause.message });
          stopLimitReason = reason;
          return true;
        }
        skipped.push({ name: path, reason: 'parse-error' });
        return true;
      }
    };

    for (const file of job.files) {
      if (signal?.aborted) {
        emit({ phase: 'cancelled', fileIndex: processedUnits });
        return { ok: true, jobId, setId, added, skipped, cancelled: true };
      }
      const checked = checkUploadedFile(file);
      if (!checked.ok) {
        skipped.push(checked.skip);
        continue;
      }
      const safePath = checked.path;
      if (stopLimitReason) {
        skipped.push({ name: safePath, reason: stopLimitReason });
        continue;
      }

      const bytes = new Uint8Array(await file.blob.arrayBuffer());
      if (signal?.aborted) {
        emit({ phase: 'cancelled', fileIndex: processedUnits });
        return { ok: true, jobId, setId, added, skipped, cancelled: true };
      }

      if (checked.kind === 'zip') {
        const extracted = extractZipEntries(bytes);
        skipped.push(...extracted.skipped);
        if (!extracted.ok) {
          skipped.push({
            name: safePath,
            reason: extracted.reason,
            ...(extracted.detail ? { detail: extracted.detail } : {}),
          });
          continue;
        }
        // Adjust total count to reflect extracted entries in place of the ZIP wrapper.
        totalUnits = Math.max(processedUnits + extracted.entries.length, totalUnits - 1 + extracted.entries.length);
        for (const entry of extracted.entries) {
          const ok = await persistUnit(
            entry.path,
            entry.kind,
            entry.bytes,
            entry.kind === 'image' ? 'image/png' : 'application/octet-stream',
            entry.language,
          );
          if (!ok) break;
        }
      } else {
        await persistUnit(safePath, checked.kind, bytes, file.mimeType, checked.language);
      }

      if (setDeletedError) {
        emit({ phase: 'error', fileIndex: processedUnits, error: setDeletedError });
        return { ok: false, jobId, setId, added, skipped, error: setDeletedError };
      }
      if (signal?.aborted) {
        emit({ phase: 'cancelled', fileIndex: processedUnits });
        return { ok: true, jobId, setId, added, skipped, cancelled: true };
      }
    }

    emit({ phase: 'done', fileIndex: processedUnits });
    return { ok: true, jobId, setId, added, skipped };
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : 'Document ingestion failed.';
    onProgress?.({
      jobId,
      setId,
      phase: 'error',
      fileIndex: 0,
      fileTotal: 0,
      addedCount: added.length,
      skipped: [...skipped],
      error,
    });
    return { ok: false, jobId, setId, added, skipped, error };
  } finally {
    await store.deleteStagingJob(jobId).catch(() => {});
  }
}
