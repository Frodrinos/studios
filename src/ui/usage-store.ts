import {
  emptyUsageSnapshot,
  getChatGptUsage,
  getLowLimitWarning,
  getRateLimitResetAt,
  watchChatGptUsage,
  type ChatGptRateLimit,
  type ChatGptUsageSnapshot,
} from '@/src/providers/chatgpt-usage';

export interface UsageStoreAdapter {
  get(): Promise<ChatGptUsageSnapshot>;
  watch(listener: (snapshot: ChatGptUsageSnapshot) => void): () => void;
}

export const defaultUsageStore: UsageStoreAdapter = {
  get: () => getChatGptUsage(),
  watch: (listener) => watchChatGptUsage(listener),
};

export interface ChatGptLimitDisplay {
  remainingPercent: number;
  resetRemainingMs: number;
  lowWarning: boolean;
}

/** The ChatGPT limit to show at `nowMs`, or null when the remaining share is unknown or already reset. */
export function getChatGptLimitDisplay(
  rateLimit: ChatGptRateLimit | null | undefined,
  nowMs: number,
): ChatGptLimitDisplay | null {
  if (!rateLimit || rateLimit.remainingFraction === undefined) return null;
  const resetAt = getRateLimitResetAt(rateLimit);
  if (resetAt !== undefined && nowMs >= resetAt) return null;
  return {
    remainingPercent: Math.max(0, Math.round(rateLimit.remainingFraction * 100)),
    resetRemainingMs: resetAt !== undefined ? Math.max(0, resetAt - nowMs) : 0,
    lowWarning: Boolean(getLowLimitWarning(rateLimit, nowMs)),
  };
}

export { emptyUsageSnapshot };
