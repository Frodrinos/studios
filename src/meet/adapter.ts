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

/**
 * How one meeting platform's caption markup is found and read. The observer below is shared: it
 * tracks blocks, keeps segment ids stable and reports captions on or off the same way for every platform.
 */
export interface CaptionDom {
  /** The visible caption region under `root`, or null when captions are off. */
  findCaptionRegion(root: ParentNode): Element | null;
  /** The element is a caption region (hidden or not): an attribute change on it may turn captions on. */
  isCaptionRegion(element: Element): boolean;
  /** The added node is or contains a caption region. */
  containsCaptionRegion(node: Node): boolean;
  /** The region is hidden by its own attributes. */
  isHidden(element: Element): boolean;
  /** Caption blocks in on-screen order. */
  readCaptionBlocks(region: Element): CaptionBlock[];
  /** Whether a block's speaker is the local user. */
  isLocalCaptionSpeaker(speaker: string, region: Element | null, localUserName?: string): boolean;
  /** The local user's display name. Callers must never log it. */
  readLocalUserName(root: ParentNode): string | undefined;
  /** Attributes watched on the whole page: changes that may add, show or hide a region. */
  watchedAttributes: readonly string[];
  /** Attributes watched on the region alone. */
  regionWatchedAttributes: readonly string[];
}

export const meetCaptionDom: CaptionDom = {
  findCaptionRegion,
  isCaptionRegion,
  containsCaptionRegion,
  isHidden,
  readCaptionBlocks,
  isLocalCaptionSpeaker,
  readLocalUserName,
  watchedAttributes: WATCHED_ATTRIBUTES,
  regionWatchedAttributes: REGION_WATCHED_ATTRIBUTES,
};

/** Time and scheduling, injectable so tests can run on a virtual clock. */
export interface AdapterScheduler {
  now(): Timestamp;
  /** Runs `callback` once, on the next animation frame when possible. Returns a cancel function. */
  frame(callback: () => void): () => void;
  /** Runs `callback` once after `ms`. Returns a cancel function. */
  timeout(callback: () => void, ms: number): () => void;
}

export interface CaptionAdapterOptions {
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
export function createMeetAdapter(root: ParentNode = document, options: CaptionAdapterOptions = {}): MeetingAdapter {
  return createCaptionAdapter(meetCaptionDom, root, { ...options, idPrefix: options.idPrefix ?? randomPrefix('meet') });
}

function randomPrefix(platform: string): string {
  return `${platform}-${Math.random().toString(36).slice(2, 8)}`;
}

/** A `MeetingAdapter` that observes captions under `root` through one platform's `CaptionDom`. */
export function createCaptionAdapter(
  dom: CaptionDom,
  root: ParentNode = document,
  options: CaptionAdapterOptions = {},
): MeetingAdapter {
  const scheduler = options.scheduler ?? browserScheduler;
  let name: { value: string | undefined; at: Timestamp } | undefined;
  // Read lazily and reused for a few seconds: the detector asks on every caption update.
  // A name seen once is kept when the self tile later leaves the page.
  const localUserName = () => {
    const now = scheduler.now();
    if (!name || now - name.at >= LOCAL_NAME_REFRESH_MS) {
      name = { value: dom.readLocalUserName(root) ?? name?.value, at: now };
    }
    return name.value;
  };
  const leftovers = createLeftovers();
  return {
    start: (onEvent) => observeCaptions(dom, root, options, onEvent, localUserName, leftovers),
    endCall() {
      const region = dom.findCaptionRegion(root);
      leftovers.endCall(region ? dom.readCaptionBlocks(region) : []);
      name = undefined;
    },
    localUserName,
  };
}

/** Tells captions of an earlier call that stayed on the page from those of the current one. */
function createLeftovers() {
  let call = 0;
  /** Every block as last read, and the call it belongs to. Covers blocks hidden while the call changed. */
  const seen = new WeakMap<Element, { block: CaptionBlock; call: number }>();
  let visible: CaptionBlock[] = [];
  const read = (block: CaptionBlock): boolean => {
    const last = seen.get(block.element);
    const isLeftover = last
      ? last.call < call && isRerender(last.block, block)
      // The page may redraw a leftover as a new element.
      : visible.some((old) => !old.element.isConnected && isRerender(old, block));
    seen.set(block.element, { block, call: isLeftover ? call - 1 : call });
    return isLeftover;
  };
  return {
    endCall(blocks: CaptionBlock[]) {
      blocks.forEach(read);
      call++;
      visible = blocks;
    },
    /** The blocks of the current call. */
    drop(blocks: CaptionBlock[]): CaptionBlock[] {
      const old = blocks.filter(read);
      visible = old;
      return old.length > 0 ? blocks.filter((block) => !old.includes(block)) : blocks;
    },
    /** The caption region is gone: what appears next is new speech, even when it repeats an old phrase. */
    regionGone() {
      visible = [];
    },
  };
}

function observeCaptions(
  dom: CaptionDom,
  root: ParentNode,
  options: CaptionAdapterOptions,
  onEvent: (event: CaptionEvent) => void,
  localUserName: () => string | undefined,
  leftovers: ReturnType<typeof createLeftovers>,
): () => void {
  const scheduler = options.scheduler ?? browserScheduler;
  const graceMs = options.regionGraceMs ?? REGION_GRACE_MS;
  const idPrefix = options.idPrefix ?? randomPrefix('captions');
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
        attributeFilter: [...dom.regionWatchedAttributes],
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
    // This runs on every spoken word over all blocks of the call, so look elements up instead of scanning.
    const byElement = new Map(blocks.map((t) => [t.element, t]));
    for (const block of current) {
      const tracked = byElement.get(block.element);
      if (tracked?.speaker === block.speaker) claim(block, tracked);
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
        isSelf: dom.isLocalCaptionSpeaker(block.speaker, region, localUserName()),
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
    leftovers.regionGone();
    setStatus('off', now);
  };

  const reconcile = () => {
    cancelFrame?.();
    cancelSearch?.();
    cancelFrame = cancelSearch = null;
    if (stopped) return;
    const now = scheduler.now();
    if (!region || !region.isConnected || dom.isHidden(region)) {
      lastSearchAt = now;
      region = dom.findCaptionRegion(root);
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
    sync(leftovers.drop(dom.readCaptionBlocks(region)), now);
  };

  const requestFrame = () => {
    if (!cancelFrame && !stopped) cancelFrame = scheduler.frame(reconcile);
  };

  // Meeting pages add and remove nodes all the time. Without a region, a full-document search per frame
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
  // and inline styles change all over the page all the time.
  const observer = new MutationObserver((records) => {
    const current = region;
    if (current?.isConnected) {
      if (records.some((record) => current.contains(record.target))) requestFrame();
    } else if (records.some((record) => mayAddCaptionRegion(dom, record))) {
      requestFrame();
    } else {
      requestSearch();
    }
  });
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [...dom.watchedAttributes],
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
function mayAddCaptionRegion(dom: CaptionDom, record: MutationRecord): boolean {
  if (record.type === 'attributes') return dom.isCaptionRegion(record.target as Element);
  return record.type === 'childList' && [...record.addedNodes].some((node) => dom.containsCaptionRegion(node));
}

function isRerender(previous: Pick<TrackedBlock, 'speaker' | 'text'>, block: CaptionBlock): boolean {
  if (previous.speaker !== block.speaker || !previous.text || !block.text) return false;
  const shorter = Math.min(previous.text.length, block.text.length);
  let prefix = 0;
  while (prefix < shorter && previous.text[prefix] === block.text[prefix]) prefix++;
  return prefix >= Math.ceil(shorter * RERENDER_PREFIX_RATIO);
}
