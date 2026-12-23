/**
 * Where the shared screen is in the meeting tab: the largest visible video or canvas (Meet shows a presentation in
 * a video, the Zoom web client in a video or canvas). Text is read only there, so names, buttons and captions
 * around it stay out. The AI still gets the whole tab.
 */
import type { RegionFraction } from '@/src/ocr/preprocess';

/** A smaller video is a participant tile, not a shared screen. */
const MIN_VIEWPORT_SHARE = 0.2;

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function visible(rect: Rect, width: number, height: number): Rect | null {
  const left = Math.max(0, rect.left);
  const top = Math.max(0, rect.top);
  const right = Math.min(width, rect.left + rect.width);
  const bottom = Math.min(height, rect.top + rect.height);
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null;
}

/**
 * This frame's offset in the top window and the top window's size, or null when a frame in between is
 * cross-origin (then the whole tab is read).
 */
function frameOffset(win: Window): { x: number; y: number; width: number; height: number } | null {
  let x = 0;
  let y = 0;
  let current: Window = win;
  try {
    while (current !== current.top) {
      const frame = current.frameElement;
      if (!frame) return null;
      const rect = frame.getBoundingClientRect();
      x += rect.left + frame.clientLeft;
      y += rect.top + frame.clientTop;
      current = current.parent;
    }
    return { x, y, width: current.innerWidth, height: current.innerHeight };
  } catch {
    return null;
  }
}

/** The shared screen's part of the tab as fractions of its size, or undefined to read the whole tab. */
export function sharedScreenRegion(doc: Document = document): RegionFraction | undefined {
  const win = doc.defaultView;
  if (!win) return undefined;
  const offset = frameOffset(win);
  if (!offset || !offset.width || !offset.height) return undefined;
  let best: { rect: Rect; area: number } | null = null;
  for (const element of doc.querySelectorAll<HTMLElement>('video, canvas')) {
    const box = element.getBoundingClientRect();
    const rect = visible(
      { left: box.left + offset.x, top: box.top + offset.y, width: box.width, height: box.height },
      offset.width, offset.height,
    );
    if (!rect) continue;
    const area = rect.width * rect.height;
    if (!best || area > best.area) best = { rect, area };
  }
  if (!best || best.area < offset.width * offset.height * MIN_VIEWPORT_SHARE) return undefined;
  return {
    x: best.rect.left / offset.width,
    y: best.rect.top / offset.height,
    width: best.rect.width / offset.width,
    height: best.rect.height / offset.height,
  };
}
