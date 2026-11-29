import type { AIProvider, GenerateRequest, ModelInfo, ProviderErrorCode } from '@/src/core/contracts';
import { hasChatGptPlanGrant, type ChatGptConnection } from './chatgpt-accounts';
import {
  chatGptRequestPauseItem, parseRateLimitHeaders, parseResetDelayMs, withChatGptRequestPauseLock, type ChatGptRateLimit,
} from './chatgpt-usage';
import {
  asProviderFailure, ProviderFailure, responseFailure,
} from './errors';
import { fetchProvider, tokenUsage } from './http';
import { openAiReasoningEffort } from './latency-profile';
import { modelDescription } from './model-catalog';
import { parseSse } from './sse';

export interface ChatGptProviderOptions {
  onRateLimit?: (rateLimit: ChatGptRateLimit) => void;
}

export const CHATGPT_PRESET = {
  displayName: 'ChatGPT',
  baseUrl: 'https://api.openai.com/v1',
  defaultModel: 'gpt-6-luna',
} as const;

const RESPONSE_TIMEOUT_MS = 60_000;

interface ChatGptModelCatalog {
  models?: Array<{
    slug?: unknown;
    display_name?: unknown;
    visibility?: unknown;
    context_window?: unknown;
    description?: unknown;
    supported_in_api?: boolean;
  }>;
}

const gptGeneration = /^gpt-(\d+(?:\.\d+)*)(?:-|$)/i;
const PLAN_LIMIT = 'subscription_sharing_usage_limit_exceeded';
const TRANSIENT_PLAN_ERRORS = new Set([
  'subscription_sharing_usage_unavailable',
  'subscription_sharing_user_unavailable',
]);
const GRANT_ERRORS = new Set(['chatpass_v2_scope_not_authorized', 'chatpass_v2_invalid_authorization_context']);

interface ResponsesError {
  code?: unknown;
  param?: unknown;
  type?: unknown;
  status?: unknown;
}

interface ResponsesEventFrame {
  type?: unknown;
  delta?: unknown;
  error?: ResponsesError;
  code?: unknown;
  param?: unknown;
  response?: {
    incomplete_details?: { reason?: unknown } | null;
    error?: ResponsesError | null;
    output?: Array<{ type?: unknown; content?: Array<{ type?: unknown; text?: unknown }> }>;
    usage?: {
      input_tokens?: unknown;
      output_tokens?: unknown;
    };
  };
}

function authHeaders(apiKey?: string): Record<string, string> {
  const token = apiKey?.trim();
  if (!token) throw new ProviderFailure('auth');
  return { Authorization: `Bearer ${token}` };
}

function buildResponsesBody(request: GenerateRequest, fallbackModel: string) {
  // SIWC requires streaming without storage and accepts system prompts through instructions.
  const instructions = request.messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n')
    .trim();
  const input = request.messages
    .filter((message) => message.role !== 'system')
    .map((message) => ({ role: message.role, content: message.content }));

  const model = request.model || fallbackModel || CHATGPT_PRESET.defaultModel;
  // The SIWC backend has been verified with low reasoning effort.
  const effort = openAiReasoningEffort(model) ? 'low' as const : undefined;
  return {
    model,
    ...(instructions ? { instructions } : {}),
    input,
    reasoning: effort ? { effort } : undefined,
    store: false,
    stream: true,
  };
}

async function rememberRequestPause(
  clientId: string, failure: ProviderFailure, status: number, payload: unknown, headers: Headers,
) {
  const code = (payload as { error?: ResponsesError } | null)?.error?.code;
  const isLimit = code === PLAN_LIMIT;
  const isTransient = status === 503 || (typeof code === 'string' && TRANSIENT_PLAN_ERRORS.has(code));
  if (!isLimit && !isTransient) return;

  await withChatGptRequestPauseLock(clientId, async () => {
    const item = chatGptRequestPauseItem(clientId);
    const previous = await item.getValue();
    const now = Date.now();
    const retryAfter = parseResetDelayMs(headers.get('Retry-After'), now);
    const quotaPaused = previous?.error.code === 'quota' &&
      (previous.until === undefined || previous.until > now);
    if (quotaPaused && (!isLimit || previous.until === undefined)) return;
    if (isLimit) {
      await item.setValue({
        error: failure.error,
        ...(retryAfter === undefined ? {} : { until: now + retryAfter }),
      });
    } else {
      const backoff = Math.min((previous?.backoff ?? 1000) * 2, 30_000);
      await item.setValue({
        error: failure.error, until: now + Math.min(retryAfter ?? backoff, 30_000), backoff,
      });
    }
  });
}

function chatGptFailure(
  status: number, payload: unknown, headers: Headers, accessToken?: string, streamed = false,
): ProviderFailure {
  const body = payload as { error?: ResponsesError; detail?: unknown } | null;
  const error = body?.error;
  const safe = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/.test(value) &&
    (!accessToken || !value.includes(accessToken)) ? value : undefined;
  const code = safe(error?.code);
  const param = safe(error?.param);
  const requestId = safe(headers.get('openai-request-id')) ?? safe(headers.get('x-request-id'));
  const retryAfter = headers.get('Retry-After') ?? (code === PLAN_LIMIT ? null
    : headers.get('x-ratelimit-reset-requests') ?? headers.get('x-ratelimit-reset-tokens'));
  const classifiedStatus = streamed && typeof error?.status === 'number' ? error.status : status;
  const failure = responseFailure(classifiedStatus, { error: { code, param, type: safe(error?.type) } }, retryAfter);
  const isAdmissionError = !error && typeof body?.detail === 'string';
  const detail = [
    `HTTP ${status}`, isAdmissionError ? 'detail response' : undefined,
    code, param, requestId ? `request ${requestId}` : undefined,
  ].filter(Boolean).join(' · ');
  let errorCode: ProviderErrorCode = failure.error.code;
  let message = failure.error.message;
  if (status === 403 && isAdmissionError) {
    errorCode = 'bad-request';
    message = 'OpenAI policy or permissions blocked ChatGPT plan access for this request.';
  } else if (status === 503 && isAdmissionError) {
    message = 'OpenAI could not route the ChatGPT plan request. Try again later.';
  } else if (code && GRANT_ERRORS.has(code)) {
    errorCode = 'bad-request';
    message = 'OpenAI rejected the ChatGPT plan grant. Check the selected account and its grant configuration.';
  }
  // The transport status of a structured SSE failure is the successful HTTP response.
  return new ProviderFailure(errorCode, {
    reason: failure.error.reason, message, retryAfterMs: failure.error.retryAfterMs, detail,
  });
}

export function createChatGpt(config: ChatGptConnection, options?: ChatGptProviderOptions): AIProvider {
  const base = CHATGPT_PRESET.baseUrl;
  const clientId = config.chatGptClientId;
  const pause = clientId ? chatGptRequestPauseItem(clientId) : undefined;
  function authorization() {
    if (!hasChatGptPlanGrant(config)) throw new ProviderFailure('auth', { reason: 'chatgpt-not-eligible' });
    return authHeaders(config.apiKey);
  }
  function observeRateLimit(headers: Headers) {
    if (!options?.onRateLimit) return;
    const rateLimit = parseRateLimitHeaders(headers);
    if (rateLimit) options.onRateLimit(rateLimit);
  }
  const mapFailure = (status: number, body: unknown, _retry: string | null, headers: Headers) => {
    const code = (body as { error?: ResponsesError } | null)?.error?.code;
    if (code !== PLAN_LIMIT) observeRateLimit(headers);
    return chatGptFailure(status, body, headers, config.apiKey);
  };
  const observeResponse = (response: Response) => {
    if (response.ok) observeRateLimit(response.headers);
  };

  async function loadModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const response = await fetchProvider(
      `${base}/models`,
      {
        headers: { ...authorization(), Accept: 'application/json' },
        signal,
      },
      observeResponse,
      mapFailure,
    );
    const body = (await response.json()) as ChatGptModelCatalog | null;
    if (!Array.isArray(body?.models)) throw new ProviderFailure('server');

    const models: ModelInfo[] = [];
    for (const entry of body.models) {
      if (entry?.visibility !== 'list' || typeof entry.slug !== 'string' || !entry.slug.trim()) continue;
      if (entry.supported_in_api === false) continue;
      const description = modelDescription(entry.description);
      const id = entry.slug;
      const generation = gptGeneration.exec(id)?.[1];
      const recommended = id === CHATGPT_PRESET.defaultModel;
      models.push({
        id,
        label: typeof entry.display_name === 'string' && entry.display_name.trim()
          ? entry.display_name.trim()
          : id,
        ...(typeof entry.context_window === 'number' && Number.isFinite(entry.context_window)
          ? { contextTokens: entry.context_window }
          : {}),
        ...(generation ? { group: `GPT-${generation}` } : {}),
        ...(recommended ? { recommended, badges: ['fast'] } : {}),
        ...(description ? { description } : {}),
      });
    }
    return models;
  }

  return {
    id: 'chatgpt',
    displayName: CHATGPT_PRESET.displayName,

    async listModels(signal) {
      try {
        signal?.throwIfAborted();
        const models = await loadModels(signal);
        signal?.throwIfAborted();
        return models;
      } catch (cause) {
        throw asProviderFailure(cause, signal);
      }
    },

    async validate(signal) {
      try {
        signal?.throwIfAborted();
        await loadModels(signal);
        signal?.throwIfAborted();
        return { ok: true };
      } catch (cause) {
        return { ok: false, error: asProviderFailure(cause, signal).error };
      }
    },

    async *stream(request, signal) {
      if (signal.aborted) return;
      const startedAt = performance.now();
      let firstTokenMs: number | undefined;
      const markFirstToken = (text: string) => {
        if (firstTokenMs === undefined && text.trim()) {
          firstTokenMs = Math.max(0, Math.round(performance.now() - startedAt));
        }
      };
      const timeout = AbortSignal.timeout(RESPONSE_TIMEOUT_MS);
      const streamSignal = AbortSignal.any([signal, timeout]);
      try {
        const headers = authorization();
        const previousPause = await pause?.getValue();
        streamSignal.throwIfAborted();
        if (previousPause && (previousPause.until === undefined || previousPause.until > Date.now())) {
          const { code, ...fields } = previousPause.error;
          throw new ProviderFailure(code, {
            ...fields,
            retryAfterMs: previousPause.until === undefined ? undefined : previousPause.until - Date.now(),
          });
        }
        async function inferenceFailure(status: number, body: unknown, headers: Headers, streamed = false) {
          const failure = streamed ? chatGptFailure(status, body, headers, config.apiKey, true)
            : mapFailure(status, body, null, headers);
          if (clientId) await rememberRequestPause(clientId, failure, status, body, headers);
          return failure;
        }
        const response = await fetchProvider(
          `${base}/responses`,
          {
            method: 'POST',
            headers: {
              ...headers,
              'Content-Type': 'application/json',
              Accept: 'text/event-stream',
            },
            signal: streamSignal,
            body: JSON.stringify(buildResponsesBody(request, config.model)),
          },
          observeResponse,
          (status, body, _retry, headers) => inferenceFailure(status, body, headers),
        );
        if (!response.body) throw new ProviderFailure('server');

        async function streamFailure(error: ResponsesError | null | undefined) {
          if (!error) return new ProviderFailure('server');
          return inferenceFailure(response.status, { error }, response.headers, true);
        }

        let hasText = false;
        for await (const event of parseSse(response.body, streamSignal)) {
          if (streamSignal.aborted) break;
          if (event.event === 'error' && !event.data.trim()) throw new ProviderFailure('server');
          if (!event.data.trim()) continue;
          const frame = JSON.parse(event.data) as ResponsesEventFrame;
          if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
            throw new ProviderFailure('server');
          }

          const type = typeof frame.type === 'string' ? frame.type : event.event;
          if (type === 'error' || event.event === 'error' || frame.error) {
            throw await streamFailure(frame.error ?? { code: frame.code, param: frame.param });
          }
          if (type === 'response.output_text.delta') {
            if (typeof frame.delta === 'string' && frame.delta) {
              hasText ||= Boolean(frame.delta.trim());
              markFirstToken(frame.delta);
              yield { type: 'text', text: frame.delta };
            }
            continue;
          }
          if (type === 'response.completed') {
            if (!hasText) {
              const finalText = frame.response?.output
                ?.filter((item) => item.type === 'message')
                .flatMap((item) => item.content ?? [])
                .map((part) => part.type === 'output_text' && typeof part.text === 'string' ? part.text : '')
                .join('');
              if (!finalText?.trim()) throw new ProviderFailure('server', { reason: 'chatgpt-no-answer' });
              markFirstToken(finalText);
              yield { type: 'text', text: finalText };
              if (signal.aborted) return;
            }
            const rawUsage = frame.response?.usage;
            const usage = tokenUsage(rawUsage?.input_tokens, rawUsage?.output_tokens);
            yield {
              type: 'done',
              ...(usage ? { usage } : {}),
              ...(firstTokenMs !== undefined ? { firstTokenMs } : {}),
            };
            return;
          }
          if (type === 'response.failed') {
            throw await streamFailure(frame.response?.error);
          }
          if (type === 'response.incomplete') {
            const reason = frame.response?.incomplete_details?.reason === 'max_output_tokens'
              ? 'token-limit' : hasText ? undefined : 'chatgpt-no-answer';
            throw new ProviderFailure('server', { reason });
          }
          if (type === 'response.cancelled') {
            throw new ProviderFailure('server');
          }
          if (type === 'response.refusal.delta' || type === 'response.refusal.done') {
            throw new ProviderFailure('server', { reason: 'chatgpt-no-answer' });
          }
        }

        throw new ProviderFailure('server');
      } catch (cause) {
        if (signal.aborted) return;
        const failure = timeout.aborted
          ? new ProviderFailure('network', { reason: 'chatgpt-timeout' })
          : asProviderFailure(cause);
        yield { type: 'error', error: failure.error };
      }
    },
  };
}
