/**
 * Pixel work before OCR, kept pure so it is unit tested. The offscreen document crops the capture to the shared
 * content, scales it so small slide text reaches the size Tesseract reads best, then makes it dark text on a light
 * background in grayscale.
 */

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A part of the tab as fractions of its size (the content script does not know the capture's pixel size). */
export interface RegionFraction {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Settings the accuracy harness (test/ocr) compares; production uses `DEFAULT_OCR_TUNING`.
 * - `targetWidth`: the crop is scaled so its width reaches this (Tesseract reads best at a cap height of about
 *   20–30 px; a 1920 px slide shown in a ~1300 px tile has ~12 px caps), within `maxScale` and `maxPixels`.
 * - `psm`: Tesseract page segmentation mode ('3' automatic layout, '4' single column, '6' single block, '11' sparse).
 *   '4' reads as well as '3' on the slides and keeps short options in a large font ("B) 4"), which the automatic
 *   layout drops as non-text.
 */
export interface OcrTuning {
  targetWidth: number;
  maxScale: number;
  maxPixels: number;
  psm: '3' | '4' | '6' | '11';
  invertDark: boolean;
  stretch: boolean;
  /**
   * Read a mostly Latin screen again with English alone: with Russian or Ukrainian first, OCR turns some English
   * words into Cyrillic lookalikes ("Not" → "Мої").
   */
  englishRetry: boolean;
  /** Read coloured and framed areas on their own background, and side-by-side ones one by one (fills.ts). */
  fills: boolean;
}

export const DEFAULT_OCR_TUNING: OcrTuning = {
  targetWidth: 2400,
  maxScale: 2,
  maxPixels: 8_000_000,
  psm: '4',
  invertDark: true,
  stretch: false,
  englishRetry: true,
  fills: true,
};

/** Share of Latin letters among all letters, and the letter count. */
export function latinShare(text: string): { share: number; letters: number } {
  const latin = text.match(/[A-Za-z]/g)?.length ?? 0;
  const cyrillic = text.match(/[А-ЯЁЄІЇҐа-яёєіїґ]/g)?.length ?? 0;
  const letters = latin + cyrillic;
  return { share: letters ? latin / letters : 0, letters };
}

/** A first pass this Latin is an English screen. */
export function readsAsEnglish(text: string): boolean {
  const { share, letters } = latinShare(text);
  return letters >= 20 && share >= 0.65;
}

/**
 * Whether to run the pure-English second pass on a mostly Latin screen.
 * Any multi-language list — including EN UI's `['eng', 'rus', 'ukr']` — benefits from a pure-`['eng']` pass
 * so Cyrillic models do not introduce lookalikes into English words. Only skip when already pure `['eng']`.
 */
export function shouldRetryEnglish(
  languages: readonly string[],
  text: string,
  englishRetry = true,
): boolean {
  if (!englishRetry) return false;
  if (languages.length === 1 && languages[0] === 'eng') return false;
  return readsAsEnglish(text);
}

/** The capture pixels of a region (whole tab when none), clamped to the image. */
export function regionPixels(width: number, height: number, region?: RegionFraction): PixelRect {
  if (!region) return { x: 0, y: 0, width, height };
  const x = Math.max(0, Math.min(width - 1, Math.round(region.x * width)));
  const y = Math.max(0, Math.min(height - 1, Math.round(region.y * height)));
  const right = Math.max(x + 1, Math.min(width, Math.round((region.x + region.width) * width)));
  const bottom = Math.max(y + 1, Math.min(height, Math.round((region.y + region.height) * height)));
  return { x, y, width: right - x, height: bottom - y };
}

/** How much to scale a crop before OCR: up to `targetWidth`, never down, within the scale and pixel caps. */
export function ocrScale(width: number, height: number, tuning: OcrTuning = DEFAULT_OCR_TUNING): number {
  const byWidth = tuning.targetWidth / width;
  const byPixels = Math.sqrt(tuning.maxPixels / (width * height));
  return Math.max(1, Math.min(tuning.maxScale, byWidth, byPixels));
}

/**
 * RGBA pixels → grayscale in place, as dark text on a light background: a mostly dark image (dark slide theme,
 * code editor) is inverted, since Tesseract's models are trained on dark-on-light text. With `stretch`, the 1st
 * to 99th percentile of brightness is spread over the full range, which sharpens washed-out video text.
 */
export function toOcrGrayscale(data: Uint8ClampedArray, tuning: Pick<OcrTuning, 'invertDark' | 'stretch'> = DEFAULT_OCR_TUNING): void {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    const luma = Math.round(0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!);
    data[i] = luma;
    histogram[luma]!++;
  }
  const pixels = data.length / 4;
  const percentile = (share: number) => {
    let seen = 0;
    for (let value = 0; value < 256; value++) {
      seen += histogram[value]!;
      if (seen >= pixels * share) return value;
    }
    return 255;
  };
  const invert = tuning.invertDark && percentile(0.5) < 110;
  let low = 0;
  let high = 255;
  if (tuning.stretch) {
    low = percentile(0.01);
    high = percentile(0.99);
    if (high - low < 32) {
      low = 0;
      high = 255;
    }
  }
  const range = high - low;
  for (let i = 0; i < data.length; i += 4) {
    let value = Math.max(0, Math.min(255, Math.round(((data[i]! - low) * 255) / range)));
    if (invert) value = 255 - value;
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
    data[i + 3] = 255;
  }
}
