import type {
  AnswerEvent,
  AssistantStatus,
  OverlaySettings,
  ProviderError,
  ProviderId,
  QuestionCandidate,
} from '@/src/core/contracts';
import type { AnswerRecord, OverlayViewMode } from './types';

export const MAX_HISTORY = 5;
const OVERLAY_MIN_WIDTH = 280;
const OVERLAY_MIN_HEIGHT = 180;
const OVERLAY_MAX_WIDTH = 720;
const OVERLAY_MAX_HEIGHT = 680;
export const OVERLAY_VIEWPORT_MARGIN = 8;
export const OVERLAY_MIN_OPACITY = 0.3;
export const OVERLAY_MAX_OPACITY = 1;
export const OVERLAY_MIN_FONT_SIZE = 12;
export const OVERLAY_MAX_FONT_SIZE = 22;

type AnswerPhase = 'idle' | 'thinking' | 'streaming' | 'answered' | 'error';

interface ActiveDraft {
  id: string;
  question: QuestionCandidate;
  text: string;
  startedAt: number;
  provider?: ProviderId;
  model?: string;
  fallback?: boolean | 'window';
  screen?: boolean;
  contextSourceCount?: number;
}

export interface OverlayState {
  status: AssistantStatus;
  phase: AnswerPhase;
  draft: ActiveDraft | null;
  error: ProviderError | null;
  /** The answer `error` belongs to, so "Retry" asks that question again. */
  failedAnswerId?: string;
  /** Answer history, newest first (at most MAX_HISTORY). */
  history: AnswerRecord[];
  /** Selected index into `history` when browsing older entries, or null for live view. */
  historyIndex: number | null;
}

export type OverlayAction =
  | { type: 'answer'; event: AnswerEvent }
  | { type: 'status'; status: AssistantStatus }
  | { type: 'new-call' }
  | { type: 'history-step'; delta: -1 | 1 }
  | { type: 'history-live' };

export function createInitialState(status: AssistantStatus): OverlayState {
  return {
    status,
    phase: 'idle',
    draft: null,
    error: null,
    history: [],
    historyIndex: null,
  };
}

function restoreIdleOrLatest(state: OverlayState): OverlayState {
  return {
    ...state,
    phase: state.history.length > 0 ? 'answered' : 'idle',
    draft: null,
    error: null,
  };
}

/** An answer in flight or an error is on screen and not in `history`. */
function liveIsBeyondHistory(state: OverlayState): boolean {
  return state.phase !== 'idle' && state.phase !== 'answered';
}

/** Where the shown answer is among all of them, 1 being the newest. */
export function historyPosition(state: OverlayState): { position: number; total: number } {
  const extra = liveIsBeyondHistory(state) ? 1 : 0;
  return {
    position: state.historyIndex === null ? 1 : state.historyIndex + extra + 1,
    total: state.history.length + extra,
  };
}

function pushHistory(history: AnswerRecord[], record: AnswerRecord): AnswerRecord[] {
  const withoutDup = history.filter((item) => item.id !== record.id);
  return [record, ...withoutDup].slice(0, MAX_HISTORY);
}

function draftRecord(
  draft: ActiveDraft,
  at: number,
  model = draft.model,
  fallback = draft.fallback,
  contextSourceCount = draft.contextSourceCount,
): AnswerRecord {
  return {
    id: draft.id,
    question: draft.question.question,
    speaker: draft.question.speaker,
    text: draft.text,
    at,
    ...(draft.provider !== undefined ? { provider: draft.provider } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(fallback !== undefined ? { fallback } : {}),
    ...(draft.screen ? { screen: true } : {}),
    ...(contextSourceCount && contextSourceCount > 0 ? { contextSourceCount } : {}),
  };
}

export function overlayReducer(state: OverlayState, action: OverlayAction): OverlayState {
  if (action.type === 'status') {
    return { ...state, status: action.status };
  }

  if (action.type === 'new-call') {
    return createInitialState(state.status);
  }

  if (action.type === 'history-live') {
    return { ...state, historyIndex: null };
  }

  if (action.type === 'history-step') {
    // The live view is the newest answer, or one step newer while an answer is in flight or failed.
    const liveIndex = liveIsBeyondHistory(state) ? -1 : 0;
    const nextIndex = (state.historyIndex ?? liveIndex) + action.delta;
    if (nextIndex < liveIndex || nextIndex >= state.history.length) return state;
    return { ...state, historyIndex: nextIndex === liveIndex ? null : nextIndex };
  }

  const { event } = action;
  // An early answer that already finished can still be withdrawn: mark its history entry.
  if (event.type === 'withdrawn' && state.draft?.id !== event.answerId) {
    if (!state.history.some((item) => item.id === event.answerId)) return state;
    return {
      ...state,
      history: state.history.map((item) => (item.id === event.answerId ? { ...item, withdrawn: true } : item)),
    };
  }
  switch (event.type) {
    case 'start':
      return {
        ...state,
        phase: 'thinking',
        draft: {
          id: event.answerId,
          question: event.question,
          text: '',
          startedAt: event.at,
          ...(state.status.provider ? { provider: state.status.provider.id, model: state.status.provider.model } : {}),
          ...(event.screen ? { screen: true } : {}),
        },
        error: null,
        historyIndex: null,
      };

    case 'delta': {
      if (!state.draft || state.draft.id !== event.answerId) return state;
      const model = event.model ?? state.draft.model;
      const fallback = event.fallback ?? state.draft.fallback;
      const contextSourceCount = event.contextSourceCount ?? state.draft.contextSourceCount;
      return {
        ...state,
        phase: 'streaming',
        draft: {
          ...state.draft,
          text: state.draft.text + event.text,
          ...(model !== undefined ? { model } : {}),
          ...(fallback !== undefined ? { fallback } : {}),
          ...(contextSourceCount && contextSourceCount > 0 ? { contextSourceCount } : {}),
        },
      };
    }

    case 'done': {
      if (!state.draft || state.draft.id !== event.answerId) return state;
      const text = state.draft.text.trim();
      if (!text) return restoreIdleOrLatest(state);
      const record: AnswerRecord = {
        ...draftRecord(
          state.draft,
          event.at,
          event.model ?? state.draft.model,
          event.fallback ?? state.draft.fallback,
          event.contextSourceCount ?? state.draft.contextSourceCount,
        ),
        usage: event.usage,
        ...(event.firstTokenMs !== undefined ? { firstTokenMs: event.firstTokenMs } : {}),
      };
      return {
        ...state,
        phase: 'answered',
        draft: null,
        error: null,
        history: pushHistory(state.history, record),
        historyIndex: null,
      };
    }

    case 'skipped': {
      if (!state.draft || state.draft.id !== event.answerId) return state;
      return restoreIdleOrLatest(state);
    }

    case 'withdrawn':
    case 'cancelled': {
      if (!state.draft || state.draft.id !== event.answerId) return state;
      if (event.type === 'withdrawn' || state.draft.text.trim()) {
        const interrupted = event.type === 'cancelled' && event.reason === 'superseded';
        const record: AnswerRecord = {
          ...draftRecord(state.draft, state.draft.startedAt),
          ...(event.type === 'withdrawn' ? { withdrawn: true } : {}),
          ...(interrupted ? { interrupted: true } : {}),
        };
        return {
          ...state,
          phase: 'answered',
          draft: null,
          error: null,
          history: pushHistory(state.history, record),
          historyIndex: null,
        };
      }
      return restoreIdleOrLatest(state);
    }

    case 'error': {
      // An error without a draft in flight (e.g. a failed manual request) still shows.
      if (state.draft && state.draft.id !== event.answerId) return state;
      return {
        ...state,
        phase: 'error',
        draft: null,
        error: event.error,
        failedAnswerId: event.answerId,
        historyIndex: null,
      };
    }
  }
}

export function deriveViewMode(state: OverlayState): OverlayViewMode {
  if (state.historyIndex !== null && state.history[state.historyIndex]) {
    return state.history[state.historyIndex]?.withdrawn ? 'withdrawn' : 'answered';
  }
  if (state.phase === 'thinking') return 'thinking';
  if (state.phase === 'streaming') return 'streaming';
  if (state.phase === 'error' && state.error) return 'error';
  if (state.phase === 'answered' && state.history[0]) return state.history[0].withdrawn ? 'withdrawn' : 'answered';
  if (state.status.provider === null) return 'no-provider';
  if (state.status.captions === 'off') return 'captions-off';
  return 'listening';
}

export interface DisplayedAnswer {
  id: string;
  question: string;
  speaker: string;
  text: string;
  interrupted?: boolean;
  provider?: ProviderId;
  model?: string;
  fallback?: boolean | 'window';
  screen?: boolean;
  contextSourceCount?: number;
}

function displayedRecord(item: AnswerRecord): DisplayedAnswer {
  return {
    id: item.id,
    question: item.question,
    speaker: item.speaker,
    text: item.text,
    ...(item.interrupted ? { interrupted: true } : {}),
    ...(item.provider !== undefined ? { provider: item.provider } : {}),
    ...(item.model !== undefined ? { model: item.model } : {}),
    ...(item.fallback !== undefined ? { fallback: item.fallback } : {}),
    ...(item.screen ? { screen: true } : {}),
    ...(item.contextSourceCount && item.contextSourceCount > 0
      ? { contextSourceCount: item.contextSourceCount }
      : {}),
  };
}

export function getDisplayedAnswer(state: OverlayState): DisplayedAnswer | null {
  if (state.historyIndex !== null) {
    const item = state.history[state.historyIndex];
    return item ? displayedRecord(item) : null;
  }
  if (state.draft) return displayedRecord(draftRecord(state.draft, state.draft.startedAt));
  if (state.phase === 'answered' && state.history[0]) return displayedRecord(state.history[0]);
  return null;
}

export function isErrorActionSettings(error: ProviderError): boolean {
  if (error.reason === 'image-rejected') return false;
  return error.code === 'auth' || error.code === 'quota' || error.code === 'bad-request';
}

export function clampNumber(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(Math.max(value, min), max);
}

/** Keeps the overlay inside the viewport, shrinking it on narrow screens. */
export function clampOverlayRect(
  overlay: OverlaySettings,
  viewportWidth: number,
  viewportHeight: number,
): OverlaySettings {
  const vw = Math.max(1, Math.floor(viewportWidth));
  const vh = Math.max(1, Math.floor(viewportHeight));
  const marginX = vw >= OVERLAY_VIEWPORT_MARGIN * 2 + 120 ? OVERLAY_VIEWPORT_MARGIN : Math.min(OVERLAY_VIEWPORT_MARGIN, Math.floor(vw * 0.03));
  const marginY = vh >= OVERLAY_VIEWPORT_MARGIN * 2 + 100 ? OVERLAY_VIEWPORT_MARGIN : Math.min(OVERLAY_VIEWPORT_MARGIN, Math.floor(vh * 0.03));
  const maxWidth = Math.max(1, Math.min(OVERLAY_MAX_WIDTH, vw - marginX * 2));
  const maxHeight = Math.max(1, Math.min(OVERLAY_MAX_HEIGHT, vh - marginY * 2));

  const width = Math.round(clampNumber(overlay.width, Math.min(OVERLAY_MIN_WIDTH, maxWidth), maxWidth));
  const height = Math.round(clampNumber(overlay.height, Math.min(OVERLAY_MIN_HEIGHT, maxHeight), maxHeight));
  const maxX = Math.max(marginX, vw - width - marginX);
  const maxY = Math.max(marginY, vh - height - marginY);
  const x = Math.round(clampNumber(overlay.x, marginX, maxX));
  const y = Math.round(clampNumber(overlay.y, marginY, maxY));
  const opacity = Number(clampNumber(overlay.opacity, OVERLAY_MIN_OPACITY, OVERLAY_MAX_OPACITY).toFixed(2));
  const fontSize = Math.round(clampNumber(overlay.fontSize, OVERLAY_MIN_FONT_SIZE, OVERLAY_MAX_FONT_SIZE));

  return { ...overlay, x, y, width, height, opacity, fontSize };
}
