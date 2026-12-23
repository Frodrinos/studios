/**
 * Filled and framed areas of a screenshot: answer cards, buttons, fields. Tesseract applies one threshold to the
 * page, so a row of light cards on white turns into a black block and its text is lost; and it joins cards that stand
 * side by side into one line. Here every area is brought to dark text on white, and side-by-side areas are laid out
 * one under another for reading. Pure pixel and box work; the offscreen document draws.
 */
import type { OcrBox, OcrLine } from './structure';

/** Pixels this close in brightness belong to one area (JPEG noise stays within it). */
const FILL_TOLERANCE = 8;
const MIN_HEIGHT = 20;
const MIN_AREA = 1200;
/** More areas than this side by side are a table or a gallery, which is read as before. */
const MAX_COLUMNS = 6;
const MAX_MOVED = 16;
const GAP = 24;

export interface Fill {
  box: OcrBox;
  brightness: number;
}

export interface Fills {
  /** The brightness of the area each pixel is part of, or -1 for text and pictures. */
  map: Int16Array;
  luma: Uint8Array;
  /** The brightness of the largest area: the page itself, which `areas` leaves out. */
  page: number;
  areas: Fill[];
  controls: Array<{ box: OcrBox; square: boolean }>;
}

/** Finds the evenly filled areas large enough to hold text, in RGBA pixels. */
export function findFills(data: Uint8ClampedArray, width: number, height: number): Fills {
  const count = width * height;
  const luma = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    luma[i] = Math.round(0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!);
  }
  const map = new Int16Array(count).fill(-2);
  // Queue horizontal spans instead of every pixel. -2 is unseen, -1 visited but not assigned a fill.
  const spans: number[] = [];
  const minWidth = Math.max(48, width * 0.025);
  const controls: Fills['controls'] = [];
  const found: Array<Fill & { size: number }> = [];
  for (let start = 0; start < count; start++) {
    if (map[start] !== -2) continue;
    const seed = luma[start]!;
    let size = 0;
    let x0 = width;
    let x1 = 0;
    let last = start;
    let sum = 0;
    spans.length = 0;
    const matches = (at: number) => map[at] === -2 && Math.abs(luma[at]! - seed) <= FILL_TOLERANCE;
    const extend = (at: number) => {
      const row = at - at % width;
      let left = at;
      while (left > row && matches(left - 1)) left--;
      let right = at + 1;
      while (right < row + width && matches(right)) right++;
      for (let i = left; i < right; i++) sum += luma[i]!;
      map.fill(-1, left, right);
      size += right - left;
      spans.push(left, right);
      x0 = Math.min(x0, left - row);
      x1 = Math.max(x1, right - row);
      last = Math.max(last, right - 1);
      return right;
    };
    extend(start);
    for (let next = 0; next < spans.length; next += 2) {
      for (let dy = -width; dy <= width; dy += 2 * width) {
        const end = spans[next + 1]! + dy;
        let i = spans[next]! + dy;
        if (i < 0 || end > count) continue;
        while (i < end) i = matches(i) ? extend(i) : i + 1;
      }
    }
    const box = { x0, y0: Math.floor(start / width), x1, y1: Math.floor(last / width) + 1 };
    const w = box.x1 - box.x0;
    const h = box.y1 - box.y0;
    // Native empty inputs enclose a white square or disc with a darker rim. Ignore isolated shapes.
    if (seed >= 240 && w >= 12 && w <= 40 && Math.abs(w - h) <= 1 && size >= 0.65 * w * h &&
        x0 >= 4 && x1 <= width - 4 && box.y0 >= 4 && box.y1 <= height - 4) {
      const x = x0 + (w >> 1);
      const y = box.y0 + (h >> 1);
      // Leave thick drawn glyphs intact. Without them Tesseract drops isolated numbers on slides.
      const rim = (at: number, step: number) => Math.min(luma[at]!, luma[at + step]!) < 200 &&
        Math.max(luma[at]!, luma[at + step]!) >= 90;
      if (rim(y * width + x0 - 1, -1) && rim(y * width + x1, 1) &&
          rim((box.y0 - 1) * width + x, -width) && rim(box.y1 * width + x, width)) {
        controls.push({ box, square: size >= 0.9 * w * h });
      }
    }
    // A large letter is narrow or leaves much of its box empty.
    if (w < minWidth || h < MIN_HEIGHT || size < MIN_AREA || (w < 200 && h < 200 && size < w * h * 0.5)) continue;
    const brightness = Math.round(sum / size);
    for (let i = 0; i < spans.length; i += 2) map.fill(brightness, spans[i]!, spans[i + 1]!);
    found.push({ box, brightness, size });
  }
  // In a gallery an individual tile can contain more pixels than the background between tiles.
  const page = found.find(({ box }) => box.x0 === 0 && box.y0 === 0 && box.x1 === width && box.y1 === height)
    ?? found.reduce<(typeof found)[number] | undefined>((best, fill) => (!best || fill.size > best.size ? fill : best), undefined);
  return {
    controls: controls.length > 64 ? [] : controls.filter(({ box, square }) => controls.some((other) =>
      other.box !== box && other.square === square && Math.abs(other.box.x1 - other.box.x0 - (box.x1 - box.x0)) <= 1 &&
      (Math.abs(other.box.x0 - box.x0) <= 2 || Math.abs(other.box.y0 - box.y0) <= 2))),
    map, luma, page: page?.brightness ?? 255,
    areas: found.filter((fill) => fill !== page).map(({ box, brightness }) => ({ box, brightness })),
  };
}

/** RGBA pixels → dark text on white in place: every pixel becomes its difference from the area it is on. */
export function flattenFills(data: Uint8ClampedArray, width: number, height: number, { map, luma, page }: Fills): void {
  for (let y = 0; y < height; y++) {
    let background = page;
    for (let at = y * width; at < (y + 1) * width; at++) {
      if (map[at]! >= 0) background = map[at]!;
      const ink = (Math.abs(luma[at]! - background) * 255) / Math.max(background, 255 - background);
      data[at * 4] = data[at * 4 + 1] = data[at * 4 + 2] = 255 - ink;
      data[at * 4 + 3] = 255;
    }
  }
}

export interface FillLayout {
  controls: Fills['controls'];
  areas: Fill[];
  /** Side-by-side areas in reading order, and how far down each is moved to be read on its own. */
  moved: Array<{ box: OcrBox; shift: number }>;
  /** The image height with the moved areas below the page. */
  height: number;
}

const inside = (inner: OcrBox, outer: OcrBox) =>
  inner.x0 >= outer.x0 && inner.x1 <= outer.x1 && inner.y0 >= outer.y0 && inner.y1 <= outer.y1;

/** Whether two areas are neighbours of one row: about as high and wide, level with each other and apart. */
function sameRow(a: OcrBox, b: OcrBox): boolean {
  const heights = [a.y1 - a.y0, b.y1 - b.y0];
  const widths = [a.x1 - a.x0, b.x1 - b.x0];
  const overlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return (a.x1 <= b.x0 || b.x1 <= a.x0) && overlap >= Math.max(...heights) * 0.7 &&
    Math.min(...widths) >= Math.max(...widths) * 0.5;
}

/** Whether two areas are of one list: about as wide, and one right under the other. */
function sameColumn(a: OcrBox, b: OcrBox): boolean {
  const width = Math.max(a.x1 - a.x0, b.x1 - b.x0);
  const higher = Math.max(a.y1 - a.y0, b.y1 - b.y0);
  const gap = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
  return Math.abs(a.x0 - b.x0) <= 4 && Math.abs(a.x1 - b.x1) <= width * 0.05 && gap >= 0 && gap <= higher;
}

/**
 * Whether the page has a set of alike areas, such as answer cards. A single label, button or panel is no reason to
 * read the page differently.
 */
export function hasCards({ areas, moved }: FillLayout): boolean {
  return moved.length > 0 || areas.some((a, index) => areas.slice(index + 1).some((b) => sameColumn(a.box, b.box)));
}

/** Plans the reading of side-by-side areas one under another, below the page. */
export function layoutFills({ areas, controls, map }: Fills, height: number): FillLayout {
  // Small illustrations belong to their cards. Moving only the pictures leaves the captions joined across columns.
  const panels = areas.filter(({ box }) => !areas.some(({ box: outer }) =>
    inside(box, outer) && box.x1 - box.x0 < (outer.x1 - outer.x0) * 0.4 && box.y1 - box.y0 <= (outer.y1 - outer.y0) * 0.6));
  const innermost = panels.filter(({ box }) => !panels.some((other) => other.box !== box && inside(other.box, box)));
  // A gallery filling the screen from the top leaves no room for a question. Moving each tile also
  // multiplies the OCR canvas size by the number of columns.
  const covered = innermost.reduce((sum, { box }) => sum + (box.x1 - box.x0) * (box.y1 - box.y0), 0);
  if (covered > map.length * 0.75 && innermost.some(({ box }) => box.y0 < height * 0.08)) {
    return { areas: [], controls: [], moved: [], height };
  }
  const rows: OcrBox[][] = [];
  for (const { box } of innermost) {
    const row = rows.find((boxes) => boxes.every((other) => sameRow(box, other)));
    if (row) row.push(box);
    else rows.push([box]);
  }
  const columns = rows.filter((row) => row.length >= 2 && row.length <= MAX_COLUMNS)
    .sort((a, b) => a[0]!.y0 - b[0]!.y0).flatMap((row) => row.sort((a, b) => a.x0 - b.x0));
  if (columns.length > MAX_MOVED) return { areas, controls, moved: [], height };
  let top = height + GAP;
  const moved = columns.map((box) => {
    const shift = top - box.y0;
    top += box.y1 - box.y0 + GAP;
    return { box, shift };
  });
  return { areas, controls, moved, height: moved.length ? top : height };
}

const shiftUp = (box: OcrBox, shift: number): OcrBox => ({ ...box, y0: box.y0 - shift, y1: box.y1 - shift });

/** Puts the lines of moved areas back where they were on the page, and names the area each line is on. */
export function placeLines(lines: OcrLine[], { areas, moved, controls }: FillLayout): OcrLine[] {
  const middle = ({ y0, y1 }: OcrBox) => (y0 + y1) / 2;
  const placed: OcrLine[] = [];
  const byArea = moved.map((): OcrLine[] => []);
  for (const line of lines) {
    const at = moved.findIndex(({ box, shift }) => middle(line.box) >= box.y0 + shift && middle(line.box) < box.y1 + shift);
    if (at >= 0) {
      const { box, shift } = moved[at]!;
      const { cells, ...rest } = line;
      byArea[at]!.push({
        ...rest, box: shiftUp(line.box, shift), card: box,
        ...(cells ? { cells: cells.map((cell) => ({ ...cell, box: shiftUp(cell.box, shift) })) } : {}),
      });
      continue;
    }
    const x = (line.box.x0 + line.box.x1) / 2;
    const y = middle(line.box);
    const card = areas.map(({ box }) => box).filter((box) => x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1)
      .sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0))[0];
    placed.push(card ? { ...line, card } : line);
  }
  moved.forEach(({ box }, index) => {
    const own = byArea[index]!;
    // Areas come in reading order: each goes after the ones before it and before the first line below it.
    const before = placed.findIndex((line) => !moved.some((other) => other.box === line.card) && middle(line.box) > box.y1);
    placed.splice(before < 0 ? placed.length : before, 0, ...own);
  });
  // Match controls after undoing the vertical shifts. A checkbox can be centred between wrapped rows.
  for (const { box, square } of controls) {
    const size = box.x1 - box.x0;
    const line = placed.find((row) => (row.cells ?? [row]).some((cell) =>
      cell.box.x0 >= box.x1 && cell.box.x0 < box.x1 + size * 2 &&
      cell.box.y0 < box.y1 + size && cell.box.y1 > box.y0 - size));
    if (line) line.control = square ? 'checkbox' : 'radio';
  }
  return placed;
}
