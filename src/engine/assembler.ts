import type { CaptionEvent, CaptionSegment, Timestamp, Utterance, UtteranceAssembler } from '@/src/core/contracts';
import { SENTENCE_END_WORD } from './caption-sentences';
import { systemClock, type EngineClock } from './clock';

export const DEFAULT_PAUSE_MS = 1200;
const DEFAULT_DEDUPE_WINDOW_MS = 5000;
const DEFAULT_MAX_UTTERANCES = 200;
const DEFAULT_MAX_TRANSCRIPT_WINDOW_MS = 15 * 60 * 1000;

const MAX_HEAD_WORDS = 700;
// A single Meet block can grow for minutes without a silence or speaker change. Past the soft limit an
// utterance ends at its last sentence end and the rest starts the next one; with no sentence end in it,
// it is cut at the current word past the hard limit.
export const MAX_UTTERANCE_MS = 15_000;
export const HARD_MAX_UTTERANCE_MS = 25_000;
const LATE_REWRITE_MAX_ADDED = 2;

export interface UtteranceAssemblerOptions {
  /** Silence duration before an active utterance becomes `final`. Default 1200 ms. */
  pauseMs?: number;
  /** Window for suppressing duplicate speaker + text blocks after region re-renders. Default 5000 ms. */
  dedupeWindowMs?: number;
  maxUtterances?: number;
  maxTranscriptWindowMs?: number;
  idPrefix?: string;
  clock?: EngineClock;
}

interface TrackedSegment {
  id: string;
  speaker: string;
  isSelf: boolean;
  /** Words dropped from the head when Meet trimmed a long caption block. */
  trimmedHead: string[];
  /** Latest raw snapshot words reported by the adapter for this block. */
  lastRaw: string[];
  /** Full merged words committed into finalized utterances so far. */
  committed: string[];
  /** Word offset into `[...trimmedHead, ...lastRaw]` where `utterance` starts. */
  offset: number;
  utterance: Utterance | null;
  finalizedBy: 'pause' | 'duration' | 'speaker-change' | 'removed' | 'dedupe' | null;
  cancelPause: (() => void) | null;
}

interface RecentEntry {
  speakerKey: string;
  textKey: string;
  at: Timestamp;
  segmentId: string;
}

/**
 * Turns raw Meet `CaptionEvent` snapshots into deduplicated, speaker-segmented `Utterance`s
 * with pause/speaker-change/removal finalization and overlap-based head-trim recovery.
 */
export function createUtteranceAssembler(options: UtteranceAssemblerOptions = {}): UtteranceAssembler {
  const clock = options.clock ?? systemClock;
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS;
  const dedupeWindowMs = options.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS;
  const maxUtterances = options.maxUtterances ?? DEFAULT_MAX_UTTERANCES;
  const maxWindowMs = options.maxTranscriptWindowMs ?? DEFAULT_MAX_TRANSCRIPT_WINDOW_MS;
  const idPrefix = options.idPrefix ?? 'utt';

  const listeners = new Set<(utterance: Utterance) => void>();
  const segments = new Map<string, TrackedSegment>();
  const history: Utterance[] = [];
  const recent: RecentEntry[] = [];
  let nextId = 1;
  let disposed = false;

  const emit = (utterance: Utterance) => {
    const snapshot: Utterance = { ...utterance };
    for (const listener of [...listeners]) {
      try {
        listener(snapshot);
      } catch (error) {
        console.error('[Studios] utterance listener failed', error);
      }
    }
  };

  const fullWordsOf = (seg: TrackedSegment): string[] => [...seg.trimmedHead, ...seg.lastRaw];
  const pruneRecent = (now: Timestamp) => {
    while (recent.length > 0 && recent[0]!.at < now - dedupeWindowMs) recent.shift();
  };

  /** Records both full text and visible DOM tail so head-trimmed re-renders also dedupe. */
  const recordRecent = (seg: TrackedSegment, at: Timestamp) => {
    const speakerKey = normKey(seg.speaker);
    const push = (text: string) => {
      const textKey = normKey(text);
      if (textKey) recent.push({ speakerKey, textKey, at, segmentId: seg.id });
    };
    push(seg.utterance ? seg.utterance.text : seg.committed.join(' '));
    if (seg.trimmedHead.length > 0 && seg.lastRaw.length > 0) push(seg.lastRaw.join(' '));
    pruneRecent(at);
  };

  const isDuplicate = (segment: CaptionSegment, text: string, now: Timestamp): boolean => {
    if (dedupeWindowMs <= 0) return false;
    pruneRecent(now);
    const speakerKey = normKey(segment.speaker);
    const textKey = normKey(text);
    return recent.some(
      (e) => e.segmentId !== segment.id && e.speakerKey === speakerKey && e.textKey === textKey && now - e.at <= dedupeWindowMs,
    );
  };

  const pruneHistory = (now: Timestamp) => {
    const active = new Set<string>();
    for (const seg of segments.values()) if (seg.utterance && !seg.utterance.final) active.add(seg.utterance.id);
    const cutoff = now - maxWindowMs;
    for (let i = 0; i < history.length; ) {
      const item = history[i]!;
      if ((history.length > maxUtterances || item.updatedAt < cutoff) && !active.has(item.id)) history.splice(i, 1);
      else i++;
    }
  };

  const finalize = (seg: TrackedSegment, reason: 'pause' | 'duration' | 'speaker-change' | 'removed', at: Timestamp) => {
    seg.cancelPause?.();
    seg.cancelPause = null;
    if (!seg.utterance || seg.utterance.final) return;
    seg.utterance.final = true;
    seg.finalizedBy = reason;
    seg.committed = fullWordsOf(seg);
    recordRecent(seg, at);
    emit(seg.utterance);
  };

  const finalizeOthers = (exceptId: string, at: Timestamp) => {
    for (const other of segments.values()) {
      if (other.id !== exceptId && other.utterance && !other.utterance.final) finalize(other, 'speaker-change', at);
    }
  };

  const schedulePause = (seg: TrackedSegment) => {
    seg.cancelPause?.();
    seg.cancelPause = clock.timeout(() => {
      seg.cancelPause = null;
      if (!disposed) finalize(seg, 'pause', clock.now());
    }, pauseMs);
  };

  const startUtterance = (seg: TrackedSegment, text: string, startedAt: Timestamp, updatedAt: Timestamp) => {
    const utterance: Utterance = {
      id: `${idPrefix}-${nextId++}`, speaker: seg.speaker, isSelf: seg.isSelf, text, startedAt, updatedAt, final: false,
    };
    seg.utterance = utterance;
    seg.finalizedBy = null;
    history.push(utterance);
    pruneHistory(updatedAt);
    recordRecent(seg, updatedAt);
    schedulePause(seg);
    emit(utterance);
  };

  /**
   * Ends the active utterance after its first `cut` words (a sentence end). The other words start the
   * next utterance, timed by their share of the words: Meet gives no per-word times.
   */
  const splitAtSentence = (seg: TrackedSegment, words: string[], cut: number, updatedAt: Timestamp, now: Timestamp) => {
    const utterance = seg.utterance!;
    seg.cancelPause?.();
    seg.cancelPause = null;
    utterance.text = words.slice(0, cut).join(' ');
    utterance.updatedAt = updatedAt;
    utterance.final = true;
    seg.finalizedBy = 'duration';
    seg.committed = fullWordsOf(seg).slice(0, seg.offset + cut);
    recordRecent(seg, now);
    emit(utterance);
    if (cut >= words.length) return;
    seg.offset += cut;
    const restStartedAt = utterance.startedAt + Math.round(((updatedAt - utterance.startedAt) * cut) / words.length);
    startUtterance(seg, words.slice(cut).join(' '), restStartedAt, updatedAt);
  };

  const handleSegment = (segment: CaptionSegment) => {
    const normalized = cleanText(segment.text);
    if (!normalized) return;
    const now = Math.max(clock.now(), segment.updatedAt);
    const nextWords = normalized.split(' ');
    const existing = segments.get(segment.id);

    if (!existing) {
      const dup = isDuplicate(segment, normalized, now);
      const tracked: TrackedSegment = {
        id: segment.id, speaker: segment.speaker, isSelf: segment.isSelf, trimmedHead: [], lastRaw: nextWords,
        committed: dup ? nextWords : [], offset: dup ? nextWords.length : 0, utterance: null,
        finalizedBy: dup ? 'dedupe' : null, cancelPause: null,
      };
      segments.set(segment.id, tracked);
      if (dup) return;
      finalizeOthers(segment.id, now);
      startUtterance(tracked, normalized, segment.startedAt, segment.updatedAt);
      return;
    }

    if (existing.utterance && !existing.utterance.final && segment.updatedAt - existing.utterance.updatedAt >= pauseMs) {
      finalize(existing, 'pause', now);
    }
    if (normalized === existing.lastRaw.join(' ')) return;
    const shift = findHeadTrimShift(existing.lastRaw.map(normToken), nextWords.map(normToken));
    if (shift > 0) existing.trimmedHead.push(...existing.lastRaw.slice(0, shift));
    existing.lastRaw = nextWords;

    if (existing.trimmedHead.length > MAX_HEAD_WORDS) {
      const drop = Math.min(existing.trimmedHead.length - MAX_HEAD_WORDS, existing.committed.length || existing.trimmedHead.length - MAX_HEAD_WORDS);
      existing.trimmedHead.splice(0, drop);
      if (existing.committed.length > 0) existing.committed = existing.committed.slice(drop);
      existing.offset = Math.max(0, existing.offset - drop);
    }

    const fullWords = fullWordsOf(existing);
    const prefix = committedBoundary(existing.committed, fullWords);
    if (existing.utterance && !existing.utterance.final) {
      existing.offset = prefix;
      existing.committed = fullWords.slice(0, prefix);
      const words = fullWords.slice(existing.offset);
      const nextText = words.join(' ');
      if (!nextText || nextText === existing.utterance.text) return;
      const age = segment.updatedAt - existing.utterance.startedAt;
      const cut = age >= MAX_UTTERANCE_MS ? lastSentenceEnd(words) : 0;
      if (cut > 0) return splitAtSentence(existing, words, cut, segment.updatedAt, now);
      existing.utterance.text = nextText;
      existing.utterance.updatedAt = segment.updatedAt;
      recordRecent(existing, now);
      emit(existing.utterance);
      if (age >= HARD_MAX_UTTERANCE_MS) finalize(existing, 'duration', now);
      else schedulePause(existing);
      return;
    }

    const added = fullWords.slice(prefix);
    const otherActive = [...segments.values()].some((o) => o.id !== existing.id && o.utterance && !o.utterance.final);
    if (added.length === 0 || (existing.finalizedBy === 'speaker-change' && otherActive && added.length <= LATE_REWRITE_MAX_ADDED)) {
      if (existing.utterance) {
        const updated = fullWords.slice(existing.offset).join(' ');
        if (updated) existing.utterance.text = updated;
        recordRecent(existing, now);
      }
      existing.committed = fullWords;
      return;
    }

    finalizeOthers(existing.id, now);
    existing.committed = fullWords.slice(0, prefix);
    existing.offset = prefix;
    startUtterance(existing, added.join(' '), segment.updatedAt, segment.updatedAt);
  };

  const handleRemoved = (segmentId: string, at: Timestamp) => {
    const tracked = segments.get(segmentId);
    if (!tracked) return;
    finalize(tracked, 'removed', at);
    recordRecent(tracked, at);
    segments.delete(segmentId);
  };

  return {
    push(event: CaptionEvent) {
      if (disposed) return;
      if (event.type === 'segment') handleSegment(event.segment);
      else if (event.type === 'segment-removed') handleRemoved(event.segmentId, event.at);
      else if (event.status === 'off') for (const id of [...segments.keys()]) handleRemoved(id, event.at);
    },
    onUtterance(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    transcript(windowMs: number): Utterance[] {
      if (windowMs <= 0) return [];
      const cutoff = clock.now() - windowMs;
      return history.filter((u) => u.updatedAt >= cutoff).map((u) => ({ ...u }));
    },
    dispose() {
      disposed = true;
      for (const seg of segments.values()) seg.cancelPause?.();
      segments.clear();
      listeners.clear();
      recent.length = 0;
    },
  };
}

const cleanText = (text: string): string => text.trim().replace(/\s+/g, ' ');
const normKey = (text: string): string => cleanText(text).toLowerCase();
const normToken = (word: string): string =>
  word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || word.toLowerCase();

/** How many leading words end with the last sentence end, or 0 when no word ends a sentence. */
function lastSentenceEnd(words: string[]): number {
  for (let i = words.length; i > 0; i--) if (SENTENCE_END_WORD.test(words[i - 1]!)) return i;
  return 0;
}

function committedBoundary(a: string[], b: string[]): number {
  let i = 0;
  while (i < a.length && i < b.length && normToken(a[i]!) === normToken(b[i]!)) i++;
  if (i === a.length || i === b.length) return i;
  // A correction inside committed speech can shift the start of the current phrase.
  // Match the last few committed words near their old position before reopening speech.
  const anchor = a.slice(-Math.min(3, a.length - i)).map(normToken);
  if (anchor.length >= 2) {
    let best = -1;
    for (let end = i + anchor.length; end <= b.length; end++) {
      if (anchor.every((word, index) => word === normToken(b[end - anchor.length + index]!))
          && (best < 0 || Math.abs(end - a.length) < Math.abs(best - a.length))) best = end;
    }
    if (best >= 0) return best;
  }
  return i;
}

/** Returns how many leading words Meet trimmed from `prevNorm`, or `0` for normal growth / tail rewrites. */
function findHeadTrimShift(prevNorm: string[], nextNorm: string[]): number {
  let prefix = 0;
  while (prefix < prevNorm.length && prefix < nextNorm.length && prevNorm[prefix] === nextNorm[prefix]) prefix++;
  if (prefix > 0 && prefix >= prevNorm.length - 3) return 0;

  let bestShift = 0;
  let bestOverlap = 0;
  let bestRemaining = Infinity;
  for (let shift = 1; shift < prevNorm.length; shift++) {
    let overlap = 0;
    while (shift + overlap < prevNorm.length && overlap < nextNorm.length && prevNorm[shift + overlap] === nextNorm[overlap]) {
      overlap++;
    }
    if (overlap === 0 || overlap <= prefix) continue;
    const remaining = prevNorm.length - (shift + overlap);
    const valid =
      (remaining === 0 && (overlap >= 2 || (overlap === 1 && prevNorm.length >= 3 && prevNorm[shift]!.length >= 3))) ||
      (remaining > 0 && remaining <= 2 && overlap >= 3);
    if (valid && (overlap > bestOverlap || (overlap === bestOverlap && remaining < bestRemaining))) {
      bestShift = shift;
      bestOverlap = overlap;
      bestRemaining = remaining;
    }
  }
  return bestShift;
}
