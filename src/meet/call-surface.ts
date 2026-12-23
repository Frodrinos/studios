/**
 * Whether a Meet page shows a call. The landing page and the pre-join lobby do not.
 *
 * The content script runs on every meet.google.com page. Until a call appears it only runs this cheap
 * check once a second, so the caption observer, the engine and the overlay cost nothing on the landing
 * page or in the lobby. Meet is a single-page app and joins in place, so the check keeps running across
 * in-page navigation.
 */
import { isMeetCallUrl } from '@/src/core/runtime-messages';
import { CALL_SURFACE_FALLBACK_MS, CALL_SURFACE_ICONS, CALL_SURFACE_POLL_MS, ICON_FONT_SELECTORS } from './constants';
import { findCaptionRegion, normalizeText } from './dom';

const ICON_SELECTOR = ICON_FONT_SELECTORS.join(',');
const callIcons = new Set(CALL_SURFACE_ICONS);

/** True when the page shows a call: the caption region, or a toolbar icon Meet shows only after joining. */
export function isCallSurface(root: ParentNode): boolean {
  if (findCaptionRegion(root)) return true;
  for (const icon of root.querySelectorAll(ICON_SELECTOR)) {
    if (callIcons.has(normalizeText(icon.textContent))) return true;
  }
  return false;
}

/** Why the wait ended: a call marker was found, or a meeting URL went without one for the fallback time. */
export type CallSurfaceReason = 'marker' | 'fallback';

export interface CallSurfaceWaitOptions {
  root?: ParentNode;
  /** Whether the page shows a call. Default: Meet's markers (`isCallSurface`). */
  isCallSurface?: (root: ParentNode) => boolean;
  /** Whether a URL is a meeting page, for the fallback. Default: a Meet meeting URL. */
  isCallUrl?: (url: string) => boolean;
  /** The page URL, read on every check. */
  url?: () => string;
  intervalMs?: number;
  /** See `CALL_SURFACE_FALLBACK_MS`. */
  fallbackMs?: number;
  now?: () => number;
  setInterval?: (handler: () => void, ms: number) => unknown;
  clearInterval?: (id: unknown) => void;
}

/**
 * Calls `onCall` once, as soon as the page shows a call (checked at once, then every `intervalMs`).
 * Returns a cancel function.
 */
export function waitForCallSurface(
  onCall: (reason: CallSurfaceReason) => void,
  options: CallSurfaceWaitOptions = {},
): () => void {
  const root = options.root ?? document;
  const showsCall = options.isCallSurface ?? isCallSurface;
  const isCallUrl = options.isCallUrl ?? isMeetCallUrl;
  const url = options.url ?? (() => location.href);
  const now = options.now ?? Date.now;
  const fallbackMs = options.fallbackMs ?? CALL_SURFACE_FALLBACK_MS;
  const startInterval = options.setInterval ?? ((handler, ms) => setInterval(handler, ms));
  const stopInterval = options.clearInterval ?? ((id) => clearInterval(id as ReturnType<typeof setInterval>));
  let meetingSince: number | null = null;
  let done = false;
  let timer: unknown;

  const finish = (reason: CallSurfaceReason) => {
    done = true;
    stopInterval(timer);
    onCall(reason);
  };

  const check = () => {
    if (done) return;
    if (showsCall(root)) return finish('marker');
    if (!isCallUrl(url())) meetingSince = null;
    else if (meetingSince === null) meetingSince = now();
    else if (now() - meetingSince >= fallbackMs) finish('fallback');
  };

  check();
  if (!done) timer = startInterval(check, options.intervalMs ?? CALL_SURFACE_POLL_MS);
  return () => {
    done = true;
    stopInterval(timer);
  };
}
