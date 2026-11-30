/**
 * Opt-in pipeline trace for live debugging on the Meet page: `localStorage.suflyorDebug = '1'`, then
 * reload. Meet's own scripts and other extensions can read the page console and localStorage, so a
 * production build never logs what people said or who said it: caption and question text become
 * their length, and display names are left out. Dev builds (`pnpm dev`) log them verbatim.
 */
import type { AnswerEvent } from '@/src/core/contracts';

export interface PipelineTrace {
  readonly enabled: boolean;
  log(label: string, data?: unknown): void;
  /** Caption or question text: verbatim in development, else only its length. */
  text(value: string): string;
  /** A display name: verbatim in development, else left out. */
  name(value: string): string | undefined;
  /** An answer event with the question text and speaker redacted in production. */
  answer(event: AnswerEvent): unknown;
}

export interface PipelineTraceOptions {
  enabled: boolean;
  log?: (...args: unknown[]) => void;
}

export function createPipelineTrace({ enabled, log }: PipelineTraceOptions): PipelineTrace {
  // eslint-disable-next-line no-console -- opt-in debug trace
  const write = log ?? ((...args: unknown[]) => console.info(...args));
  const text = (value: string) => (import.meta.env.DEV ? value : `‹${value.length} chars›`);
  return {
    enabled,
    log(label, data) {
      if (!enabled) return;
      if (data === undefined) write('[Studios]', label);
      else write('[Studios]', label, data);
    },
    text,
    name: (value) => (import.meta.env.DEV ? value : undefined),
    answer(event) {
      if (import.meta.env.DEV || event.type !== 'start') return event;
      const { question, ...rest } = event;
      return {
        ...rest,
        question: { utteranceId: question.utteranceId, question: text(question.question), confidence: question.confidence, speculative: question.speculative },
      };
    },
  };
}

/** Reads the opt-in flag from the Meet page's localStorage. */
export function readDebugFlag(): boolean {
  try {
    return globalThis.localStorage?.getItem('suflyorDebug') === '1';
  } catch {
    return false;
  }
}
