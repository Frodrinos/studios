/**
 * Messages and view states exchanged between the background service worker and the standalone Tests card
 * injected on the active tab via `scripting.executeScript`.
 */
import type { AnswerLanguage } from '@/src/core/contracts';

export type TestsErrorKind = 'ocr-failed' | 'no-text-no-vision' | 'no-provider' | 'provider-error';

export interface TestsMultiItem {
  badge: string;
  text: string;
}

/** `headline`, `why`, `text` can hold Markdown and LaTeX. `copyText` is the plain answer alone: no prefix, no reason. */
export type ParsedTestsAnswer =
  | {
      kind: 'single';
      prefix: string;
      headline: string;
      why: string;
      copyText: string;
    }
  | {
      kind: 'multi';
      prefix: string;
      summary: string;
      items: TestsMultiItem[];
      why: string;
      copyText: string;
    }
  | {
      kind: 'plain-direct';
      prefix: string;
      headline: string;
      why: string;
      copyText: string;
    }
  | {
      kind: 'plain-prose';
      text: string;
      copyText: string;
    };

export type TestsCardState =
  | { kind: 'notice'; serviceName: string }
  | { kind: 'working'; phase: 'ocr' }
  | {
      kind: 'working';
      phase: 'thinking';
      modelLabel?: string;
      ocrDone: boolean;
      contextName?: string;
      contextDocCount?: number;
    }
  | { kind: 'answer'; answer: ParsedTestsAnswer; modelLabel?: string; contextSourceCount?: number }
  | { kind: 'error'; error: TestsErrorKind; message?: string; modelLabel?: string };

export interface TestsCardMeta {
  language: AnswerLanguage;
  shortcut: string;
  animations: boolean;
}

/** Background -> injected Tests card (`tabs.sendMessage`). */
export type TestsBackgroundMessage =
  | { type: 'suflyor/tests-ping' }
  | { type: 'suflyor/tests-hide' }
  | { type: 'suflyor/tests-close' }
  | { type: 'suflyor/tests-state'; state: TestsCardState; meta: TestsCardMeta };

/** Injected Tests card -> background (`runtime.sendMessage`). */
export type TestsCardAction =
  | { type: 'suflyor/tests-action'; action: 'close' }
  | { type: 'suflyor/tests-action'; action: 'notice-confirm' }
  | { type: 'suflyor/tests-action'; action: 'notice-cancel' }
  | { type: 'suflyor/tests-action'; action: 'retry' }
  | { type: 'suflyor/tests-action'; action: 'open-settings' };

export interface TestsPingResponse {
  open: boolean;
}

export interface TestsHideResponse {
  ok: boolean;
  /** True when the card was hidden and confirmed to have a 0×0 layout box after double rAF. */
  confirmed: boolean;
  /** Last visible card rect as viewport fractions, for fail-closed redaction if hiding was uncertain. */
  rect?: { x: number; y: number; width: number; height: number };
}
