/**
 * Messages exchanged between background, extension pages, and the offscreen document
 * for local Context document parsing and ingestion.
 */
import type { OcrLanguage } from '@/src/ocr/messages';
import type { IngestProgress } from './types';

export const DOCS_TARGET = 'suflyor/docs' as const;
export const DOCS_PROGRESS_TYPE = 'suflyor/docs-progress' as const;

export type DocsOffscreenRequest =
  | { target: typeof DOCS_TARGET; type: 'ingest'; jobId: string; languages: OcrLanguage[] }
  | { target: typeof DOCS_TARGET; type: 'cancel'; jobId: string };

export interface DocsProgressMessage {
  type: typeof DOCS_PROGRESS_TYPE;
  progress: IngestProgress;
}
