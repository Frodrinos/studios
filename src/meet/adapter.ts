import type { CaptionEvent, CaptionsStatus, MeetingAdapter, Timestamp } from '@/src/core/contracts';
import {
  FRAME_FALLBACK_MS,
  LOCAL_NAME_REFRESH_MS,
  REGION_GRACE_MS,
  REGION_SEARCH_INTERVAL_MS,
  REGION_WATCHED_ATTRIBUTES,
  RERENDER_PREFIX_RATIO,
  WATCHED_ATTRIBUTES,
} from './constants';
import {
  type CaptionBlock,
  containsCaptionRegion,
  findCaptionRegion,
  isCaptionRegion,
  isHidden,
  isLocalCaptionSpeaker,
  readCaptionBlocks,
  readLocalUserName,
} from './dom';

/** Time and scheduling, injectable so tests can run on a virtual clock. */
export interface AdapterScheduler {
  now(): Timestamp;
  /** Runs `callback` once, on the next animation frame when possible. Returns a cancel function. */
  frame(callback: () => void): () => void;
  /** Runs `callback` once after `ms`. Returns a cancel function. */
  timeout(callback: () => void, ms: number): () => void;
}

export interface MeetAdapterOptions {
  scheduler?: AdapterScheduler;
  /** Prefix for segment ids. Defaults to a random one per `start()`. */
  idPrefix?: string;
  /** How long the region may be missing before captions count as off. See `REGION_GRACE_MS`. */
  regionGraceMs?: number;
}

export const browserScheduler: AdapterScheduler = {
  now: () => Date.now(),
  frame(callback) {
    let done = false;
    const run = () => {
      if (done) return;
      cancel();
      callback();
    };
    const raf = requestAnimationFrame(run);
    const timer = setTimeout(run, FRAME_FALLBACK_MS);
    const cancel = () => {
      done = true;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
    return cancel;
  },
  timeout(callback, ms) {
    const timer = setTimeout(callback, ms);
    return () => clearTimeout(timer);
  },
};

interface TrackedBlock {
  id: string;
  element: Element;
  speaker: string;
  isSelf: boolean;
  text: string;
  startedAt: Timestamp;
  updatedAt: Timestamp;
  /** False until the block had text and was emitted at least once. */
  emitted: boolean;
}

/** Google Meet implementation of `MeetingAdapter`. Observes captions under `root`. */
export function createMeetAdapter(root: ParentNode = document, options: MeetAdapterOptions = {}): MeetingAdapter {
  const scheduler = options.scheduler ?? browserScheduler;
  let name: { value: string | undefined; at: Timestamp } | undefined;
  // Read lazily and reused for a few seconds: the detector asks on every caption update.
  // A name seen once is kept when the self tile later leaves the page.
  const localUserName = () => {
    const now = scheduler.now();
    if (!name || now - name.at >= LOCAL_NAME_REFRESH_MS) {
      name = { value: readLocalUserName(root) ?? name?.value, at: now };
    }
    return name.value;
  };
  return {
    start: (onEvent) => observeCaptions(root, options, onEvent, localUserName),
    localUserName,
  };
}

function observeCaptions(
  root: ParentNode,
  options: MeetAdapterOptions,
  onEvent: (event: CaptionEvent) => void,
  localUserName: () => string | undefined,
): () => void {
  const scheduler = options.scheduler ?? browserScheduler;
  const graceMs = options.regionGraceMs ?? REGION_GRACE_MS;
  const idPrefix = options.idPrefix ?? `meet-${Math.random().toString(36).slice(2, 8)}`;
  let nextId = 1;
  let region: Element | null = null;
  let status: CaptionsStatus = 'unknown';
  let blocks: TrackedBlock[] = [];
  let cancelFrame: (() => void) | null = null;
  let cancelGrace: (() => void) | null = null;
  let cancelSearch: (() => void) | null = null;
  let lastSearchAt = -Infinity;
  let graceExpired = false;
  let stopped = false;
  // Text and inline style are observed on the region alone (or on a hidden one that may come back).
  const regionObserver = new MutationObserver(() => requestFrame());
  let watched: Element | null = null;
  const watchRegion = (element: Element | null) => {
    if (element === watched) return;
    regionObserver.disconnect();
    watched = element;
    if (element) {
      regionObserver.observe(element, {
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: [...REGION_WATCHED_ATTRIBUTES],
      });
    }
  };

  const emit = (event: CaptionEvent) => {
    try {
      onEvent(event);
    } catch (error) {
      console.error('[Studios] caption listener failed', error);
    }
  };

  const setStatus = (next: CaptionsStatus, at: Timestamp) => {
    if (status === next) return;
    status = next;
    emit({ type: 'status', status: next, at });
  };

  const emitSegment = (block: TrackedBlock) => {
    const { id, speaker, isSelf, text, startedAt, updatedAt } = block;
    block.emitted = true;
    emit({ type: 'segment', segment: { id, speaker, isSelf, text, startedAt, updatedAt } });
  };

  const emitRemoved = (removed: TrackedBlock[], at: Timestamp) => {
    for (const block of removed) {
      if (block.emitted) emit({ type: 'segment-removed', segmentId: block.id, at });
    }
  };

  const sync = (current: CaptionBlock[], now: Timestamp) => {
    const matched = new Map<CaptionBlock, TrackedBlock>();
    const claimed = new Set<TrackedBlock>();
    const claim = (block: CaptionBlock, tracked: TrackedBlock | undefined) => {
      if (!tracked) return;
      matched.set(block, tracked);
      claimed.add(tracked);
      tracked.element = block.element;
    };
    // Same element and speaker: the same block. A speaker change on one element counts as a new block.
    for (const block of current) {
      claim(block, blocks.find((t) => t.element === block.element && t.speaker === block.speaker));
    }
    // A new element that continues a vanished block's text is that block re-rendered.
    for (const block of current) {
      if (!matched.has(block)) claim(block, blocks.find((t) => !claimed.has(t) && isRerender(t, block)));
    }
    emitRemoved(
      blocks.filter((t) => !claimed.has(t)),
      now,
    );

    blocks = current.map((block) => {
      const tracked = matched.get(block) ?? {
        id: `${idPrefix}-${nextId++}`,
        element: block.element,
        speaker: block.speaker,
        isSelf: isLocalCaptionSpeaker(block.speaker, region, localUserName()),
        text: '',
        startedAt: now,
        updatedAt: now,
        emitted: false,
      };
      if (tracked.text !== block.text) {
        tracked.text = block.text;
        tracked.updatedAt = now;
        if (tracked.emitted || block.text) emitSegment(tracked);
      }
      return tracked;
    });
  };

  const regionMissing = (now: Timestamp) => {
    if (status === 'on' && !graceExpired && graceMs > 0) {
      cancelGrace ??= scheduler.timeout(() => {
        cancelGrace = null;
        graceExpired = true;
        reconcile();
      }, graceMs);
      return;
    }
    graceExpired = false;
    emitRemoved(blocks, now);
    blocks = [];
    setStatus('off', now);
  };

  const reconcile = () => {
    cancelFrame?.();
    cancelSearch?.();
    cancelFrame = cancelSearch = null;
    if (stopped) return;
    const now = scheduler.now();
    if (!region || !region.isConnected || isHidden(region)) {
      lastSearchAt = now;
      region = findCaptionRegion(root);
      // A region hidden by its inline style comes back by a style change only it gets: keep watching it.
      watchRegion(region ?? (watched?.isConnected ? watched : null));
    }
    if (!region) {
      regionMissing(now);
      return;
    }
    cancelGrace?.();
    cancelGrace = null;
    graceExpired = false;
    setStatus('on', now);
    sync(readCaptionBlocks(region), now);
  };

  const requestFrame = () => {
    if (!cancelFrame && !stopped) cancelFrame = scheduler.frame(reconcile);
  };

  // Meet adds and removes nodes all the time. Without a region, a full-document search per frame
  // would run for the whole call, so unrelated changes trigger at most one search per interval.
  const requestSearch = () => {
    if (cancelFrame || cancelSearch || stopped) return;
    const wait = lastSearchAt + REGION_SEARCH_INTERVAL_MS - scheduler.now();
    if (wait <= 0) requestFrame();
    else
      cancelSearch = scheduler.timeout(() => {
        cancelSearch = null;
        requestFrame();
      }, wait);
  };

  // The callbacks only filter and schedule; all DOM reads happen once per frame in `reconcile`.
  // The page-wide observer sees structure and the few attributes that add, show or hide a region: text
  // and inline styles change all over Meet all the time.
  const observer = new MutationObserver((records) => {
    const current = region;
    if (current?.isConnected) {
      if (records.some((record) => current.contains(record.target))) requestFrame();
    } else if (records.some(mayAddCaptionRegion)) {
      requestFrame();
    } else {
      requestSearch();
    }
  });
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [...WATCHED_ATTRIBUTES],
  });
  requestFrame();

  return () => {
    stopped = true;
    observer.disconnect();
    regionObserver.disconnect();
    watched = null;
    cancelFrame?.();
    cancelGrace?.();
    cancelSearch?.();
    cancelFrame = cancelGrace = cancelSearch = null;
    blocks = [];
    region = null;
  };
}

/** A record that adds a caption region, or shows/labels one, so captions just turned on. */
function mayAddCaptionRegion(record: MutationRecord): boolean {
  if (record.type === 'attributes') return isCaptionRegion(record.target as Element);
  return record.type === 'childList' && [...record.addedNodes].some(containsCaptionRegion);
}

function isRerender(previous: TrackedBlock, block: CaptionBlock): boolean {
  if (previous.speaker !== block.speaker || !previous.text || !block.text) return false;
  const shorter = Math.min(previous.text.length, block.text.length);
  let prefix = 0;
  while (prefix < shorter && previous.text[prefix] === block.text[prefix]) prefix++;
  return prefix >= Math.ceil(shorter * RERENDER_PREFIX_RATIO);
}
