import type { ProviderError, ProviderErrorCode } from '@/src/core/contracts';
import { PROVIDER_ERROR_MESSAGES } from '@/src/core/provider-error-messages';
import { parseResetDelayMs } from './chatgpt-usage';

export const HOST_PERMISSION_MISSING = PROVIDER_ERROR_MESSAGES['host-permission'];
export const CHATGPT_RESPONSE_TIMEOUT = PROVIDER_ERROR_MESSAGES['chatgpt-timeout'];
export const CHATGPT_NO_ANSWER = PROVIDER_ERROR_MESSAGES['chatgpt-no-answer'];
export const CHATGPT_USAGE_UNAVAILABLE = PROVIDER_ERROR_MESSAGES['chatgpt-usage-unavailable'];
export const CHATGPT_NOT_ELIGIBLE = PROVIDER_ERROR_MESSAGES['chatgpt-not-eligible'];
export const ANTHROPIC_REFUSAL = PROVIDER_ERROR_MESSAGES['anthropic-refusal'];
export const EMPTY_COMPLETION = PROVIDER_ERROR_MESSAGES['empty-completion'];
export const EMPTY_COMPLETION_TOKEN_LIMIT = PROVIDER_ERROR_MESSAGES['token-limit'];
export const INVALID_BASE_URL = PROVIDER_ERROR_MESSAGES['invalid-base-url'];
export const GEMINI_PAID_MODEL_UNAVAILABLE = PROVIDER_ERROR_MESSAGES['gemini-paid-model'];
export const GEMINI_ALL_FREE_EXHAUSTED = PROVIDER_ERROR_MESSAGES['gemini-free-exhausted'];
export const OLLAMA_ORIGIN_REJECTED = PROVIDER_ERROR_MESSAGES['ollama-origin'];
export const OLLAMA_NO_MODELS = PROVIDER_ERROR_MESSAGES['ollama-no-models'];

export const PROVIDER_ERROR_CODE_MESSAGES: Record<ProviderErrorCode, string> = {
  auth: 'The provider rejected the credentials.',
  quota: 'The provider quota or balance has been exhausted.',
  'rate-limit': 'The provider rate limit was reached.',
  'bad-request': 'The provider request or configuration is invalid.',
  server: 'The provider could not complete the request.',
  network: 'Could not connect to the provider.',
  aborted: 'The provider request was cancelled.',
  unknown: 'An unexpected provider error occurred.',
};

export class ProviderFailure extends Error {
  readonly error: ProviderError;

  constructor(code: ProviderErrorCode, fields: Partial<Omit<ProviderError, 'code'>> = {}) {
    const { message, reason, retryAfterMs, detail } = fields;
    super(message ?? (reason ? PROVIDER_ERROR_MESSAGES[reason] : PROVIDER_ERROR_CODE_MESSAGES[code]));
    this.error = {
      code,
      message: this.message,
      ...(reason === undefined ? {} : { reason }),
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      ...(detail === undefined ? {} : { detail }),
    };
  }
}

export function reconnectFailure(): ProviderFailure {
  return new ProviderFailure('auth', {
    detail: 'credentials-unavailable',
    message: 'Saved credentials are unreadable. Reconnect this provider in Studios settings.',
  });
}

function retryDelay(value: string | null): number | undefined {
  return parseResetDelayMs(value);
}

const SAFE_TOKEN = /^[A-Za-z0-9_.:-]{1,64}$/;

/** HTTP status plus machine-readable error code/type/param. Never free-form provider messages. */
export function failureDetail(status: number, body: unknown): string | undefined {
  const { error } = (body ?? {}) as { error?: { code?: unknown; type?: unknown; param?: unknown; status?: unknown } };
  const parts = status > 0 ? [`HTTP ${status}`] : [];
  for (const value of [error?.code, error?.type, error?.param, error?.status]) {
    if (typeof value === 'string' && SAFE_TOKEN.test(value) && !parts.includes(value)) parts.push(value);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** Use known error codes only. Provider messages can echo request secrets. */
export function responseFailure(status: number, body: unknown, retryAfter: string | null = null): ProviderFailure {
  const failure = classifyResponse(status, body, retryAfter);
  const detail = failureDetail(status, body);
  if (detail) failure.error.detail = detail;
  return failure;
}

function classifyResponse(status: number, body: unknown, retryAfter: string | null): ProviderFailure {
  const { error } = (body ?? {}) as { error?: {
    code?: unknown;
    type?: unknown;
    status?: unknown;
    details?: Array<{ reason?: unknown } | null>;
  } };
  const codes = [error?.code, error?.type, error?.status];
  if (codes.includes('subscription_sharing_usage_limit_exceeded')) {
    return new ProviderFailure('quota', {
      retryAfterMs: retryDelay(retryAfter),
      message: 'ChatGPT plan usage limit reached. Manage usage in ChatGPT settings.',
    });
  }
  if (codes.includes('subscription_sharing_usage_unavailable') || codes.includes('subscription_sharing_user_unavailable')) {
    return new ProviderFailure('server', { reason: 'chatgpt-usage-unavailable' });
  }
  if (codes.includes('subscription_sharing_user_not_eligible')) {
    return new ProviderFailure('auth', { reason: 'chatgpt-not-eligible' });
  }
  if (
    codes.includes('subscription_sharing_invalid_user') ||
    codes.includes('chatpass_v2_scope_not_authorized') ||
    codes.includes('chatpass_v2_invalid_authorization_context')
  ) {
    return new ProviderFailure('auth');
  }
  if (codes.includes('subscription_sharing_unsupported_capability') || codes.includes('subscription_sharing_route_not_supported')) {
    return new ProviderFailure('bad-request');
  }
  const invalidKey = Array.isArray(error?.details) && error.details.some((detail) => detail?.reason === 'API_KEY_INVALID');
  if (status === 401 || status === 403 || invalidKey ||
      codes.includes('invalid_api_key') ||
      error?.status === 'PERMISSION_DENIED' || error?.status === 'UNAUTHENTICATED') {
    return new ProviderFailure('auth');
  }
  if (status === 402 || codes.includes('insufficient_quota') || codes.includes('billing_hard_limit_reached')) {
    return new ProviderFailure('quota');
  }
  if (status === 429 || codes.includes('RESOURCE_EXHAUSTED') || codes.includes('rate_limit_exceeded')) {
    return new ProviderFailure('rate-limit', { retryAfterMs: retryDelay(retryAfter) });
  }
  if (status >= 500) return new ProviderFailure('server');
  if (status >= 400) return new ProviderFailure('bad-request');
  return new ProviderFailure('unknown');
}

export function asProviderFailure(cause: unknown, signal?: AbortSignal): ProviderFailure {
  if (signal?.aborted || (cause instanceof Error && cause.name === 'AbortError')) {
    return new ProviderFailure('aborted');
  }
  if (cause instanceof ProviderFailure) return cause;
  if (cause instanceof TypeError) return new ProviderFailure('network');
  if (cause instanceof SyntaxError) return new ProviderFailure('server');
  return new ProviderFailure('unknown');
}
