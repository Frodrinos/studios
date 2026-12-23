/**
 * PDF parser using bundled `pdfjs-dist` (local worker, `isEvalSupported: false`, no CMaps, no remote URLs).
 * Extracts text layer up to 150 pages; runs on-device OCR (capped at 20 pages, low-priority so live
 * Alt+S / Alt+Q OCR preempts between pages) for scanned/image-only pages with < 40 non-space chars.
 */
import { abortable, deadline } from '@/src/ocr/deadline';
import type { ParsedPage } from '../chunker';
import { MAX_PDF_FILE_BYTES } from '../safety';
import { MAX_DOC_TEXT_CHARS } from '../store';
import type { SkipReason } from '../types';

export const MAX_PDF_TEXT_PAGES = 150;
export const MAX_PDF_OCR_PAGES = 20;
export const MAX_PDF_RASTER_WIDTH = 4096;
export const MAX_PDF_RASTER_HEIGHT = 4096;
export const MAX_PDF_RASTER_AREA = 12_000_000;
export const MAX_PDF_SOURCE_DIM = 16_384;
export const MAX_PDF_SOURCE_AREA = 64_000_000;
const SCANNED_PAGE_MIN_CHARS = 40;
const OCR_RENDER_TARGET_WIDTH = 1600;

export interface ParsePdfOptions {
  /** Local worker URL (`browser.runtime.getURL('/pdfjs/pdf.worker.min.mjs')`). */
  workerSrc?: string;
  /** Optional OCR callback for scanned pages (receives PNG data URL, returns extracted text). */
  ocrPage?: (dataUrl: string, signal: AbortSignal) => Promise<string>;
  /** Progress notification during scanned-page OCR. */
  onOcrProgress?: (pageDone: number, pageTotal: number) => void;
  signal?: AbortSignal;
}

export type ParsePdfResult =
  | {
      ok: true;
      text: string;
      pages: ParsedPage[];
      pageCount: number;
      ocrPages: number;
      truncated: boolean;
      warnings: string[];
    }
  | { ok: false; reason: SkipReason; detail?: string };

interface TextItemLike {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
}

/** Groups pdf.js text items into readable lines using Y-baseline deltas and explicit EOL markers. */
export function assemblePdfPageText(items: ReadonlyArray<TextItemLike>): string {
  const lines: string[] = [];
  let current = '';
  let lastY: number | undefined;

  for (const item of items) {
    const str = item.str ?? '';
    const y = Array.isArray(item.transform) && typeof item.transform[5] === 'number' ? item.transform[5] : undefined;
    if (lastY !== undefined && y !== undefined && Math.abs(y - lastY) > 4 && current.trim()) {
      lines.push(current.trim());
      current = '';
    }
    if (str) {
      if (current && !current.endsWith(' ') && !str.startsWith(' ')) current += ' ';
      current += str;
    }
    if (item.hasEOL && current.trim()) {
      lines.push(current.trim());
      current = '';
    }
    if (y !== undefined) lastY = y;
  }
  if (current.trim()) lines.push(current.trim());
  return lines.join('\n').replace(/[ \t]{2,}/g, ' ').trim();
}

/**
 * Computes a bounded rasterization scale for a PDF page before creating a canvas.
 * Allows downscaling (`scale < 1`) for large pages and returns `null` when source dimensions
 * exceed hard sanity limits or cannot be represented within bounds without collapsing to < 1 px.
 */
export function computeSafePdfOcrScale(baseWidth: number, baseHeight: number): number | null {
  if (!Number.isFinite(baseWidth) || !Number.isFinite(baseHeight) || baseWidth <= 0 || baseHeight <= 0) {
    return null;
  }
  if (
    baseWidth > MAX_PDF_SOURCE_DIM ||
    baseHeight > MAX_PDF_SOURCE_DIM ||
    baseWidth * baseHeight > MAX_PDF_SOURCE_AREA
  ) {
    return null;
  }
  let scale = Math.min(2.5, OCR_RENDER_TARGET_WIDTH / baseWidth);
  scale = Math.min(scale, MAX_PDF_RASTER_WIDTH / baseWidth, MAX_PDF_RASTER_HEIGHT / baseHeight);
  const area = baseWidth * scale * (baseHeight * scale);
  if (area > MAX_PDF_RASTER_AREA) {
    scale *= Math.sqrt(MAX_PDF_RASTER_AREA / area);
  }
  if (Math.round(baseWidth * scale) < 1 || Math.round(baseHeight * scale) < 1) {
    return null;
  }
  return scale;
}

async function renderPageToDataUrl(page: {
  getViewport: (opts: { scale: number }) => { width: number; height: number };
  render: (opts: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number }; canvas: HTMLCanvasElement; intent: 'print' }) => { promise: Promise<void>; cancel(): void };
}, signal: AbortSignal): Promise<{ ok: true; dataUrl: string } | { ok: false; skipped: 'oversized' | 'unavailable' }> {
  if (typeof document === 'undefined') return { ok: false, skipped: 'unavailable' };
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = computeSafePdfOcrScale(baseViewport.width, baseViewport.height);
  if (scale === null) return { ok: false, skipped: 'oversized' };
  const viewport = page.getViewport({ scale });
  const width = Math.max(1, Math.round(viewport.width));
  const height = Math.max(1, Math.round(viewport.height));
  if (width > MAX_PDF_RASTER_WIDTH || height > MAX_PDF_RASTER_HEIGHT || width * height > MAX_PDF_RASTER_AREA) {
    return { ok: false, skipped: 'oversized' };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { ok: false, skipped: 'unavailable' };
  try {
    // Hidden offscreen documents never get animation frames. Print renders without rAF.
    const task = page.render({ canvasContext: ctx, viewport, canvas, intent: 'print' });
    try {
      await abortable(task.promise, signal);
    } finally {
      if (signal.aborted) task.cancel();
    }
    return { ok: true, dataUrl: canvas.toDataURL('image/png') };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function parsePdf(bytes: Uint8Array, options: ParsePdfOptions = {}): Promise<ParsePdfResult> {
  if (bytes.byteLength > MAX_PDF_FILE_BYTES) {
    return { ok: false, reason: 'too-large' };
  }
  if (bytes.length < 5) {
    return { ok: false, reason: 'parse-error', detail: 'invalid-pdf' };
  }

  const pdfjs = await import('pdfjs-dist');
  if (options.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = options.workerSrc;
  }

  const loadingTask = pdfjs.getDocument({
    data: bytes.slice(),
    useWorkerFetch: false,
    disableFontFace: true,
    enableXfa: false,
    verbosity: 0,
    ...({ isEvalSupported: false } as Record<string, unknown>),
  });

  try {
    const doc = await loadingTask.promise;
    const totalPages = doc.numPages;
    const maxPages = Math.min(totalPages, MAX_PDF_TEXT_PAGES);
    const warnings: string[] = [];
    let truncated = false;
    if (totalPages > MAX_PDF_TEXT_PAGES) {
      truncated = true;
      warnings.push('pages-capped');
    }

    const pages: ParsedPage[] = [];
    const scannedPageNumbers: number[] = [];
    let totalChars = 0;

    // First pass: fast text-layer extraction.
    for (let p = 1; p <= maxPages; p++) {
      if (options.signal?.aborted) {
        return { ok: false, reason: 'parse-error', detail: 'aborted' };
      }
      const page = await doc.getPage(p);
      try {
        const content = await page.getTextContent();
        const text = assemblePdfPageText(content.items as TextItemLike[]);
        const nonSpace = text.replace(/\s+/g, '').length;
        if (nonSpace < SCANNED_PAGE_MIN_CHARS) {
          scannedPageNumbers.push(p);
          if (nonSpace > 0) {
            pages.push({ page: p, text });
            totalChars += text.length;
          }
        } else {
          if (totalChars + text.length > MAX_DOC_TEXT_CHARS) {
            const room = MAX_DOC_TEXT_CHARS - totalChars;
            if (room > 200) pages.push({ page: p, text: text.slice(0, room) });
            truncated = true;
            if (!warnings.includes('text-capped')) warnings.push('text-capped');
            break;
          }
          pages.push({ page: p, text });
          totalChars += text.length;
        }
      } finally {
        page.cleanup();
      }
    }

    // Second pass: scanned-page OCR capped at MAX_PDF_OCR_PAGES (20 pages).
    let ocrPages = 0;
    if (scannedPageNumbers.length > 0 && options.ocrPage && !warnings.includes('text-capped')) {
      const toOcr = scannedPageNumbers.slice(0, MAX_PDF_OCR_PAGES);
      if (scannedPageNumbers.length > MAX_PDF_OCR_PAGES) {
        truncated = true;
        warnings.push('ocr-capped');
      }
      for (let i = 0; i < toOcr.length; i++) {
        if (options.signal?.aborted) {
          return { ok: false, reason: 'parse-error', detail: 'aborted' };
        }
        const pageNum = toOcr[i]!;
        options.onOcrProgress?.(i + 1, toOcr.length);
        const signal = deadline(90_000, options.signal);
        const page = await abortable(doc.getPage(pageNum), signal);
        try {
          const rendered = await renderPageToDataUrl(page as never, signal);
          if (!rendered.ok) {
            if (rendered.skipped === 'oversized') {
              truncated = true;
              if (!warnings.includes('page-oversized')) warnings.push('page-oversized');
            }
            continue;
          }
          if (options.signal?.aborted) continue;
          const ocrText = (await abortable(options.ocrPage(rendered.dataUrl, signal), signal)).trim();
          ocrPages++;
          if (!ocrText) continue;
          if (totalChars + ocrText.length > MAX_DOC_TEXT_CHARS) {
            truncated = true;
            if (!warnings.includes('text-capped')) warnings.push('text-capped');
            break;
          }
          totalChars += ocrText.length;
          const existingIdx = pages.findIndex((entry) => entry.page === pageNum);
          if (existingIdx >= 0) pages[existingIdx] = { page: pageNum, text: ocrText };
          else pages.push({ page: pageNum, text: ocrText });
        } catch (cause) {
          if (options.signal?.aborted) throw cause;
          // One unreadable or very slow page must not lose the rest of the document.
          truncated = true;
          if (!warnings.includes('ocr-failed')) warnings.push('ocr-failed');
        } finally {
          page.cleanup();
        }
      }
    }

    pages.sort((a, b) => a.page - b.page);
    if (pages.length === 0) {
      if (warnings.includes('ocr-failed')) return { ok: false, reason: 'parse-error', detail: 'ocr-failed' };
      return { ok: false, reason: 'empty', detail: scannedPageNumbers.length > 0 ? 'scanned-no-text' : undefined };
    }

    const text = pages.map((p) => p.text).join('\n\n');
    return {
      ok: true,
      text,
      pages,
      pageCount: totalPages,
      ocrPages,
      truncated,
      warnings,
    };
  } catch (cause) {
    const name = (cause as { name?: unknown } | null)?.name;
    if (name === 'PasswordException') {
      return { ok: false, reason: 'encrypted' };
    }
    return { ok: false, reason: 'parse-error', detail: typeof name === 'string' ? name : undefined };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}
