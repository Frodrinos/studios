import type {
  AnswerEvent,
  AssistantStatus,
  ProviderId,
  Timestamp,
  TokenUsage,
} from '@/src/core/contracts';
import type { ShortcutBindings } from '@/src/core/runtime-messages';
import type { ScreenNotice } from '@/src/content/screen-question';
import type { ChatGptLimitWarning } from '@/src/providers/chatgpt-usage';

/** What the Meet content script gives the overlay. */
export interface OverlayController {
  onAnswer(listener: (event: AnswerEvent) => void): () => void;
  /** The page moved to another call: every answer shown so far belongs to the previous one. */
  onNewCall(listener: () => void): () => void;
  getStatus(): AssistantStatus;
  onStatus(listener: (status: AssistantStatus) => void): () => void;
  answerLatest(): void;
  /** Asks a failed answer's question again (`AnswerOrchestrator.retry`). */
  retry(answerId: string): void;
  cancel(): void;
  /** Opens the toolbar popup on Settings. Resolves false when Chrome refuses `action.openPopup`. */
  openSettings(): Promise<boolean>;
  /** The ChatGPT plan's low-limit warning; it carries no account data. */
  getLimitWarning(): ChatGptLimitWarning | null;
  onLimitWarning(listener: (warning: ChatGptLimitWarning | null) => void): () => void;
  /** Whether any caption phrase was heard in this call yet. */
  hasUtterance(): boolean;
  onHasUtterance(listener: (hasUtterance: boolean) => void): () => void;
  getShortcuts(): Promise<ShortcutBindings>;
  /** Asks about a screenshot of the meeting tab (the screen question; the shortcut does the same). */
  screenQuestion(): void;
  /** The user's answer to the one-time "a screenshot will be sent" confirmation. */
  confirmScreenQuestion(send: boolean): void;
  getScreenNotice(): ScreenNotice | null;
  onScreenNotice(listener: (notice: ScreenNotice | null) => void): () => void;
}

export interface AnswerRecord {
  id: string;
  question: string;
  speaker: string;
  text: string;
  at: Timestamp;
  usage?: TokenUsage;
  firstTokenMs?: number;
  withdrawn?: boolean;
  interrupted?: boolean;
  provider?: ProviderId;
  model?: string;
  fallback?: boolean | 'window';
  /** Answered from a screenshot of the meeting tab (no image is kept). */
  screen?: boolean;
  /** Document titles sent with this answer (only present when document evidence was attached). */
  /** Positive count of unique context files attached to this answer (no raw filenames). */
  contextSourceCount?: number;
}

export type OverlayViewMode =
  | 'no-provider'
  | 'consent-required'
  | 'captions-off'
  | 'listening'
  | 'thinking'
  | 'streaming'
  | 'answered'
  | 'withdrawn'
  | 'error';
