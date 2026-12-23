import type { AIProvider, GenerateRequest, ModelInfo, ProviderErrorCode } from '@/src/core/contracts';
import { hasChatGptPlanGrant, type ChatGptConnection } from './chatgpt-accounts';
import {
  chatGptRequestPauseItem, parseRateLimitHeaders, parseResetDelayMs, withChatGptRequestPauseLock, type ChatGptRateLimit,
} from './chatgpt-usage';
import {
  asProviderFailure, failureDetail, ProviderFailure, responseFailure,
} from './errors';
import { fetchProvider, tokenUsage } from './http';
import { classifyStreamImageFailure, imageDataUrl, imageMessageIndex, withImageFailure } from './images';
import { openAiReasoningEffort, supportsThink } from './latency-profile';
import { modelDescription, modelMetadata } from './model-catalog';
import { parseSse, streamInactivity } from './sse';

export interface ChatGptProviderOptions {
  onRateLimit?: (rateLimit: ChatGptRateLimit) => void;
}

export const CHATGPT_PRESET = {
  displayName: 'ChatGPT',
  baseUrl: 'https://api.openai.com/v1',
  defaultModel: 'gpt-6-luna',
} as const;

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
/** The service gives no reset time for a plan limit: ask again after a while, not on every caption. */
const PLAN_LIMIT_RECHECK_MS = 5 * 60_000;
const TRANSIENT_PLAN_ERRORS = new Set([
  'subscription_sharing_usage_unavailable',
  'subscription_sharing_user_unavailable',
]);
const POLICY_ERRORS = new Set(['invalid_prompt', 'bio_policy', 'misalignment_policy_violation']);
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

function buildResponsesBody(request: GenerateRequest, model: string, think: boolean) {
  // SIWC requires streaming without storage and accepts system prompts through instructions.
  const instructions = request.messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n')
    .trim();
  const turns = request.messages.filter((message) => message.role !== 'system');
  // Responses API vision: the last user turn becomes `input_text` plus one `input_image` per image.
  const imageTurn = imageMessageIndex(request, turns);
  const contextTurn = request.contextBlock ? turns.findIndex((message) => message.role === 'user') : -1;
  const input = turns.map((message, index) => {
    const text = index === contextTurn && request.contextBlock
      ? `${request.contextBlock.text}\n\n${message.content}`
      : message.content;
    return {
      role: message.role,
      content: index !== imageTurn ? text : [
        { type: 'input_text', text },
        ...request.images!.map((image) => ({ type: 'input_image', image_url: imageDataUrl(image), detail: 'high' })),
      ],
    };
  });

  const effort = think ? 'high' : openAiReasoningEffort(model) ? 'low' : undefined;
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
    if (!isLimit && previous?.error.code === 'quota' && previous.until > now) return;
    if (isLimit) {
      await item.setValue({ error: failure.error, until: now + (retryAfter ?? PLAN_LIMIT_RECHECK_MS) });
    } else {
      const backoff = Math.min((previous?.backoff ?? 1000) * 2, 30_000);
      await item.setValue({
        error: failure.error, until: now + Math.min(retryAfter ?? backoff, 30_000), backoff,
      });
    }
  });
}

function streamedErrorStatus(status: unknown, code?: string): number {
  if (typeof status === 'number') return status;
  if (code === 'server_error') return 500;
  if (code === 'context_length_exceeded' || code === 'data_residency_mismatch') return 400;
  return 200;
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
  const retryAfter = headers.get('Retry-After') ?? (code === PLAN_LIMIT ? null
    : headers.get('x-ratelimit-reset-requests') ?? headers.get('x-ratelimit-reset-tokens'));
  // response.failed arrives over HTTP 200 and usually carries only a Responses error code.
  const classifiedStatus = streamed ? streamedErrorStatus(error?.status, code) : status;
  const failure = responseFailure(classifiedStatus, { error: { code, param, type: safe(error?.type) } }, retryAfter);
  const isAdmissionError = !error && typeof body?.detail === 'string';
  const detail = failureDetail(status, body);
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
        ...modelMetadata(id, entry.display_name, entry.context_window),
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
      const model = request.model || config.model || CHATGPT_PRESET.defaultModel;
      const think = request.answerMode === 'think' && supportsThink({ id: 'chatgpt', model });
      const idle = streamInactivity(signal, think);
      const streamSignal = idle.signal;
      try {
        const headers = authorization();
        const previousPause = await pause?.getValue();
        streamSignal.throwIfAborted();
        if (previousPause && previousPause.until > Date.now()) {
          const { code, ...fields } = previousPause.error;
          const resetUnknown = code === 'quota' && fields.retryAfterMs === undefined;
          throw new ProviderFailure(code, {
            ...fields,
            retryAfterMs: resetUnknown ? undefined : previousPause.until - Date.now(),
          });
        }
        async function inferenceFailure(status: number, body: unknown, headers: Headers, streamed = false) {
          const failure = streamed ? chatGptFailure(status, body, headers, config.apiKey, true)
            : mapFailure(status, body, null, headers);
          if (clientId && !request.auxiliary) await rememberRequestPause(clientId, failure, status, body, headers);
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
            body: JSON.stringify(buildResponsesBody(request, model, think)),
          },
          observeResponse,
          withImageFailure(request, (status, body, _retry, headers) => inferenceFailure(status, body, headers)),
        );
        if (!response.body) throw new ProviderFailure('server');

        let hasText = false;
        async function streamFailure(error: ResponsesError | null | undefined) {
          if (!error) return new ProviderFailure('server');
          if (typeof error.code === 'string' && POLICY_ERRORS.has(error.code)) {
            return hasText ? new ProviderFailure('bad-request') : new ProviderFailure('server', { reason: 'chatgpt-no-answer' });
          }
          const imageFailure = classifyStreamImageFailure(
            request,
            typeof error.status === 'number' ? error.status : 0,
            { error },
          );
          if (imageFailure) return imageFailure;
          return inferenceFailure(response.status, { error }, response.headers, true);
        }

        for await (const event of parseSse(response.body, streamSignal, idle.reset)) {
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
        const failure = streamSignal.aborted
          ? new ProviderFailure('network', { reason: 'chatgpt-timeout' })
          : asProviderFailure(cause);
        yield { type: 'error', error: failure.error };
      } finally {
        idle.clear();
      }
    },
  };
}
