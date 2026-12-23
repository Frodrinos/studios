/**
 * Tesseract in the offscreen document: one worker with the bundled LSTM models and language data, created on
 * first use and terminated after a few idle minutes. Nothing is fetched from the network and nothing is cached
 * in storage: the worker, its models and every image stay in this document's memory.
 */
import { createWorker, OEM, type Worker } from 'tesseract.js';
import { MAX_DOC_IMAGE_SOURCE_AREA, MAX_DOC_IMAGE_SOURCE_DIM } from '@/src/docs/safety';
import { abortable, deadline } from './deadline';
import { findFills, flattenFills, hasCards, layoutFills, placeLines, type FillLayout } from './fills';
import { isPageControl } from './page-controls';
import type { OcrLanguage, OcrResponse } from './messages';
import {
  DEFAULT_OCR_TUNING, latinShare, ocrScale, regionPixels, shouldRetryEnglish, toOcrGrayscale, type OcrTuning, type PixelRect,
  type RegionFraction,
} from './preprocess';
import { splitAtGaps, type OcrBox, type OcrLine } from './structure';

/** The worker and its ~100 MB of models are freed after this long without a request. */
export const OCR_IDLE_MS = 3 * 60_000;

const asset = (path: string) => browser.runtime.getURL(path as '/');

let current: { languages: string; worker: Promise<Worker> } | undefined;
/** English alone, for screens the first pass found mostly Latin (`OcrTuning.englishRetry`). */
let english: Promise<Worker> | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

export type OcrPriority = 'live' | 'doc';

type QueuedTask = () => Promise<void>;

const liveQueue: QueuedTask[] = [];
const docQueue: QueuedTask[] = [];
let queueRunning = false;

function drainQueue() {
  if (queueRunning) return;
  const next = liveQueue.shift() ?? docQueue.shift();
  if (!next) return;
  queueRunning = true;
  void next().finally(() => {
    queueRunning = false;
    drainQueue();
  });
}

function spawn(languages: OcrLanguage[]): Promise<Worker> {
  return createWorker(languages, OEM.LSTM_ONLY, {
    workerPath: asset('/tesseract/worker.min.js'),
    corePath: asset('/tesseract/tesseract-core-relaxedsimd-lstm.js'),
    langPath: asset('/tesseract/lang'),
    gzip: true,
    cacheMethod: 'none',
    workerBlobURL: false,
    legacyCore: false,
    legacyLang: false,
  });
}

function workerFor(languages: OcrLanguage[]): Promise<Worker> {
  const key = languages.join('+');
  if (current?.languages === key) return current.worker;
  const previous = current;
  const worker = spawn(languages);
  current = { languages: key, worker };
  worker.catch(() => {
    if (current?.worker === worker) current = undefined;
  });
  if (previous) void previous.worker.then((old) => old.terminate()).catch(() => {});
  return worker;
}

function resetWorkers() {
  for (const idle of [current?.worker, english]) void idle?.then((worker) => worker.terminate()).catch(() => {});
  current = undefined;
  english = undefined;
}

function touch() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(resetWorkers, OCR_IDLE_MS);
}

/**
 * One job at a time with priority scheduling: live Alt+S / Alt+Q OCR ('live') always preempts
 * queued background document/PDF OCR ('doc') between pages.
 */
function exclusive<T>(task: (signal: AbortSignal) => Promise<T>, priority: OcrPriority = 'live', parent?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run: QueuedTask = async () => {
      if (parent?.aborted) return reject(parent.reason);
      clearTimeout(idleTimer);
      const signal = deadline(60_000, parent);
      try {
        resolve(await abortable(task(signal), signal));
      } catch (cause) {
        if (signal.aborted) resetWorkers();
        reject(cause);
      } finally {
        touch();
      }
    };
    if (priority === 'live') liveQueue.push(run);
    else docQueue.push(run);
    drainQueue();
  });
}

export function warmOcr(languages: OcrLanguage[]): Promise<void> {
  return exclusive(async () => {
    await workerFor(languages);
  });
}

const MAX_OCR_RASTER_DIM = 4096;
const MAX_OCR_RASTER_AREA = 12_000_000;

/**
 * Document OCR only: clamps output dimensions (allowing downscaling < 1) and rejects oversized source
 * bitmaps. Live Screen and Tests captures keep their full resolution.
 */
export function computeSafeOcrRaster(
  sourceWidth: number,
  sourceHeight: number,
  cropWidth: number,
  cropHeight: number,
  desiredScale: number,
): { scale: number; width: number; height: number } | null {
  if (
    sourceWidth <= 0 ||
    sourceHeight <= 0 ||
    cropWidth <= 0 ||
    cropHeight <= 0 ||
    sourceWidth > MAX_DOC_IMAGE_SOURCE_DIM ||
    sourceHeight > MAX_DOC_IMAGE_SOURCE_DIM ||
    sourceWidth * sourceHeight > MAX_DOC_IMAGE_SOURCE_AREA
  ) {
    return null;
  }
  let scale = Math.min(desiredScale, MAX_OCR_RASTER_DIM / cropWidth, MAX_OCR_RASTER_DIM / cropHeight);
  const area = cropWidth * scale * (cropHeight * scale);
  if (area > MAX_OCR_RASTER_AREA) {
    scale *= Math.sqrt(MAX_OCR_RASTER_AREA / area);
  }
  const width = Math.round(cropWidth * scale);
  const height = Math.round(cropHeight * scale);
  if (width < 1 || height < 1 || width > MAX_OCR_RASTER_DIM || height > MAX_OCR_RASTER_DIM || width * height > MAX_OCR_RASTER_AREA) {
    return null;
  }
  return { scale, width, height };
}

interface Prepared {
  canvas: OffscreenCanvas;
  crop: PixelRect;
  scale: number;
  layout?: FillLayout;
}

/** The crop with its cards and buttons as dark text on white, or undefined when it has none. */
function readFills(bitmap: ImageBitmap, crop: PixelRect): { canvas: OffscreenCanvas; layout: FillLayout } | undefined {
  const source = new OffscreenCanvas(crop.width, crop.height);
  const context = source.getContext('2d', { willReadFrequently: true });
  if (!context) return undefined;
  context.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
  const pixels = context.getImageData(0, 0, crop.width, crop.height);
  const fills = findFills(pixels.data, crop.width, crop.height);
  const layout = layoutFills(fills, crop.height);
  if (hasCards(layout)) {
    flattenFills(pixels.data, crop.width, crop.height, fills);
    context.putImageData(pixels, 0, 0);
  } else if (!layout.controls.length) return undefined;
  for (const { box } of layout.controls) {
    const background = pixels.data[((box.y0 - 4) * crop.width + box.x0) * 4]!;
    context.fillStyle = `rgb(${background} ${background} ${background})`;
    context.fillRect(box.x0 - 3, box.y0 - 3, box.x1 - box.x0 + 6, box.y1 - box.y0 + 6);
  }
  if (!layout.moved.length) return { canvas: source, layout };
  const canvas = new OffscreenCanvas(crop.width, layout.height);
  const target = canvas.getContext('2d');
  if (!target) return undefined;
  target.fillStyle = '#fff';
  target.fillRect(0, 0, crop.width, layout.height);
  target.drawImage(source, 0, 0);
  for (const { box } of layout.moved) target.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
  for (const { box, shift } of layout.moved) {
    const width = box.x1 - box.x0;
    const height = box.y1 - box.y0;
    target.drawImage(source, box.x0, box.y0, width, height, box.x0, box.y0 + shift, width, height);
  }
  return { canvas, layout };
}

async function prepare(image: string, region: RegionFraction | undefined, tuning: OcrTuning, priority: OcrPriority): Promise<Prepared> {
  const blob = await (await fetch(image)).blob();
  const bitmap = await createImageBitmap(blob);
  try {
    const crop = regionPixels(bitmap.width, bitmap.height, region);
    const fills = tuning.fills && priority === 'live' ? readFills(bitmap, crop) : undefined;
    const sourceHeight = fills?.canvas.height ?? crop.height;
    const desiredScale = ocrScale(crop.width, sourceHeight, tuning);
    let scale = desiredScale;
    let width = Math.round(crop.width * scale);
    let height = Math.round(sourceHeight * scale);
    if (priority === 'doc') {
      const bounded = computeSafeOcrRaster(bitmap.width, bitmap.height, crop.width, crop.height, desiredScale);
      if (!bounded) throw new Error('Image dimensions exceed OCR raster bounds');
      ({ scale, width, height } = bounded);
    }
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('No 2D context');
    context.imageSmoothingQuality = 'high';
    if (fills) context.drawImage(fills.canvas, 0, 0, width, height);
    else context.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height);
    toOcrGrayscale(pixels.data, tuning);
    context.putImageData(pixels, 0, 0);
    return { canvas, crop, scale, layout: fills?.layout };
  } finally {
    bitmap.close();
  }
}

interface TesseractWord {
  text: string;
  confidence: number;
  bbox: OcrBox;
}

interface TesseractLine extends TesseractWord {
  words?: TesseractWord[];
}

async function readLines(worker: Worker, png: Blob, psm: OcrTuning['psm']): Promise<TesseractLine[]> {
  await worker.setParameters({
    tessedit_pageseg_mode: psm as never,
    // The scaled capture is about screen-at-300-dpi sized; saying so stops Tesseract guessing per image.
    user_defined_dpi: '300',
    preserve_interword_spaces: '1',
    // Progress notes such as "Detected 12 diacritics" would otherwise appear as extension errors. A failed
    // recognition still rejects, and errors from starting the worker or decoding an image are still logged.
    debug_file: '/dev/null',
  });
  const { data } = await worker.recognize(png, {}, { blocks: true, text: false });
  return (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines as TesseractLine[]));
}

/**
 * English alone reads the Russian or Ukrainian buttons of an English page as noise ("36epertu"): keep the first
 * reading of a Cyrillic line that English is clearly less sure of.
 */
function keepCyrillic(english: TesseractLine[], first: TesseractLine[]): TesseractLine[] {
  return english.map((line) => {
    const { x0, y0, x1, y1 } = line.bbox;
    const same = first.find(({ bbox }) => bbox.x0 < x1 && bbox.x1 > x0 && (bbox.y0 + bbox.y1) / 2 > y0 && (bbox.y0 + bbox.y1) / 2 < y1);
    return same && latinShare(same.text).share < 0.5 && same.confidence >= line.confidence + 20 ? same : line;
  });
}

export function recognizeScreen(
  image: string,
  region: RegionFraction | undefined,
  languages: OcrLanguage[],
  overrides?: Partial<OcrTuning>,
  priority: OcrPriority = 'live',
  parent?: AbortSignal,
): Promise<OcrResponse> {
  return exclusive(async (signal) => {
    const started = performance.now();
    const tuning = { ...DEFAULT_OCR_TUNING, ...overrides };
    const worker = await workerFor(languages);
    const { canvas, crop, scale, layout } = await prepare(image, region, tuning, priority);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    let read = await readLines(worker, png, tuning.psm);
    signal.throwIfAborted();
    // A translated footer can outweigh a short English quiz and leave “True” read as “Тгче”.
    const sample = read.map((line) => line.text).filter((text) => priority === 'doc' || !isPageControl(text));
    if (shouldRetryEnglish(languages, sample.join(' '), tuning.englishRetry)) {
      english ??= spawn(['eng']);
      const retryWorker = english;
      english.catch(() => {
        if (english === retryWorker) english = undefined;
      });
      read = keepCyrillic(await readLines(await english, png, tuning.psm), read);
    }
    const inCrop = ({ x0, y0, x1, y1 }: OcrBox): OcrBox => ({ x0: x0 / scale, y0: y0 / scale, x1: x1 / scale, y1: y1 / scale });
    const raw = read.map((line): OcrLine => {
      const cells = splitAtGaps((line.words ?? []).map((word) => ({ text: word.text, box: inCrop(word.bbox) })));
      return {
        text: line.text.replace(/\s+/g, ' ').trim(), confidence: line.confidence, box: inCrop(line.bbox),
        ...(cells.length > 1 ? { cells } : {}),
      };
    }).filter((line) => line.text);
    // Boxes back in capture pixels, so a caller can crop the image it sends to the AI.
    const inCapture = ({ x0, y0, x1, y1 }: OcrBox): OcrBox => ({
      x0: Math.round(crop.x + x0), y0: Math.round(crop.y + y0), x1: Math.round(crop.x + x1), y1: Math.round(crop.y + y1),
    });
    const lines = (layout ? placeLines(raw, layout) : raw).map((line): OcrLine => ({
      ...line,
      box: inCapture(line.box),
      ...(line.cells ? { cells: line.cells.map((cell) => ({ ...cell, box: inCapture(cell.box) })) } : {}),
      ...(line.card ? { card: inCapture(line.card) } : {}),
    }));
    return { ok: true, lines, region: crop, ms: Math.round(performance.now() - started) };
  }, priority, parent);
}
