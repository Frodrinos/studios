/**
 * Question-block cropping and encoding for the standalone Tests feature.
 * Crops to the OCR question + options box with a 24 px margin, upscales small crops so quiz text stays sharp
 * for the vision model, and keeps every output image strictly within 1568 px / 1.15 MP. Falls back to the full
 * frame when no valid question box is available.
 */
import type { ImageAttachment } from '@/src/core/contracts';
import { base64FromBytes } from '@/src/core/screen-capture';
import { questionCrop } from '@/src/ocr/choice';
import type { PixelRect, RegionFraction } from '@/src/ocr/preprocess';
import type { OcrBox } from '@/src/ocr/structure';
import { decodeCaptureBitmap } from '@/src/ocr/verify-choices';

export const TESTS_CROP_MARGIN = 24;
export const TESTS_IMAGE_MAX_SIDE = 1568;
export const TESTS_IMAGE_MAX_PIXELS = 1_150_000;
/** Small crops whose long edge is below this are upscaled (up to 2x) within the side and pixel limits. */
export const TESTS_UPSCALE_TARGET_SIDE = 900;
export const TESTS_MAX_UPSCALE = 2;
const TESTS_JPEG_QUALITY = 0.85;
/** Ignore degenerate OCR boxes smaller than this in width or height; fall back to the full frame. */
const MIN_CROP_WIDTH = 40;
const MIN_CROP_HEIGHT = 20;

export interface ImageDimensions {
  width: number;
  height: number;
}

/** Picks the cropped question+options rectangle, or falls back to the full frame. */
export function selectQuestionCrop(box: OcrBox | undefined, image: ImageDimensions): PixelRect {
  const full: PixelRect = { x: 0, y: 0, width: Math.max(1, image.width), height: Math.max(1, image.height) };
  if (!box) return full;
  const rawW = box.x1 - box.x0;
  const rawH = box.y1 - box.y0;
  if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW < MIN_CROP_WIDTH || rawH < MIN_CROP_HEIGHT) {
    return full;
  }
  const rect = questionCrop(box, image, TESTS_CROP_MARGIN);
  if (rect.width < MIN_CROP_WIDTH || rect.height < MIN_CROP_HEIGHT) return full;
  return rect;
}

/**
 * Output size for a Tests crop: upscales small crops up to 2x toward `TESTS_UPSCALE_TARGET_SIDE`, and
 * downscales large crops so the result never exceeds `TESTS_IMAGE_MAX_SIDE` or `TESTS_IMAGE_MAX_PIXELS`.
 */
export function fitTestsCrop(width: number, height: number): ImageDimensions {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const longSide = Math.max(safeW, safeH);
  const maxScaleBySide = TESTS_IMAGE_MAX_SIDE / longSide;
  const maxScaleByPixels = Math.sqrt(TESTS_IMAGE_MAX_PIXELS / (safeW * safeH));
  const ceiling = Math.min(maxScaleBySide, maxScaleByPixels);
  let scale: number;
  if (ceiling < 1) {
    scale = ceiling;
  } else if (longSide < TESTS_UPSCALE_TARGET_SIDE) {
    scale = Math.min(ceiling, TESTS_MAX_UPSCALE, TESTS_UPSCALE_TARGET_SIDE / longSide);
  } else {
    scale = 1;
  }
  let outW = Math.max(1, Math.floor(safeW * scale));
  let outH = Math.max(1, Math.floor(safeH * scale));
  // Guard against rounding pushing pixels past the 1.15 MP cap.
  if (outW * outH > TESTS_IMAGE_MAX_PIXELS) {
    const trim = Math.sqrt(TESTS_IMAGE_MAX_PIXELS / (outW * outH));
    outW = Math.max(1, Math.floor(outW * trim));
    outH = Math.max(1, Math.floor(outH * trim));
  }
  return { width: outW, height: outH };
}

export interface EncodedTestsCrop {
  image: ImageAttachment;
  cropSize: ImageDimensions;
  cropped: boolean;
}

/** Decodes a data URL in the service worker, crops to `box` (or full frame), scales, and encodes as JPEG. */
export async function encodeTestsScreenshot(
  dataUrl: string,
  box?: OcrBox,
  redactRect?: RegionFraction,
): Promise<EncodedTestsCrop> {
  const bitmap = await decodeCaptureBitmap(dataUrl);
  try {
    const rect = selectQuestionCrop(box, { width: bitmap.width, height: bitmap.height });
    const cropped = rect.x > 0 || rect.y > 0 || rect.width < bitmap.width || rect.height < bitmap.height;
    const { width, height } = fitTestsCrop(rect.width, rect.height);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No 2D context');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, rect.x, rect.y, rect.width, rect.height, 0, 0, width, height);
    if (redactRect) {
      const rx0 = redactRect.x * bitmap.width - 4;
      const ry0 = redactRect.y * bitmap.height - 4;
      const rx1 = (redactRect.x + redactRect.width) * bitmap.width + 4;
      const ry1 = (redactRect.y + redactRect.height) * bitmap.height + 4;
      const sx = width / rect.width;
      const sy = height / rect.height;
      const cx0 = Math.max(0, Math.floor((rx0 - rect.x) * sx));
      const cy0 = Math.max(0, Math.floor((ry0 - rect.y) * sy));
      const cx1 = Math.min(width, Math.ceil((rx1 - rect.x) * sx));
      const cy1 = Math.min(height, Math.ceil((ry1 - rect.y) * sy));
      if (cx1 > cx0 && cy1 > cy0) {
        context.fillStyle = '#202124';
        context.fillRect(cx0, cy0, cx1 - cx0, cy1 - cy0);
      }
    }
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: TESTS_JPEG_QUALITY });
    return {
      image: { mimeType: 'image/jpeg', data: base64FromBytes(new Uint8Array(await jpeg.arrayBuffer())) },
      cropSize: { width: rect.width, height: rect.height },
      cropped,
    };
  } finally {
    bitmap.close();
  }
}
