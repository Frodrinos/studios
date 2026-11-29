import type {
  AnswerEvent,
  AssistantStatus,
  Timestamp,
  TokenUsage,
} from '@/src/core/contracts';
import type { ShortcutBindings } from '@/src/core/runtime-messages';
import type { ChatGptLimitWarning } from '@/src/providers/chatgpt-usage';

/** What the Meet content script gives the overlay. */
export interface OverlayController {
  onAnswer(listener: (event: AnswerEvent) => void): () => void;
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
  model?: string;
  fallback?: boolean;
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
