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

// Values outside this fixed vocabulary can be credentials echoed by the server.
const ERROR_CODES = new Set([
  // OpenAI-compatible and ChatGPT
  'unsupported_value', 'invalid_request_error', 'context_length_exceeded', 'rate_limit_exceeded',
  'invalid_api_key', 'insufficient_quota', 'billing_hard_limit_reached', 'model_not_found', 'server_error',
  'subscription_sharing_usage_limit_exceeded', 'subscription_sharing_usage_unavailable',
  'subscription_sharing_user_unavailable', 'subscription_sharing_user_not_eligible',
  'subscription_sharing_invalid_user', 'subscription_sharing_unsupported_capability',
  'subscription_sharing_route_not_supported', 'chatpass_v2_scope_not_authorized',
  'chatpass_v2_invalid_authorization_context',
  // Anthropic
  'authentication_error', 'permission_error', 'not_found_error', 'rate_limit_error', 'api_error',
  'overloaded_error', 'prompt_too_long',
  // Gemini
  'INVALID_ARGUMENT', 'FAILED_PRECONDITION', 'PERMISSION_DENIED', 'UNAUTHENTICATED', 'NOT_FOUND',
  'RESOURCE_EXHAUSTED', 'INTERNAL', 'UNAVAILABLE', 'DEADLINE_EXCEEDED',
]);

export function failureDetail(status: number, body: unknown): string | undefined {
  const { error } = (body ?? {}) as { error?: { code?: unknown; type?: unknown; status?: unknown } };
  const parts = Number.isInteger(status) && status >= 100 && status <= 599 ? [`HTTP ${status}`] : [];
  for (const value of [error?.code, error?.type, error?.status]) {
    if (typeof value === 'string' && ERROR_CODES.has(value) && !parts.includes(value)) parts.push(value);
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

const OVERFLOW_CODES = new Set([
  'context_length_exceeded',
  'prompt_too_long',
]);

const OVERFLOW_MESSAGE_RE =
  /(?:maximum context length|context_length_exceeded|prompt is too long|input token count.*exceed|exceeds the maximum (?:context|input) (?:length|tokens)|context window exceeded)/i;

/**
 * True only for confirmed provider input-context-length overflow responses (never HTTP 413,
 * `request_too_large`, `string_above_max_length`, generic "too many tokens", auth, quota, or
 * rate-limit errors). Never echoes provider error messages.
 */
export function isContextOverflowResponse(status: number, body: unknown): boolean {
  if (status !== 0 && status !== 400 && status !== 422) return false;
  const error = (body as { error?: { code?: unknown; type?: unknown; param?: unknown; message?: unknown } } | null)?.error;
  if (!error || typeof error !== 'object') return false;
  for (const val of [error.code, error.type, error.param]) {
    if (typeof val === 'string' && OVERFLOW_CODES.has(val.toLowerCase())) return true;
  }
  return typeof error.message === 'string' && OVERFLOW_MESSAGE_RE.test(error.message);
}

/** A generation stopped because its context documents were paused, switched, edited or turned off. */
export const CONTEXT_CHANGED_ERROR: Readonly<ProviderError> = Object.freeze({ code: 'aborted', message: 'Context changed' });

export function isContextChangedError(error: ProviderError | undefined): boolean {
  return error?.code === CONTEXT_CHANGED_ERROR.code && error.message === CONTEXT_CHANGED_ERROR.message;
}

/** True when a ProviderError represents a confirmed context-length overflow eligible for retry without docs. */
export function isContextOverflowError(error: ProviderError): boolean {
  return error.reason === 'context-overflow' || error.reason === 'chrome-ai-prompt-too-long';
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
      retryAfterMs: parseResetDelayMs(retryAfter),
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
    return new ProviderFailure('rate-limit', { retryAfterMs: parseResetDelayMs(retryAfter) });
  }
  if (status >= 500) return new ProviderFailure('server');
  if (isContextOverflowResponse(status, body)) {
    return new ProviderFailure('bad-request', { reason: 'context-overflow' });
  }
  if (status >= 400) return new ProviderFailure('bad-request');
  return new ProviderFailure('unknown');
}

export function asProviderFailure(cause: unknown, signal?: AbortSignal): ProviderFailure {
  // An expired `AbortSignal.timeout` is a provider that did not answer, not a user's Stop.
  if (signal?.aborted && (signal.reason as Error | undefined)?.name === 'TimeoutError') return new ProviderFailure('network');
  if (signal?.aborted || (cause instanceof Error && cause.name === 'AbortError')) {
    return new ProviderFailure('aborted');
  }
  if (cause instanceof ProviderFailure) return cause;
  if (cause instanceof TypeError) return new ProviderFailure('network');
  if (cause instanceof SyntaxError) return new ProviderFailure('server');
  return new ProviderFailure('unknown');
}
