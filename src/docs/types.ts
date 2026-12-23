/**
 * Shared types for local Context documents: IndexedDB records, session activation,
 * ingestion progress, budgets, and pure retrieval interfaces used by both the
 * background service worker and offline evaluation harnesses.
 */
import type { Timestamp } from '@/src/core/contracts';
import type { ContextDoc, ContextPath } from '@/src/prompts/context';

export type DocumentKind = 'pdf' | 'docx' | 'pptx' | 'text' | 'code' | 'image';

/** One subject set stored in IndexedDB (`suflyor/documents` -> `sets`). */
export interface ContextSetRecord {
  id: string;
  name: string;
  /** Monotonically bumped on every document addition, edit, toggle, rename, or deletion. */
  revision: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** One parsed document stored in IndexedDB (`suflyor/documents` -> `documents`). */
export interface ContextDocumentRecord {
  id: string;
  setId: string;
  /** Filename or safe relative path (e.g. "src/quicksort.py", "lab4_report.pdf"). Never an absolute path. */
  title: string;
  kind: DocumentKind;
  /** Detected source language for code files (e.g. "python", "typescript"). */
  language?: string;
  enabled: boolean;
  sourceBytes: number;
  textChars: number;
  /** Exact UTF-8 byte length of the extracted text stored across chunks. */
  textBytes?: number;
  approxTokens: number;
  chunkCount: number;
  pageCount?: number;
  ocrPages?: number;
  /** True when the document hit page, OCR-page, or extracted-text size caps. */
  truncated?: boolean;
  /** Non-fatal parser warnings (e.g. "ocr-capped", "pages-capped", "text-capped"). */
  warnings?: string[];
  createdAt: Timestamp;
}

/** One searchable chunk stored in IndexedDB (`suflyor/documents` -> `chunks`). */
export interface ContextChunkRecord {
  /** Stable key `${docId}:${index}`. */
  id: string;
  setId: string;
  docId: string;
  /** 0-based order inside the document. */
  index: number;
  /** Section heading, slide title, or code symbol signature. */
  heading?: string;
  /** Human-readable locator (e.g. "p. 4", "slide 9", "lines 24-41"). */
  location?: string;
  /** Chunk text, including any leading overlap from the preceding chunk. */
  text: string;
  /** Leading characters duplicated from chunk `index - 1`, allowing lossless full-doc reassembly. */
  overlapPrefixChars: number;
  approxTokens: number;
  /** Precomputed normalized/stemmed term frequencies for fast BM25 scoring. */
  tf: Record<string, number>;
  /** Total normalized token count in `text` (sum of `tf` values). */
  tokenLen: number;
}

/** Ephemeral file staged for offscreen parsing (`suflyor/documents` -> `staging`). */
export interface StagingFileEntry {
  name: string;
  relativePath?: string;
  mimeType: string;
  blob: Blob;
}

/** Ephemeral ingestion batch deleted in `finally` once offscreen parsing completes. */
export interface StagingJobRecord {
  jobId: string;
  setId: string;
  createdAt: Timestamp;
  files: StagingFileEntry[];
}

/**
 * Trusted session-only activation record stored in `chrome.storage.session`.
 * Automatically cleared on browser restart. Never sent raw to content scripts.
 */
export interface ContextActivationRecord {
  setId: string;
  setName: string;
  revision: number;
  enabledDocCount: number;
  approxTokens: number;
  /** True when actively sending matching context; false when paused. */
  enabled: boolean;
  /** Opaque `connectionIdentity` for which the user confirmed sending context. */
  confirmedConnection: string;
  /** True when auto-paused after switching connection/account until re-confirmed. */
  needsConfirm?: boolean;
  /** Monotonic activation generation incremented on every mutation to reject stale async reads/runs. */
  generation?: number;
  updatedAt: Timestamp;
}

// Pure retrieval API (usable without IndexedDB, e.g. by eval harnesses)

/**
 * Minimal chunk input accepted by `buildSetIndex`. Callers with precomputed `tf`, `tokenLen`,
 * and `approxTokens` (e.g. loaded from IndexedDB) skip re-tokenizing; eval harnesses may omit
 * those fields and let `buildSetIndex` compute them directly from `text`.
 */
export interface IndexChunkInput {
  id: string;
  setId: string;
  docId: string;
  docTitle: string;
  docKind: DocumentKind;
  /** Deterministic document order within the set (0-based). Defaults to first-seen order. */
  docOrder?: number;
  /** 0-based chunk index inside the document. */
  index: number;
  heading?: string;
  location?: string;
  text: string;
  overlapPrefixChars?: number;
  approxTokens?: number;
  tf?: Record<string, number>;
  tokenLen?: number;
}

export interface IndexedDocSummary {
  docId: string;
  title: string;
  kind: DocumentKind;
  order: number;
  approxTokens: number;
  headings: string[];
  /** Indices into `LoadedSetIndex.chunks` belonging to this document, in ascending `chunk.index` order. */
  chunkPositions: number[];
}

export interface IndexedChunk {
  id: string;
  setId: string;
  docId: string;
  docTitle: string;
  docKind: DocumentKind;
  docOrder: number;
  index: number;
  heading?: string;
  location?: string;
  text: string;
  overlapPrefixChars: number;
  approxTokens: number;
  tf: Record<string, number>;
  titleTf: Record<string, number>;
  headingTf: Record<string, number>;
  /** Exact (NFKC + lowercased, unstemmed) terms and code identifiers present in this chunk. */
  exactTerms: Set<string>;
  tokenLen: number;
}

/** Pure in-memory BM25 index for a single active document set. */
export interface LoadedSetIndex {
  setId: string;
  setName: string;
  revision: number;
  chunks: IndexedChunk[];
  docs: IndexedDocSummary[];
  /** Total estimated tokens across all enabled documents (lossless, overlap-deduped). */
  totalTokens: number;
  /** Stemmed term document frequency (number of chunks containing the term). */
  df: Map<string, number>;
  /** Exact term document frequency across chunks (for rare-identifier qualification). */
  exactDf: Map<string, number>;
  avgChunkLen: number;
  /** Distinct stemmed vocabulary terms for ASR/OCR fuzzy fallback. */
  vocab: string[];
  /** Character 3-gram/4-gram sets per vocab term for fast fuzzy lookup. */
  vocabNgrams: Map<string, Set<string>>;
}

export type RetrievalPath = ContextPath;

export interface RetrievalQuery {
  path: RetrievalPath;
  /** Primary question or OCR question text (highest weight). */
  primary: string;
  /** Secondary context: last 2 utterances for follow-ups, or OCR option bodies. */
  secondary?: string;
  /** Search terms an AI suggested for this question. They replace the previous turn and have their own relevance gate. */
  keywords?: string[];
  /** Meeting topic (low tie-breaker weight; never qualifies a match on its own). */
  topic?: string;
  /** Answer mode ('fast' | 'think'). Controls chunk caps and whole-doc eligibility. */
  mode?: 'fast' | 'think';
  /**
   * Whole-document token cap for the current model/path.
   * When positive and `index.totalTokens <= wholeDocCapTokens` (and not compact),
   * `retrieve` returns `mode: 'full'` with deterministic byte-stable document ordering.
   * Omit or set to `0` to force excerpt mode.
   */
  wholeDocCapTokens?: number;
  /** Optional explicit cap on excerpt chunks (defaults: 5 fast / 8 think, 2 compact). */
  maxChunks?: number;
  /** Small-context / compact model: disables whole-doc mode and tightens chunk selection. */
  compact?: boolean;
}

export interface RetrievedChunk {
  chunkId: string;
  docId: string;
  docTitle: string;
  docKind: DocumentKind;
  chunkIndex: number;
  heading?: string;
  location?: string;
  text: string;
  score: number;
  approxTokens: number;
  /** True when pulled in via adjacent-chunk expansion rather than a direct BM25 hit. */
  isNeighbor?: boolean;
}

export interface RetrievalManifestEntry {
  title: string;
  headings: string[];
}

export interface RetrievalResult {
  /**
   * - 'full': all enabled docs fit `wholeDocCapTokens` (byte-stable for prompt caching).
   * - 'excerpts': top relevant chunks passed the relevance gate and fit `budgetTokens`.
   * - 'none': relevance gate did not qualify; no excerpts are sent.
   */
  mode: 'full' | 'excerpts' | 'none';
  /**
   * Selected chunks in descending score order (in 'excerpts' mode), or doc-order chunk summaries
   * (in 'full' mode), or empty (in 'none' mode).
   */
  chunks: RetrievedChunk[];
  /**
   * Top BM25-scored chunks in descending score order before budget/neighbor packing.
   * Useful for offline Recall@k / MRR evaluation.
   */
  ranked: RetrievedChunk[];
  /**
   * Ready-to-serialize document entries in deterministic `(docOrder, chunkIndex)` reading order
   * for `buildContextEnvelope`.
   */
  docs: ContextDoc[];
  /** Distinct document titles included in `docs` (in deterministic order). */
  sources: string[];
  /**
   * Compact `<document_index>` manifest. Present in 'excerpts' mode, or in 'none' mode ONLY
   * when the query specifically refers to the user's own lab/project/code.
   */
  manifest?: RetrievalManifestEntry[];
  /** True when the assembled context block is byte-stable and eligible for explicit prompt caching. */
  cacheable: boolean;
  /** Estimated tokens of `docs` + `manifest`. */
  estimatedTokens: number;
  /** True when the relevance gate passed (always true in 'full' mode). */
  qualified: boolean;
}

// Budgets

export type ContextBudgetTier = 'large' | 'standard' | 'small';

export interface ContextBudget {
  windowTokens: number;
  tier: ContextBudgetTier;
  /** 0 when whole-doc mode is disallowed (<16k, compact, Chrome AI, unknown local). */
  wholeDocCapTokens: number;
  excerptCapTokens: number;
}

// Ingestion progress & skip reporting

export type SkipReason =
  | 'secret'
  | 'dot-dir'
  | 'ignored-dir'
  | 'lockfile'
  | 'minified'
  | 'sourcemap'
  | 'binary'
  | 'unsupported'
  | 'too-large'
  | 'unsafe-path'
  | 'zip-limit'
  | 'encrypted'
  | 'macro'
  | 'empty'
  | 'set-limit'
  | 'library-limit'
  | 'parse-error'
  | 'duplicate';

export interface SkippedFileEntry {
  name: string;
  reason: SkipReason;
  detail?: string;
}

export interface IngestProgress {
  jobId: string;
  setId: string;
  phase: 'reading' | 'ocr' | 'indexing' | 'done' | 'cancelled' | 'error';
  fileIndex: number;
  fileTotal: number;
  currentFile?: string;
  ocrPage?: number;
  ocrTotal?: number;
  addedCount: number;
  skipped: SkippedFileEntry[];
  error?: string;
}

export interface IngestResult {
  ok: boolean;
  jobId: string;
  setId: string;
  added: ContextDocumentRecord[];
  skipped: SkippedFileEntry[];
  cancelled?: boolean;
  error?: string;
}

/** Storage summary across the local document library. */
export interface LibraryStats {
  totalBytes: number;
  maxBytes: number;
  setCount: number;
  docCount: number;
}
