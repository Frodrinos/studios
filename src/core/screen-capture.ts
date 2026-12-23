/**
 * Background side of the screen question: takes a screenshot of the meeting tab for its content script, reads its
 * text on the device (src/ocr) and shrinks it for the AI request. Vision models get the image and the text; models
 * without image input get the text alone.
 *
 * Permissions: `tabs.captureVisibleTab` needs `activeTab` (or `<all_urls>`, which Studios does not ask for).
 * A Studios keyboard shortcut or a click on the toolbar icon grants `activeTab` for the tab until it navigates
 * to another site, so the overlay button works after either; before that the capture fails and the content
 * script shows a hint with the shortcut. No permission with an install warning is involved.
 *
 * Privacy: the screenshot and its text live only in memory. They go back to the requesting content script, which
 * sends them with one generation request; they are never stored, logged or traced.
 */
import type { OcrClient } from '@/src/ocr/client';
import { ocrLanguages } from '@/src/ocr/client';
import type { RegionFraction } from '@/src/ocr/preprocess';
import { structureScreenText } from '@/src/ocr/structure';
import { decodeCaptureBitmap, verifyChoices } from '@/src/ocr/verify-choices';
import type { ImageAttachment, ProviderConfig, ScreenCapture, Settings } from './contracts';
import { connectionIdentity, settingsGate } from './consent';
import { isMeetingPageUrl } from './runtime-messages';
import type { ScreenCaptureResponse, ScreenResultResponse } from './runtime-messages';
import type { TabSurfaceHider } from './surface-hide';

/**
 * Longest side and pixel budget of the screenshot sent to the AI. Claude scales images over 1568 px on the long
 * edge or ~1.2 MP down before reading them, OpenAI's high detail tiles about the same area, and Gemini counts
 * ~258 tokens per 768 px tile, so a larger image only adds upload time and tokens. 1568 px keeps slide and code
 * text readable on a 1080p screen (a 16:9 tab becomes about 1460×820).
 */
export const SCREENSHOT_MAX_SIDE = 1568;
export const SCREENSHOT_MAX_PIXELS = 1_200_000;
/** JPEG quality: text stays sharp, and a typical slide stays around 150–350 KB. */
export const SCREENSHOT_JPEG_QUALITY = 0.8;
/** Chrome allows two `captureVisibleTab` calls per second (MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND). */
export const MIN_CAPTURE_INTERVAL_MS = 600;
/** A capture whose result is not asked for within this time is dropped from memory. */
const RESULT_TTL_MS = 60_000;

/** The size a screenshot is scaled to: never larger than the original. */
export function fitScreenshot(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, SCREENSHOT_MAX_SIDE / Math.max(width, height), Math.sqrt(SCREENSHOT_MAX_PIXELS / (width * height)));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export interface ScreenCaptureSender {
  url?: string;
  frameId?: number;
  documentId?: string;
  tab?: { id?: number; windowId?: number };
}

interface CaptureTab {
  active: boolean;
  windowId: number;
  url?: string;
}

export interface ScreenCaptureDeps {
  settings(): Promise<Settings>;
  /** The user confirmed once that screenshots go to their AI (the only thing remembered). */
  acknowledged(): Promise<boolean>;
  /** False when the active connection's model is known not to take images. */
  acceptsImages(config: ProviderConfig): Promise<boolean>;
  tab(tabId: number): Promise<CaptureTab | undefined>;
  /** Optional current documentId check for the sender's frame when available. */
  documentId?(tabId: number): Promise<string | undefined>;
  /** Hides any other Studios UI surfaces (Tests card, overlays in other frames) across all frames before capture. */
  hideOtherSurfaces?: TabSurfaceHider;
  /** `tabs.captureVisibleTab`: a data URL of the visible tab. */
  capture(windowId: number, tabId: number): Promise<string>;
  /** Redacts `redactRect` on the raw capture before BOTH image encoding and OCR run. */
  redact?(dataUrl: string, redactRect: RegionFraction): Promise<string>;
  /** Decodes, scales (see `fitScreenshot`) and re-encodes the capture (redacting `redactRect` if hiding was uncertain). */
  encode(dataUrl: string, redactRect?: RegionFraction): Promise<ImageAttachment>;
  ocr: OcrClient;
  now(): number;
  /** A fresh id for a capture waiting for its result. */
  id(): string;
  sleep(ms: number): Promise<void>;
}

/** Chrome's error when neither activeTab nor <all_urls> covers the tab. */
const MISSING_ACCESS = /activeTab|all_urls/i;

interface PendingResult {
  tabId: number;
  result: Promise<ScreenResultResponse>;
}

export interface ScreenCaptureService {
  /**
   * 'suflyor/screen-capture' from a meeting content script. A probe only checks that a screen question can run
   * (gate) and whether the user confirmed, and warms up text recognition; a capture also needs that confirmation.
   * The reply comes once Chrome has taken the screenshot, so the overlay can come back at once.
   */
  capture(
    sender: ScreenCaptureSender,
    probe: boolean,
    region?: RegionFraction,
    expectedDestination?: string,
    redactRect?: RegionFraction,
  ): Promise<ScreenCaptureResponse>;
  /** 'suflyor/screen-result': the image and/or text of a capture, once read and encoded. */
  result(sender: ScreenCaptureSender, captureId: string): Promise<ScreenResultResponse>;
}

function sameOrigin(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

function tabMatchesSender(
  tab: CaptureTab | undefined,
  sender: ScreenCaptureSender,
  expectedWindowId?: number,
): tab is CaptureTab {
  if (!tab?.active || !isMeetingPageUrl(tab.url)) return false;
  if (!sameOrigin(tab.url, sender.url)) return false;
  if (sender.tab?.windowId !== undefined && tab.windowId !== sender.tab.windowId) return false;
  if (expectedWindowId !== undefined && tab.windowId !== expectedWindowId) return false;
  return true;
}

/** Validated redaction rectangle (may be smaller than a shared-screen region). */
function validRedactRect(rect: RegionFraction | undefined): RegionFraction | undefined {
  if (!rect) return undefined;
  const values = [rect.x, rect.y, rect.width, rect.height];
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1)) return undefined;
  return rect.width > 0 && rect.height > 0 && rect.x + rect.width <= 1.001 && rect.y + rect.height <= 1.001
    ? rect
    : undefined;
}

/** A region the content script sent: four fractions within the tab, or nothing. */
function validRegion(region: RegionFraction | undefined): RegionFraction | undefined {
  if (!region) return undefined;
  const values = [region.x, region.y, region.width, region.height];
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1)) return undefined;
  return region.width > 0.05 && region.height > 0.05 && region.x + region.width <= 1.001 && region.y + region.height <= 1.001
    ? region
    : undefined;
}

export function createScreenCapture(deps: ScreenCaptureDeps): ScreenCaptureService {
  let lastCapture = -Infinity;
  let queue: Promise<unknown> = Promise.resolve();
  const pending = new Map<string, PendingResult>();

  /** Reads the text (always) and encodes the image (vision models) of one capture. */
  const process = async (
    dataUrl: string,
    settings: Settings,
    provider: ProviderConfig,
    destination: string,
    region?: RegionFraction,
    redactRect?: RegionFraction,
  ): Promise<ScreenResultResponse> => {
    const withImage = await deps.acceptsImages(provider).catch(() => true);
    let cleanUrl: string | null = dataUrl;
    if (redactRect) {
      cleanUrl = deps.redact ? await deps.redact(dataUrl, redactRect).catch(() => null) : null;
      if (deps.redact && !cleanUrl) return { ok: false, reason: 'failed' };
    }
    const [image, ocr] = await Promise.all([
      withImage
        ? (cleanUrl ? deps.encode(cleanUrl) : deps.encode(dataUrl, redactRect)).catch(() => undefined)
        : undefined,
      // OCR always runs on a confirmed overlay-free or redacted frame, never on an unredacted capture.
      cleanUrl ? deps.ocr.read(cleanUrl, region, ocrLanguages(settings.language)) : Promise.resolve(null),
    ]);
    const checked = !image && ocr && cleanUrl
      ? await verifyChoices(ocr, cleanUrl, deps.ocr, ocrLanguages(settings.language), region)
      : ocr;
    const text = checked ? structureScreenText(checked.lines)?.text : undefined;
    if (!image && !text) return { ok: false, reason: withImage ? 'failed' : 'no-text' };
    const capture: ScreenCapture = { ...(image ? { image } : {}), ...(text ? { text } : {}), destination };
    return { ok: true, capture };
  };

  const run = async (
    sender: ScreenCaptureSender,
    probe: boolean,
    region?: RegionFraction,
    expectedDestination?: string,
    redactRect?: RegionFraction,
  ): Promise<ScreenCaptureResponse> => {
    const tabId = sender.tab?.id;
    if (tabId === undefined || !isMeetingPageUrl(sender.url)) return { ok: false, reason: 'unavailable' };
    const settings = await deps.settings();
    const provider = settings.provider;
    if (settingsGate(settings) !== 'active' || !provider) return { ok: false, reason: 'unavailable' };
    const destination = connectionIdentity(provider);
    if (!probe && expectedDestination !== undefined && expectedDestination !== destination) {
      return { ok: false, reason: 'unavailable' };
    }
    const acknowledged = await deps.acknowledged();
    if (probe) {
      // The engine loads while the user reads the notice or the overlay hides: the first answer waits less.
      deps.ocr.warm(ocrLanguages(settings.language));
      return { ok: true, acknowledged, destination };
    }
    if (!acknowledged) return { ok: false, reason: 'unacknowledged' };
    // Never fall back to redaction from a subframe: subframe viewport coordinates do not reliably match the full tab.
    if (redactRect !== undefined && sender.frameId !== undefined && sender.frameId !== 0) {
      return { ok: false, reason: 'failed' };
    }

    // Run the throttle wait BEFORE tab validation so switching tabs during the sleep cannot capture another tab.
    const wait = lastCapture + MIN_CAPTURE_INTERVAL_MS - deps.now();
    if (wait > 0) await deps.sleep(wait);

    // captureVisibleTab shoots whatever tab is active in the window: verify immediately before AND after.
    const before = await deps.tab(tabId);
    if (!tabMatchesSender(before, sender)) return { ok: false, reason: 'not-visible' };
    const docIdBefore = sender.documentId && deps.documentId ? await deps.documentId(tabId).catch(() => undefined) : undefined;
    if (sender.documentId && deps.documentId && docIdBefore !== sender.documentId) return { ok: false, reason: 'not-visible' };

    const otherSurfaces = deps.hideOtherSurfaces
      ? await deps.hideOtherSurfaces(tabId, redactRect !== undefined)
      : { confirmed: true, restore: async () => {} };
    if (!otherSurfaces.confirmed) return { ok: false, reason: 'failed' };

    let dataUrl: string;
    try {
      dataUrl = await deps.capture(before.windowId, tabId);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      return { ok: false, reason: MISSING_ACCESS.test(message) ? 'needs-shortcut' : 'failed' };
    } finally {
      lastCapture = deps.now();
      await otherSurfaces.restore().catch(() => {});
    }

    const after = await deps.tab(tabId);
    if (!tabMatchesSender(after, sender, before.windowId) || after.url !== before.url) {
      // Discard the screenshot: the active tab, window or URL changed while captureVisibleTab ran.
      return { ok: false, reason: 'not-visible' };
    }
    if (sender.documentId && deps.documentId) {
      const docIdAfter = await deps.documentId(tabId).catch(() => undefined);
      if (docIdAfter !== sender.documentId) return { ok: false, reason: 'not-visible' };
    }

    const captureId = deps.id();
    const result = process(dataUrl, settings, provider, destination, validRegion(region), validRedactRect(redactRect))
      .catch((): ScreenResultResponse => ({ ok: false, reason: 'failed' }));
    pending.set(captureId, { tabId, result });
    setTimeout(() => pending.delete(captureId), RESULT_TTL_MS);
    return { ok: true, acknowledged, captureId, destination };
  };

  return {
    // One capture at a time, so the rate limit holds for parallel requests from several frames.
    capture(sender, probe, region, expectedDestination, redactRect) {
      const next = queue.then(() => run(sender, probe, region, expectedDestination, redactRect));
      queue = next.catch(() => {});
      return next.catch(() => ({ ok: false, reason: 'failed' }) as const);
    },
    async result(sender, captureId) {
      const entry = pending.get(captureId);
      if (!entry || entry.tabId !== sender.tab?.id) return { ok: false, reason: 'failed' };
      pending.delete(captureId);
      return entry.result;
    },
  };
}

export function base64FromBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** The formats a capture is passed on in. JPEG has the quality text recognition is tuned for. */
export type CaptureFormat = 'image/png' | 'image/jpeg';
const CAPTURE_JPEG_QUALITY = 0.92;

async function canvasDataUrl(canvas: OffscreenCanvas, type: CaptureFormat = 'image/png'): Promise<string> {
  const blob = await canvas.convertToBlob({ type, quality: CAPTURE_JPEG_QUALITY });
  return `data:${type};base64,${base64FromBytes(new Uint8Array(await blob.arrayBuffer()))}`;
}

function paintRedaction(
  context: OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  redactRect: RegionFraction,
): void {
  const rx = Math.max(0, Math.floor(redactRect.x * width) - 4);
  const ry = Math.max(0, Math.floor(redactRect.y * height) - 4);
  const rw = Math.min(width - rx, Math.ceil(redactRect.width * width) + 8);
  const rh = Math.min(height - ry, Math.ceil(redactRect.height * height) + 8);
  context.fillStyle = '#202124';
  context.fillRect(rx, ry, rw, rh);
}

/**
 * Full-resolution redaction before BOTH OCR and model encoding: covers `redactRect` with neutral pixels so neither
 * Tesseract nor the AI model ever sees our overlay or Tests card.
 */
export async function redactScreenshot(dataUrl: string, redactRect: RegionFraction): Promise<string> {
  const bitmap = await decodeCaptureBitmap(dataUrl);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No 2D context');
    context.drawImage(bitmap, 0, 0);
    paintRedaction(context, bitmap.width, bitmap.height, redactRect);
    return await canvasDataUrl(canvas);
  } finally {
    bitmap.close();
  }
}

// Check the lossless capture before OCR or encoding. Replace the tiny mark, and its soft edge
// on a pinch-zoomed page, with the row below it.
export async function verifyScreenPaint(dataUrl: string, colors: number[], type: CaptureFormat): Promise<string | null> {
  const bitmap = await decodeCaptureBitmap(dataUrl);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    const row = ctx.getImageData(0, 1, 6, 1).data;
    if (!colors.every((channel, i) => Math.abs(row[(i < 3 ? 4 : 16) + i % 3]! - channel) <= 4)) return null;
    ctx.drawImage(bitmap, 0, 5, 8, 1, 0, 0, 8, 5);
    return await canvasDataUrl(canvas, type);
  } finally {
    bitmap.close();
  }
}

/** Service worker encoder: data URL → bitmap → scaled OffscreenCanvas → JPEG base64. */
export async function encodeScreenshot(dataUrl: string, redactRect?: RegionFraction): Promise<ImageAttachment> {
  const bitmap = await decodeCaptureBitmap(dataUrl);
  try {
    const { width, height } = fitScreenshot(bitmap.width, bitmap.height);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No 2D context');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    if (redactRect) paintRedaction(context, width, height, redactRect);
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: SCREENSHOT_JPEG_QUALITY });
    return { mimeType: 'image/jpeg', data: base64FromBytes(new Uint8Array(await jpeg.arrayBuffer())) };
  } finally {
    bitmap.close();
  }
}
