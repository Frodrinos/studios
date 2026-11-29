import { browser } from '#imports';
import type { ProviderError } from '@/src/core/contracts';
import { PROVIDER_ERROR_MESSAGES } from '@/src/core/provider-error-messages';
import { PROVIDER_ERROR_CODE_MESSAGES } from './errors';

const LAST_ERROR = 'diagnosticsLastProviderError';
const FIRST_TOKEN = 'diagnosticsLastFirstTokenMs';
const TIMING_STEP_MS = 100;

function errorIds(code: unknown, reason: unknown) {
  if (typeof code !== 'string' || code === 'aborted' || !Object.hasOwn(PROVIDER_ERROR_CODE_MESSAGES, code)) return null;
  return {
    code,
    reason: typeof reason === 'string' && Object.hasOwn(PROVIDER_ERROR_MESSAGES, reason) ? reason : null,
  };
}

function coarseTiming(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return null;
  return Math.round(value / TIMING_STEP_MS) * TIMING_STEP_MS;
}

// Session storage is trusted-only by default and survives service worker restarts.
export async function recordDiagnosticsError(code: ProviderError['code'], reason?: ProviderError['reason']): Promise<void> {
  const error = errorIds(code, reason);
  if (error) await browser.storage.session.set({ [LAST_ERROR]: error });
}

export async function recordDiagnosticsFirstToken(ms: number): Promise<void> {
  const timing = coarseTiming(ms);
  if (timing !== null) await browser.storage.session.set({ [FIRST_TOKEN]: timing });
}

export async function readProviderDiagnostics() {
  const stored = await browser.storage.session.get([LAST_ERROR, FIRST_TOKEN]);
  const lastError = stored[LAST_ERROR] as { code?: unknown; reason?: unknown } | undefined;
  return {
    lastProviderError: errorIds(lastError?.code, lastError?.reason),
    lastFirstTokenMs: coarseTiming(stored[FIRST_TOKEN]),
  };
}
