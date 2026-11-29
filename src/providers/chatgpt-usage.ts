import { storage, type WxtStorageItem } from '#imports';
import type { ProviderError, TokenUsage } from '@/src/core/contracts';

interface ChatGptRequestPause {
  error: ProviderError;
  until?: number;
  backoff?: number;
}

export function chatGptRequestPauseItem(clientId: string) {
  return storage.defineItem<ChatGptRequestPause | null>(`session:chatgptRequestPause-${clientId}`, { fallback: null });
}

export function withChatGptRequestPauseLock<T>(clientId: string, run: () => Promise<T>): Promise<T> {
  return navigator.locks.request(`suflyor/chatgpt-limit:${clientId}`, run);
}

export async function clearChatGptRequestPause(clientId: string): Promise<void> {
  await withChatGptRequestPauseLock(clientId, () => chatGptRequestPauseItem(clientId).removeValue());
}

interface UsageTotals {
  answers: number;
  inputTokens: number;
  outputTokens: number;
}

export interface ChatGptRateLimit {
  remainingRequests?: number;
  limitRequests?: number;
  resetRequestsAt?: number;
  remainingTokens?: number;
  limitTokens?: number;
  resetTokensAt?: number;
  retryAfterMs?: number;
  /** Lowest remaining fraction (0..1) across requests/tokens when limit and remaining are known. */
  remainingFraction?: number;
  updatedAt: number;
}

export interface ChatGptUsageSnapshot {
  /** Local calendar day YYYY-MM-DD for daily rollup. */
  day: string;
  today: UsageTotals;
  /** Per-call (Meet tab session) totals keyed by Chrome tab ID. */
  byTab: Record<string, UsageTotals>;
  rateLimit: ChatGptRateLimit | null;
}

/** Non-sensitive rate-limit warning safe to send to the Meet content script. */
export interface ChatGptLimitWarning {
  remainingPercent: number;
  resetAt?: number;
  resetInMs?: number;
}

const LOW_LIMIT_THRESHOLD = 0.1;
const MAX_TRACKED_TABS = 12;
const RESET_GRACE_MS = 5_000;

function emptyUsageTotals(): UsageTotals {
  return { answers: 0, inputTokens: 0, outputTokens: 0 };
}

export function localDayKey(now = Date.now()): string {
  const date = new Date(now);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function emptyUsageSnapshot(now = Date.now()): ChatGptUsageSnapshot {
  return {
    day: localDayKey(now),
    today: emptyUsageTotals(),
    byTab: {},
    rateLimit: null,
  };
}

function parseNonNegativeInt(value: string | null): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

const COMPOSITE_DURATION_RE =
  /^(?:(\d+(?:\.\d+)?)d)?(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m(?!s))?(?:(\d+(?:\.\d+)?)s)?(?:(\d+(?:\.\d+)?)ms)?$/i;

export function parseResetDelayMs(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return undefined;
    // Values >= 1e9 are Unix epoch seconds; smaller values are relative seconds.
    const ms = num >= 1_000_000_000 ? num * 1000 - now : num * 1000;
    return Math.max(0, Math.round(ms));
  }

  const match = COMPOSITE_DURATION_RE.exec(trimmed);
  if (match && match.slice(1).some((part) => part !== undefined)) {
    const days = match[1] ? Number(match[1]) : 0;
    const hours = match[2] ? Number(match[2]) : 0;
    const minutes = match[3] ? Number(match[3]) : 0;
    const seconds = match[4] ? Number(match[4]) : 0;
    const millis = match[5] ? Number(match[5]) : 0;
    const total = ((days * 24 + hours) * 3600 + minutes * 60 + seconds) * 1000 + millis;
    if (Number.isFinite(total)) return Math.max(0, Math.round(total));
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, Math.round(parsedDate - now));
  }

  return undefined;
}

export function parseRateLimitHeaders(headers: Headers, now = Date.now()): ChatGptRateLimit | null {
  const remainingRequests = parseNonNegativeInt(headers.get('x-ratelimit-remaining-requests'));
  const limitRequests = parseNonNegativeInt(headers.get('x-ratelimit-limit-requests'));
  const resetRequestsDelay = parseResetDelayMs(headers.get('x-ratelimit-reset-requests'), now);

  const remainingTokens = parseNonNegativeInt(headers.get('x-ratelimit-remaining-tokens'));
  const limitTokens = parseNonNegativeInt(headers.get('x-ratelimit-limit-tokens'));
  const resetTokensDelay = parseResetDelayMs(headers.get('x-ratelimit-reset-tokens'), now);

  const retryAfterMs = parseResetDelayMs(headers.get('retry-after'), now);

  const hasAny =
    remainingRequests !== undefined ||
    limitRequests !== undefined ||
    resetRequestsDelay !== undefined ||
    remainingTokens !== undefined ||
    limitTokens !== undefined ||
    resetTokensDelay !== undefined ||
    retryAfterMs !== undefined;

  if (!hasAny) return null;

  const fractions: number[] = [];
  if (remainingRequests !== undefined && limitRequests !== undefined && limitRequests > 0) {
    fractions.push(Math.min(1, Math.max(0, remainingRequests / limitRequests)));
  }
  if (remainingTokens !== undefined && limitTokens !== undefined && limitTokens > 0) {
    fractions.push(Math.min(1, Math.max(0, remainingTokens / limitTokens)));
  }

  return {
    ...(remainingRequests !== undefined ? { remainingRequests } : {}),
    ...(limitRequests !== undefined ? { limitRequests } : {}),
    ...(resetRequestsDelay !== undefined ? { resetRequestsAt: now + resetRequestsDelay } : {}),
    ...(remainingTokens !== undefined ? { remainingTokens } : {}),
    ...(limitTokens !== undefined ? { limitTokens } : {}),
    ...(resetTokensDelay !== undefined ? { resetTokensAt: now + resetTokensDelay } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(fractions.length > 0 ? { remainingFraction: Math.min(...fractions) } : {}),
    updatedAt: now,
  };
}

export function getRateLimitResetAt(rateLimit: ChatGptRateLimit | null): number | undefined {
  if (!rateLimit) return undefined;
  const candidates = [
    rateLimit.resetRequestsAt,
    rateLimit.resetTokensAt,
    rateLimit.retryAfterMs !== undefined ? rateLimit.updatedAt + rateLimit.retryAfterMs : undefined,
  ].filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (candidates.length === 0) return undefined;
  return Math.max(...candidates);
}

export function getLowLimitWarning(
  rateLimit: ChatGptRateLimit | null,
  now = Date.now(),
): ChatGptLimitWarning | null {
  if (!rateLimit) return null;
  const resetAt = getRateLimitResetAt(rateLimit);
  if (resetAt !== undefined && now > resetAt + RESET_GRACE_MS) {
    return null;
  }

  const resetInMs = resetAt !== undefined ? Math.max(0, resetAt - now) : undefined;
  const resetFields =
    resetAt !== undefined ? { resetAt, ...(resetInMs && resetInMs > 0 ? { resetInMs } : {}) } : {};

  if (rateLimit.remainingFraction !== undefined) {
    if (rateLimit.remainingFraction < LOW_LIMIT_THRESHOLD) {
      return {
        remainingPercent: Math.max(0, Math.round(rateLimit.remainingFraction * 100)),
        ...resetFields,
      };
    }
    return null;
  }

  if (rateLimit.remainingRequests === 0 || rateLimit.remainingTokens === 0) {
    return {
      remainingPercent: 0,
      ...resetFields,
    };
  }

  return null;
}

function normalizeTotals(totals: UsageTotals): UsageTotals {
  return {
    answers: Math.max(0, Number(totals.answers) || 0),
    inputTokens: Math.max(0, Number(totals.inputTokens) || 0),
    outputTokens: Math.max(0, Number(totals.outputTokens) || 0),
  };
}

function normalizeUsageSnapshot(
  value: Partial<ChatGptUsageSnapshot> | null | undefined,
  now = Date.now(),
): ChatGptUsageSnapshot {
  const currentDay = localDayKey(now);
  if (!value || typeof value !== 'object') {
    return emptyUsageSnapshot(now);
  }
  const today = value.day === currentDay && value.today ? normalizeTotals(value.today) : emptyUsageTotals();

  const byTab: Record<string, UsageTotals> = {};
  if (value.byTab && typeof value.byTab === 'object') {
    for (const [tabKey, totals] of Object.entries(value.byTab)) {
      if (!totals || typeof totals !== 'object') continue;
      byTab[tabKey] = normalizeTotals(totals);
    }
  }

  return {
    day: currentDay,
    today,
    byTab,
    rateLimit: value.rateLimit ?? null,
  };
}

let usageStorageItem: WxtStorageItem<ChatGptUsageSnapshot, Record<string, unknown>> | null = null;

/** Trusted storage item (`chrome.storage.local` only; never accessible to Meet content scripts). */
function usageItem(): WxtStorageItem<ChatGptUsageSnapshot, Record<string, unknown>> {
  usageStorageItem ??= storage.defineItem<ChatGptUsageSnapshot>('local:chatgptUsage', {
    fallback: emptyUsageSnapshot(),
    version: 1,
  });
  return usageStorageItem;
}

// Serialize read-modify-write updates in the background worker to avoid losing concurrent counts.
let writeQueue: Promise<unknown> = Promise.resolve();

function serializeWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => {});
  return next;
}

export async function getChatGptUsage(now = Date.now()): Promise<ChatGptUsageSnapshot> {
  return normalizeUsageSnapshot(await usageItem().getValue(), now);
}

export function watchChatGptUsage(listener: (snapshot: ChatGptUsageSnapshot) => void): () => void {
  return usageItem().watch((value) => listener(normalizeUsageSnapshot(value)));
}

export function recordChatGptAnswer(
  tabId: number | undefined,
  usage?: TokenUsage,
  now = Date.now(),
): Promise<ChatGptUsageSnapshot> {
  return serializeWrite(async () => {
    const current = normalizeUsageSnapshot(await usageItem().getValue(), now);
    const input = usage && Number.isFinite(usage.inputTokens) ? Math.max(0, Math.round(usage.inputTokens)) : 0;
    const output = usage && Number.isFinite(usage.outputTokens) ? Math.max(0, Math.round(usage.outputTokens)) : 0;

    const today: UsageTotals = {
      answers: current.today.answers + 1,
      inputTokens: current.today.inputTokens + input,
      outputTokens: current.today.outputTokens + output,
    };

    const byTab = { ...current.byTab };
    if (tabId !== undefined && Number.isInteger(tabId) && tabId >= 0) {
      const key = String(tabId);
      const prev = byTab[key] ?? emptyUsageTotals();
      byTab[key] = {
        answers: prev.answers + 1,
        inputTokens: prev.inputTokens + input,
        outputTokens: prev.outputTokens + output,
      };
      const keys = Object.keys(byTab);
      if (keys.length > MAX_TRACKED_TABS) {
        for (const stale of keys.slice(0, keys.length - MAX_TRACKED_TABS)) {
          if (stale !== key) delete byTab[stale];
        }
      }
    }

    const next: ChatGptUsageSnapshot = {
      ...current,
      day: localDayKey(now),
      today,
      byTab,
    };
    await usageItem().setValue(next);
    return next;
  });
}

export function recordChatGptRateLimit(
  rateLimit: ChatGptRateLimit,
  now = Date.now(),
): Promise<ChatGptUsageSnapshot> {
  return serializeWrite(async () => {
    const current = normalizeUsageSnapshot(await usageItem().getValue(), now);
    const next: ChatGptUsageSnapshot = {
      ...current,
      day: localDayKey(now),
      rateLimit,
    };
    await usageItem().setValue(next);
    return next;
  });
}

export function clearChatGptTabUsage(tabId: number, now = Date.now()): Promise<void> {
  return serializeWrite(async () => {
    const current = normalizeUsageSnapshot(await usageItem().getValue(), now);
    const key = String(tabId);
    if (!(key in current.byTab)) return;
    const byTab = { ...current.byTab };
    delete byTab[key];
    await usageItem().setValue({ ...current, byTab });
  });
}

export function clearChatGptRateLimit(now = Date.now()): Promise<void> {
  return serializeWrite(async () => {
    const current = normalizeUsageSnapshot(await usageItem().getValue(), now);
    if (current.rateLimit === null) return;
    await usageItem().setValue({ ...current, rateLimit: null });
  });
}

export function clearChatGptUsage(): Promise<void> {
  return serializeWrite(() => usageItem().removeValue());
}
