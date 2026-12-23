/**
 * Service-worker client for offscreen document ingestion.
 * Reuses the existing offscreen document (`OCR_DOCUMENT_PATH`) so only one offscreen document
 * ever runs (Chrome MV3 allows at most one).
 */
import { OCR_DOCUMENT_PATH, type OcrLanguage } from '@/src/ocr/messages';
import { DOCS_TARGET, type DocsOffscreenRequest } from './messages';
import type { IngestResult } from './types';

export interface DocsOffscreenClient {
  ingest(jobId: string, languages: OcrLanguage[]): Promise<IngestResult>;
  cancel(jobId: string): Promise<void>;
}

export function createDocsOffscreenClient(): DocsOffscreenClient {
  const url = browser.runtime.getURL(OCR_DOCUMENT_PATH as '/');
  let opening: Promise<void> | undefined;

  async function hasDocument(): Promise<boolean> {
    const contexts = await browser.runtime.getContexts({
      contextTypes: [browser.runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [url],
    });
    return contexts.length > 0;
  }

  function ensureDocument(): Promise<void> {
    opening ??= (async () => {
      if (await hasDocument()) return;
      try {
        await browser.offscreen.createDocument({
          url,
          reasons: [browser.offscreen.Reason.WORKERS],
          justification: 'Hosts on-device OCR and local study document parsing.',
        });
      } catch (cause) {
        if (!(await hasDocument())) throw cause;
      }
    })().finally(() => {
      opening = undefined;
    });
    return opening;
  }

  return {
    async ingest(jobId, languages) {
      await ensureDocument();
      const message: DocsOffscreenRequest = { target: DOCS_TARGET, type: 'ingest', jobId, languages };
      return (await browser.runtime.sendMessage(message)) as IngestResult;
    },
    async cancel(jobId) {
      if (!(await hasDocument())) return;
      const message: DocsOffscreenRequest = { target: DOCS_TARGET, type: 'cancel', jobId };
      await browser.runtime.sendMessage(message).catch(() => {});
    },
  };
}
