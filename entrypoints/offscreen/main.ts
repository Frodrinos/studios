// The offscreen document for on-device text recognition (src/ocr/engine.ts) and local document
// parsing/ingestion (src/docs/ingest.ts). Live Alt+S / Alt+Q OCR requests always preempt queued
// document-OCR pages via priority scheduling in `src/ocr/engine.ts`.
import { ingestStagingJob } from '@/src/docs/ingest';
import {
  DOCS_PROGRESS_TYPE,
  DOCS_TARGET,
  type DocsOffscreenRequest,
  type DocsProgressMessage,
} from '@/src/docs/messages';
import { getDocsStore } from '@/src/docs/store';
import { recognizeScreen, warmOcr } from '@/src/ocr/engine';
import { OCR_TARGET, type OcrRequest, type OcrResponse } from '@/src/ocr/messages';

const ownOrigin = browser.runtime.getURL('/');
const pdfWorkerSrc = browser.runtime.getURL('/pdfjs/pdf.worker.min.mjs' as '/');
const activeIngests = new Map<string, AbortController>();

browser.runtime.onMessage.addListener((message: unknown, sender, reply: (response: unknown) => void) => {
  // Content scripts share the extension id; their sender URL is the web page, so they are turned away here.
  if (sender.id !== browser.runtime.id || sender.tab || !sender.url?.startsWith(ownOrigin)) return;

  const ocrReq = message as Partial<OcrRequest> | null;
  if (ocrReq?.target === OCR_TARGET) {
    if (ocrReq.type === 'warm' && Array.isArray(ocrReq.languages)) {
      void warmOcr(ocrReq.languages).then(() => reply({ ok: true }), () => reply({ ok: false }));
      return true;
    }
    if (ocrReq.type === 'recognize' && typeof ocrReq.image === 'string' && Array.isArray(ocrReq.languages)) {
      void recognizeScreen(ocrReq.image, ocrReq.region, ocrReq.languages, ocrReq.tuning, 'live')
        .then(reply as (res: OcrResponse) => void, () => reply({ ok: false }));
      return true;
    }
    return;
  }

  const docsReq = message as Partial<DocsOffscreenRequest> | null;
  if (docsReq?.target === DOCS_TARGET) {
    if (docsReq.type === 'cancel' && typeof docsReq.jobId === 'string') {
      activeIngests.get(docsReq.jobId)?.abort();
      reply({ ok: true });
      return;
    }
    if (docsReq.type === 'ingest' && typeof docsReq.jobId === 'string' && Array.isArray(docsReq.languages)) {
      const controller = new AbortController();
      activeIngests.set(docsReq.jobId, controller);
      const languages = docsReq.languages;
      void ingestStagingJob(docsReq.jobId, {
        store: getDocsStore(),
        workerSrc: pdfWorkerSrc,
        signal: controller.signal,
        ocrImage: async (dataUrl, signal = controller.signal) => {
          if (controller.signal.aborted) return '';
          const res = await recognizeScreen(dataUrl, undefined, languages, undefined, 'doc', signal);
          return res.ok ? res.lines.map((line) => line.text).join('\n') : '';
        },
        onProgress: (progress) => {
          const msg: DocsProgressMessage = { type: DOCS_PROGRESS_TYPE, progress };
          void browser.runtime.sendMessage(msg).catch(() => {});
        },
      })
        .finally(() => activeIngests.delete(docsReq.jobId!))
        .then(reply, (cause) =>
          reply({
            ok: false,
            jobId: docsReq.jobId,
            setId: '',
            added: [],
            skipped: [],
            error: cause instanceof Error ? cause.message : 'Document ingestion failed.',
          }),
        );
      return true;
    }
  }
});
