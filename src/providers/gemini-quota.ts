import { storage, type WxtStorageItem } from '#imports';
import type { ProviderError } from '@/src/core/contracts';
import { parseResetDelayMs } from './chatgpt-usage';
import { ProviderFailure } from './errors';

type GeminiRateLimitKind = 'per-day' | 'per-minute';

export interface GeminiRateLimitInfo {
  kind: GeminiRateLimitKind;
  retryDelayMs?: number;
  model?: string;
}

export interface GeminiQuotaSnapshot {
  /** Maps normalized Gemini model IDs to their next Pacific midnight reset timestamp (ms). */
  exhausted: Record<string, number>;
}

interface ActiveGeminiExhaustion {
  models: string[];
  resetAt: number;
}

const PACIFIC_TZ = 'America/Los_Angeles';
const pacificPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: PACIFIC_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function getPacificParts(utcMs: number): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = pacificPartsFormatter.formatToParts(new Date(utcMs));
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = Number(part.value);
  }
  return {
    year: map.year ?? 1970,
    month: map.month ?? 1,
    day: map.day ?? 1,
    hour: map.hour === 24 ? 0 : (map.hour ?? 0),
    minute: map.minute ?? 0,
    second: map.second ?? 0,
  };
}

// The UTC offset must be resolved at midnight, since DST may change it during the day.
export function nextPacificMidnightMs(nowMs = Date.now()): number {
  const { year, month, day } = getPacificParts(nowMs);
  const targetWallAsUtc = Date.UTC(year, month - 1, day + 1, 0, 0, 0);
  // Start with a PST (UTC-8) estimate and refine until wall-clock matches 00:00:00 PT.
  let guess = targetWallAsUtc + 8 * 60 * 60 * 1000;
  for (let i = 0; i < 4; i++) {
    const p = getPacificParts(guess);
    const actualWallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = targetWallAsUtc - actualWallAsUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

export function normalizeGeminiModelId(id: string): string {
  return id.replace(/^models\//, '').trim();
}

const PER_DAY_QUOTA_RE = /per[-_ ]?day|\brpd\b|\bdaily\b/i;
const PER_MINUTE_QUOTA_RE = /per[-_ ]?minute|\brpm\b|\btpm\b/i;
const LIMIT_ZERO_RE = /\blimit\s*[:=]\s*0\b/i;

export function classifyGeminiRateLimit(
  status: number,
  body: unknown,
  retryAfter: string | null = null,
): GeminiRateLimitInfo | undefined {
  const error = (body as {
    error?: { status?: unknown; message?: unknown; details?: unknown };
  } | null)?.error;
  const isRateLimit = status === 429 || error?.status === 'RESOURCE_EXHAUSTED';
  if (!isRateLimit) return undefined;

  let hasPerDay = false;
  let hasPerMinute = false;
  let retryDelayMs: number | undefined;

  if (Array.isArray(error?.details)) {
    for (const detail of error.details) {
      if (!detail || typeof detail !== 'object') continue;
      const entry = detail as { retryDelay?: unknown; violations?: unknown };

      if (typeof entry.retryDelay === 'string') {
        const parsed = parseResetDelayMs(entry.retryDelay);
        if (parsed !== undefined) {
          retryDelayMs = retryDelayMs === undefined ? parsed : Math.max(retryDelayMs, parsed);
        }
      }

      if (Array.isArray(entry.violations)) {
        for (const violation of entry.violations) {
          if (!violation || typeof violation !== 'object') continue;
          const v = violation as {
            quotaId?: unknown;
            quotaMetric?: unknown;
            quotaValue?: unknown;
            description?: unknown;
          };
          const quotaId = typeof v.quotaId === 'string' ? v.quotaId : '';
          const quotaMetric = typeof v.quotaMetric === 'string' ? v.quotaMetric : '';
          const description = typeof v.description === 'string' ? v.description : '';
          if (
            PER_DAY_QUOTA_RE.test(quotaId) ||
            PER_DAY_QUOTA_RE.test(quotaMetric) ||
            PER_DAY_QUOTA_RE.test(description) ||
            v.quotaValue === '0' ||
            v.quotaValue === 0 ||
            LIMIT_ZERO_RE.test(description)
          ) {
            hasPerDay = true;
          }
          if (
            PER_MINUTE_QUOTA_RE.test(quotaId) ||
            PER_MINUTE_QUOTA_RE.test(quotaMetric) ||
            PER_MINUTE_QUOTA_RE.test(description)
          ) {
            hasPerMinute = true;
          }
        }
      }
    }
  }

  if (retryDelayMs === undefined) {
    retryDelayMs = parseResetDelayMs(retryAfter);
  }

  if (!hasPerDay && !hasPerMinute && typeof error?.message === 'string') {
    if (PER_DAY_QUOTA_RE.test(error.message) || LIMIT_ZERO_RE.test(error.message)) {
      hasPerDay = true;
    }
  }

  const kind: GeminiRateLimitKind = hasPerDay ? 'per-day' : 'per-minute';
  return {
    kind,
    ...(retryDelayMs !== undefined ? { retryDelayMs } : {}),
  };
}

export function createGeminiAllFreeExhaustedError(nowMs = Date.now()): ProviderError {
  const retryAfterMs = Math.max(1_000, nextPacificMidnightMs(nowMs) - nowMs);
  return new ProviderFailure('quota', { reason: 'gemini-free-exhausted', retryAfterMs }).error;
}

export function emptyGeminiQuotaSnapshot(): GeminiQuotaSnapshot {
  return { exhausted: {} };
}

function normalizeGeminiQuota(
  value: Partial<GeminiQuotaSnapshot> | null | undefined,
  nowMs = Date.now(),
): GeminiQuotaSnapshot {
  const exhausted: Record<string, number> = {};
  if (value?.exhausted && typeof value.exhausted === 'object' && !Array.isArray(value.exhausted)) {
    for (const [modelId, resetAt] of Object.entries(value.exhausted)) {
      const normalized = normalizeGeminiModelId(modelId);
      if (normalized && typeof resetAt === 'number' && Number.isFinite(resetAt) && resetAt > nowMs) {
        exhausted[normalized] = resetAt;
      }
    }
  }
  return { exhausted };
}

export function getActiveExhaustedGeminiModels(
  snapshot: GeminiQuotaSnapshot | null | undefined,
  nowMs = Date.now(),
): ActiveGeminiExhaustion | null {
  const normalized = normalizeGeminiQuota(snapshot, nowMs);
  const entries = Object.entries(normalized.exhausted);
  if (entries.length === 0) return null;
  const resetAt = Math.min(...entries.map(([, ts]) => ts));
  return {
    models: entries.map(([id]) => id),
    resetAt,
  };
}

let quotaStorageItem: WxtStorageItem<GeminiQuotaSnapshot, Record<string, unknown>> | null = null;

function quotaItem(): WxtStorageItem<GeminiQuotaSnapshot, Record<string, unknown>> {
  quotaStorageItem ??= storage.defineItem<GeminiQuotaSnapshot>('local:geminiQuota', {
    fallback: emptyGeminiQuotaSnapshot(),
    version: 1,
  });
  return quotaStorageItem;
}

let quotaWriteQueue: Promise<unknown> = Promise.resolve();

function serializeQuotaWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = quotaWriteQueue.then(task, task);
  quotaWriteQueue = next.catch(() => {});
  return next;
}

export async function getGeminiQuota(nowMs = Date.now()): Promise<GeminiQuotaSnapshot> {
  return normalizeGeminiQuota(await quotaItem().getValue(), nowMs);
}

export function watchGeminiQuota(listener: (snapshot: GeminiQuotaSnapshot) => void): () => void {
  return quotaItem().watch((value) => listener(normalizeGeminiQuota(value)));
}

export function markGeminiModelExhausted(
  modelId: string,
  nowMs = Date.now(),
): Promise<GeminiQuotaSnapshot> {
  const normalizedId = normalizeGeminiModelId(modelId);
  return serializeQuotaWrite(async () => {
    const current = normalizeGeminiQuota(await quotaItem().getValue(), nowMs);
    if (!normalizedId) return current;
    const next: GeminiQuotaSnapshot = {
      exhausted: {
        ...current.exhausted,
        [normalizedId]: nextPacificMidnightMs(nowMs),
      },
    };
    await quotaItem().setValue(next);
    return next;
  });
}

export function clearGeminiQuota(): Promise<void> {
  return serializeQuotaWrite(() => quotaItem().removeValue());
}
