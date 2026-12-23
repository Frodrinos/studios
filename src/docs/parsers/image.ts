/**
 * Image document parser (PNG, JPEG, WebP) using bundled on-device Tesseract OCR.
 * Validates encoded image header dimensions and pixel area BEFORE decoding or rasterizing.
 */
import { MAX_DOC_IMAGE_SOURCE_AREA, MAX_DOC_IMAGE_SOURCE_DIM, MAX_OFFICE_IMAGE_BYTES } from '../safety';
import { truncateTextCleanly, type ParseTextResult } from './text';

export interface ImageDimensions {
  width: number;
  height: number;
}

/** Reads width/height from PNG, JPEG, or WebP headers without allocating pixel buffers. */
export function readImageHeaderDimensions(bytes: Uint8Array): ImageDimensions | null {
  // PNG: 8-byte signature + IHDR chunk (width @ 16, height @ 20, big-endian uint32).
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }

  // JPEG: SOI (FF D8), scan markers until SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15.
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break;
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) break;
      const marker = bytes[offset++]!;
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      if (offset + 2 > bytes.length) break;
      const segLen = (bytes[offset]! << 8) | bytes[offset + 1]!;
      if (segLen < 2 || offset + segLen > bytes.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 7 <= bytes.length) {
        const height = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
        const width = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
        return { width, height };
      }
      offset += segLen;
    }
  }

  // WebP: RIFF....WEBP + VP8 / VP8L / VP8X chunk.
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const tag = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
    if (tag === 'VP8X') {
      const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
      const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
      return { width, height };
    }
    if (tag === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = (bytes[26]! | (bytes[27]! << 8)) & 0x3fff;
      const height = (bytes[28]! | (bytes[29]! << 8)) & 0x3fff;
      return { width, height };
    }
    if (tag === 'VP8L' && bytes[20] === 0x2f) {
      const b0 = bytes[21]!;
      const b1 = bytes[22]!;
      const b2 = bytes[23]!;
      const b3 = bytes[24]!;
      const width = 1 + (((b1 & 0x3f) << 8) | b0);
      const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      return { width, height };
    }
  }

  return null;
}

function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

export async function parseImageDocument(
  bytes: Uint8Array,
  mimeType: string,
  ocrImage: (dataUrl: string) => Promise<string>,
): Promise<ParseTextResult> {
  if (bytes.byteLength > MAX_OFFICE_IMAGE_BYTES) {
    return { ok: false, reason: 'too-large' };
  }
  // Fail closed: an image is decoded for OCR only when its header proves it is within bounds.
  const dims = readImageHeaderDimensions(bytes);
  if (!dims) return { ok: false, reason: 'parse-error', detail: 'image-header' };
  if (
    dims.width <= 0 ||
    dims.height <= 0 ||
    dims.width > MAX_DOC_IMAGE_SOURCE_DIM ||
    dims.height > MAX_DOC_IMAGE_SOURCE_DIM ||
    dims.width * dims.height > MAX_DOC_IMAGE_SOURCE_AREA
  ) {
    return { ok: false, reason: 'too-large', detail: 'image-dimensions' };
  }
  const safeMime =
    mimeType === 'image/png' || mimeType === 'image/jpeg' || mimeType === 'image/webp'
      ? mimeType
      : 'image/png';
  try {
    const dataUrl = bytesToDataUrl(bytes, safeMime);
    const raw = (await ocrImage(dataUrl)).trim();
    if (!raw) return { ok: false, reason: 'empty' };
    const { text, truncated } = truncateTextCleanly(raw);
    return {
      ok: true,
      text,
      truncated,
      warnings: truncated ? ['text-capped'] : [],
    };
  } catch {
    return { ok: false, reason: 'parse-error' };
  }
}
