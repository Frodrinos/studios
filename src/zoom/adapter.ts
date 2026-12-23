import type { MeetingAdapter } from '@/src/core/contracts';
import { isZoomCallUrl } from '@/src/core/runtime-messages';
import { createCaptionAdapter, type CaptionAdapterOptions } from '@/src/meet/adapter';
import { waitForCallSurface, type CallSurfaceWaitOptions, type CallSurfaceReason } from '@/src/meet/call-surface';
import { normalizeText } from '@/src/meet/dom';
import {
  CALL_SURFACE_SELECTORS,
  DEBUG_CANDIDATE_SELECTOR,
  WEB_CLIENT_IFRAME_SELECTOR,
} from './constants';
import { findCaptionRegion, isHidden, readCaptionBlocks, zoomCaptionDom } from './dom';

/** Zoom web client implementation of `MeetingAdapter`. Observes captions under `root`. */
export function createZoomAdapter(root: ParentNode = document, options: CaptionAdapterOptions = {}): MeetingAdapter {
  return createCaptionAdapter(zoomCaptionDom, root, {
    ...options,
    idPrefix: options.idPrefix ?? `zoom-${Math.random().toString(36).slice(2, 8)}`,
  });
}

const CALL_SURFACE = CALL_SURFACE_SELECTORS.join(',');

/** True when the frame shows a call: the caption overlay, or the leave button of the meeting toolbar. */
export function isZoomCallSurface(root: ParentNode): boolean {
  return findCaptionRegion(root) !== null || root.querySelector(CALL_SURFACE) !== null;
}

/** The web client shell: the meeting runs in its same-origin iframe, where a copy of the script runs. */
function isWebClientShell(root: ParentNode): boolean {
  return root.querySelector(WEB_CLIENT_IFRAME_SELECTOR) !== null;
}

/**
 * Like Meet's wait: a call marker, or a meeting URL without one for a minute. The shell frame never
 * falls back, so it cannot start a second overlay over the meeting iframe.
 */
export function waitForZoomCall(
  onCall: (reason: CallSurfaceReason) => void,
  options: CallSurfaceWaitOptions = {},
): () => void {
  const root = options.root ?? document;
  return waitForCallSurface(onCall, {
    ...options,
    root,
    isCallSurface: isZoomCallSurface,
    isCallUrl: (url) => isZoomCallUrl(url) && !isWebClientShell(root),
  });
}

const MAX_DEBUG_ELEMENTS = 24;

/**
 * A structural picture of the caption DOM for the opt-in debug trace, so selectors can be tuned from a
 * live call: tags, ids, classes, roles and labels of caption-like elements, and what the adapter reads.
 * Caption text and speaker labels appear verbatim only in development builds; otherwise their length.
 */
export function describeZoomCaptionDom(root: ParentNode, verbatim: boolean): unknown {
  const text = (value: string | null | undefined) => {
    const normalized = normalizeText(value);
    return verbatim ? normalized.slice(0, 120) : `‹${normalized.length} chars›`;
  };
  const region = findCaptionRegion(root);
  return {
    shell: isWebClientShell(root),
    callSurface: isZoomCallSurface(root),
    region: region ? describeElement(region, text) : null,
    blocks: region ? readCaptionBlocks(region).map((block) => ({ speaker: text(block.speaker), text: text(block.text) })) : [],
    candidates: [...root.querySelectorAll(DEBUG_CANDIDATE_SELECTOR)].slice(0, MAX_DEBUG_ELEMENTS).map((element) => ({
      ...describeElement(element, text),
      text: text(element.textContent),
    })),
  };
}

/** Labels can hold names, so they go through the same redaction as caption text. */
function describeElement(element: Element, text: (value: string | null) => string) {
  const ariaLabel = element.getAttribute('aria-label');
  return {
    tag: element.tagName.toLowerCase(),
    id: element.id || undefined,
    class: element.getAttribute('class') || undefined,
    role: element.getAttribute('role') || undefined,
    ariaLabel: ariaLabel ? text(ariaLabel) : undefined,
    hidden: isHidden(element) || undefined,
    children: element.childElementCount,
  };
}
