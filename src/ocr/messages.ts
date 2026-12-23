/**
 * Background ↔ offscreen document messages for on-device text recognition. The offscreen document only answers
 * messages from Studios' own extension pages and service worker, never from content scripts.
 */
import type { OcrLine } from './structure';
import type { OcrTuning, PixelRect, RegionFraction } from './preprocess';

export const OCR_TARGET = 'suflyor/ocr';
export const OCR_DOCUMENT_PATH = '/offscreen.html';

/** Tesseract language data bundled with the extension (see wxt.config.ts). */
export type OcrLanguage = 'eng' | 'rus' | 'ukr';

export type OcrRequest =
  /** Load the engine and language data ahead of a screen question. */
  | { target: typeof OCR_TARGET; type: 'warm'; languages: OcrLanguage[] }
  | {
      target: typeof OCR_TARGET;
      type: 'recognize';
      /** The capture as a data URL. */
      image: string;
      /** The shared content to read; the whole capture when absent. */
      region?: RegionFraction;
      languages: OcrLanguage[];
      /** Only the accuracy harness (test/ocr) sets this. */
      tuning?: Partial<OcrTuning>;
    };

export type OcrResponse =
  /** Lines in reading order, with boxes in capture pixels. */
  | { ok: true; lines: OcrLine[]; region: PixelRect; ms: number }
  | { ok: false };
