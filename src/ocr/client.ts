/**
 * The service worker's side of on-device text recognition: makes sure the offscreen document exists (the `offscreen`
 * permission, no install warning) and asks it to read a capture. Shared by every screenshot feature.
 *
 * Privacy: the capture and the text read from it only pass through memory, in messages between the service worker
 * and the offscreen document. Nothing is stored, logged or traced.
 */
import type { Settings } from '@/src/core/contracts';
import { OCR_DOCUMENT_PATH, OCR_TARGET, type OcrLanguage, type OcrRequest, type OcrResponse } from './messages';
import type { RegionFraction } from './preprocess';
import type { OcrLine } from './structure';

/** A screen question waits this long for the text, then goes on with the image alone (or fails without one). */
export const OCR_TIMEOUT_MS = 20_000;

export interface OcrClientDeps {
  /** Whether the offscreen document is open (`runtime.getContexts`). */
  hasDocument(): Promise<boolean>;
  /** `offscreen.createDocument` for OCR_DOCUMENT_PATH with the WORKERS reason. */
  createDocument(): Promise<void>;
  send(message: OcrRequest): Promise<unknown>;
  timeout(ms: number): Promise<void>;
}

export interface OcrResult {
  lines: OcrLine[];
  ms: number;
}

export interface OcrClient {
  /** Starts loading the engine so the next `read` does not wait for it. */
  warm(languages: OcrLanguage[]): void;
  /** The lines read from the capture (or its region), or null when recognition failed or took too long. */
  read(image: string, region: RegionFraction | undefined, languages: OcrLanguage[]): Promise<OcrResult | null>;
}

/** The user's language first: Tesseract tries the languages in order and keeps the first good reading. */
export function ocrLanguages(language: Settings['language']): OcrLanguage[] {
  if (language === 'en') return ['eng', 'rus', 'ukr'];
  return language === 'uk' ? ['ukr', 'rus', 'eng'] : ['rus', 'ukr', 'eng'];
}

export function createOcrClient(deps: OcrClientDeps): OcrClient {
  let opening: Promise<void> | undefined;

  const ensureDocument = () => {
    opening ??= (async () => {
      if (await deps.hasDocument()) return;
      try {
        await deps.createDocument();
      } catch (cause) {
        // Another call created it in the meantime: Chrome allows only one offscreen document.
        if (!(await deps.hasDocument())) throw cause;
      }
    })().finally(() => {
      opening = undefined;
    });
    return opening;
  };

  return {
    warm(languages) {
      void ensureDocument()
        .then(() => deps.send({ target: OCR_TARGET, type: 'warm', languages }))
        .catch(() => {});
    },
    async read(image, region, languages) {
      const reading = (async () => {
        await ensureDocument();
        const reply = await deps.send({
          target: OCR_TARGET, type: 'recognize', image, languages, ...(region ? { region } : {}),
        }) as OcrResponse | null | undefined;
        return reply?.ok ? { lines: reply.lines, ms: reply.ms } : null;
      })().catch(() => null);
      return Promise.race([reading, deps.timeout(OCR_TIMEOUT_MS).then(() => null)]);
    },
  };
}

/** The Chrome APIs behind `createOcrClient`. */
export function chromeOcrClientDeps(): OcrClientDeps {
  const url = browser.runtime.getURL(OCR_DOCUMENT_PATH as '/');
  return {
    async hasDocument() {
      const contexts = await browser.runtime.getContexts({
        contextTypes: [browser.runtime.ContextType.OFFSCREEN_DOCUMENT],
        documentUrls: [url],
      });
      return contexts.length > 0;
    },
    createDocument: () => browser.offscreen.createDocument({
      url,
      reasons: [browser.offscreen.Reason.WORKERS],
      justification: 'Reads text from a screenshot on the device for a screen question.',
    }),
    send: (message) => browser.runtime.sendMessage(message),
    timeout: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}
