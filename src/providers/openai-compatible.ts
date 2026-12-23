import { resolveContextWindow } from '@/src/docs/budgets';
import { estimateContextTokens } from '@/src/prompts/context';
import type { AIProvider, GenerateRequest, ModelInfo, ProviderConfig, ProviderId } from '@/src/core/contracts';
import { ProviderFailure, responseFailure } from './errors';
import { parseBaseUrl } from './endpoint';
import { createHttpProvider, fetchProvider, tokenUsage, type FailureMapper } from './http';
import {
  catalogAllowsImages,
  classifyStreamImageFailure,
  imageDataUrl,
  imageMessageIndex,
  isKnownTextOnlyPresetModel,
  visionUnsupported,
  withImageFailure,
} from './images';
import { fastMaxTokens, groqReasoningFormat, hostedFastEffort, openAiReasoningEffort, openRouterFastEffort, reasoningEndpoints, supportsThink, THINK_MAX_TOKENS } from './latency-profile';
import { modelDescription } from './model-catalog';

// The free plan allows 8K tokens a minute for GPT-OSS and Qwen, and Groq may count the requested output.
// https://console.groq.com/docs/rate-limits
const GROQ_FREE_TOKENS_PER_MINUTE = 8000;

function groqRetryCap(status: number, body: unknown, cap?: number): number | undefined {
  if (status !== 413 || !cap || cap <= GROQ_FREE_TOKENS_PER_MINUTE) return;
  const error = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  if (error?.code !== 'rate_limit_exceeded' || typeof error.message !== 'string') return;
  const match = /Request too large.*tokens per minute \(TPM\): Limit (\d+), Requested (\d+)\b/i.exec(error.message);
  if (!match || Number(match[1]) !== GROQ_FREE_TOKENS_PER_MINUTE) return;
  // Only retry if the reported total can include our entire output reservation.
  const input = Number(match[2]) - cap;
  if (input >= 0 && input < GROQ_FREE_TOKENS_PER_MINUTE) return GROQ_FREE_TOKENS_PER_MINUTE - input;
}

export const OPENAI_COMPATIBLE_PRESETS = {
  openai: { displayName: 'OpenAI', baseUrl: reasoningEndpoints.openai },
  groq: { displayName: 'Groq', baseUrl: reasoningEndpoints.groq },
  deepseek: { displayName: 'DeepSeek', baseUrl: reasoningEndpoints.deepseek },
  openrouter: { displayName: 'OpenRouter', baseUrl: reasoningEndpoints.openrouter },
  ollama: { displayName: 'Ollama', baseUrl: 'http://localhost:11434/v1' },
  'openai-compatible': { displayName: 'OpenAI-compatible', baseUrl: undefined },
} as const;

type CompatibleId = keyof typeof OPENAI_COMPATIBLE_PRESETS;
export function isOpenAICompatible(id: ProviderId): id is CompatibleId {
  return Object.hasOwn(OPENAI_COMPATIBLE_PRESETS, id);
}

type Usage = { prompt_tokens?: number; completion_tokens?: number };
interface ChatFrame {
  choices?: Array<{ delta?: { content?: string | null }; finish_reason?: string; error?: { code?: number } }>;
  usage?: Usage | null;
  x_groq?: { usage?: Usage };
  error?: { code?: unknown };
}

interface ModelList {
  data?: Array<{
    id: string;
    name?: string;
    description?: string;
    context_length?: number;
    context_window?: number;
    architecture?: { input_modalities?: string[]; output_modalities?: string[] };
    pricing?: { prompt?: string; completion?: string; request?: string };
    supported_parameters?: string[];
    reasoning?: { supported_efforts?: string[] | null };
    endpoints?: string[];
  }>;
}

// A stock OpenAI-compatible /models entry can contain just an ID and its owner.
const nonChatModelId = /(?:^|[/-])(?:embed(?:dings?)?|rerank(?:er)?|moderation|realtime|transcribe|whisper|tts|orpheus|imagegen|dall-e|gpt-image|babbage-002|davinci-002|all-minilm)(?:-|$)/i;

function zeroPrice(price?: string): boolean {
  return typeof price === 'string' && Boolean(price.trim()) && Number(price) === 0;
}

const ollamaOriginFailure: FailureMapper = (status, body, _retryAfter, headers) => {
  // Ollama's origin middleware rejects with a bare 403 before its API writes JSON.
  if (status !== 403 || body !== undefined) return;
  const length = headers.get('content-length');
  if (length === null ? headers.has('content-type') : length !== '0') return;
  const failure = new ProviderFailure('bad-request', { reason: 'ollama-origin' });
  failure.error.detail = 'HTTP 403 · OLLAMA_ORIGINS=chrome-extension://*';
  return failure;
};

/**
 * Chat messages with the request's images as `image_url` parts of the last user message (OpenAI Chat
 * Completions vision; OpenRouter, Groq, DeepSeek and Ollama's OpenAI-compatible API take the same shape).
 * `detail` is sent only to OpenAI: some compatible servers reject unknown fields.
 */
export function chatMessages(request: GenerateRequest, withDetail: boolean) {
  const target = imageMessageIndex(request);
  const contextTarget = request.contextBlock ? request.messages.findIndex((message) => message.role === 'user') : -1;
  return request.messages.map((message, index) => {
    const text = index === contextTarget && request.contextBlock
      ? `${request.contextBlock.text}\n\n${message.content}`
      : message.content;
    if (index !== target) {
      return text === message.content ? message : { role: message.role, content: text };
    }
    return {
      role: message.role,
      content: [
        { type: 'text', text },
        ...request.images!.map((image) => ({
          type: 'image_url',
          image_url: { url: imageDataUrl(image), ...(withDetail ? { detail: 'high' } : {}) },
        })),
      ],
    };
  });
}

export function createOpenAICompatible(config: ProviderConfig & { id: CompatibleId }): AIProvider {
  const { id } = config;
  const apiKey = config.apiKey?.trim();
  const preset = OPENAI_COMPATIBLE_PRESETS[id];
  const base = parseBaseUrl(config.baseUrl ?? preset.baseUrl).href.replace(/\/+$/, '');
  const isOpenRouter = id === 'openrouter' && base === preset.baseUrl;
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (isOpenRouter) {
    headers['HTTP-Referer'] = 'https://github.com/Frodrinos/studios';
    headers['X-Title'] = 'Studios';
  }
  // Groq and OpenRouter send usage automatically. Custom endpoints may reject stream_options.
  const includeUsage = id === 'openai' || id === 'deepseek' || id === 'ollama';
  const tokenField = id === 'openai' || id === 'groq' ? 'max_completion_tokens' : 'max_tokens';
  const mapFailure = id === 'ollama' ? ollamaOriginFailure : undefined;

  const provider = createHttpProvider<ChatFrame>(
    id,
    preset.displayName,
    async (signal) => {
      const path = isOpenRouter && apiKey ? 'models/user' : 'models';
      const response = await fetchProvider(`${base}/${path}`, { headers, signal }, undefined, mapFailure);
      const body = (await response.json()) as ModelList | null;
      if (!Array.isArray(body?.data)) throw new ProviderFailure('server');
      const models: ModelInfo[] = [];
      for (const model of body.data) {
        if (typeof model?.id !== 'string' || !model.id.trim()) continue;
        // `:batch` variants answer within 24 hours through /api/v1/batches, never as a chat reply.
        // https://openrouter.ai/docs/guides/features/batch-api
        if (isOpenRouter && (model.id.endsWith(':batch') ||
          (Array.isArray(model.endpoints) && !model.endpoints.includes('/api/v1/chat/completions')))) continue;
        const { input_modalities: inputs, output_modalities: outputs } = model.architecture ?? {};
        if (Array.isArray(inputs) && !inputs.includes('text')) continue;
        if (Array.isArray(outputs) ? !outputs.includes('text') : isOpenRouter || nonChatModelId.test(model.id)) continue;
        const { pricing } = model;
        const free = id === 'openrouter' && (model.id.endsWith(':free') ||
          (zeroPrice(pricing?.prompt) && zeroPrice(pricing?.completion) &&
            (pricing?.request === undefined || zeroPrice(pricing.request))));
        const badges: NonNullable<ModelInfo['badges']> = [];
        if (free) badges.push('free');
        if (model.supported_parameters?.includes('reasoning')) badges.push('reasoning');
        const description = modelDescription(model.description);
        models.push({
          id: model.id,
          label: model.name ?? model.id,
          contextTokens: model.context_length ?? model.context_window,
          ...(id === 'openrouter' ? { free } : {}),
          // Per OpenRouter docs, omitted supported_efforts means no effort selection and null means all.
          // Store an explicit boolean on fresh catalogs; undefined is reserved for legacy cached catalogs.
          ...(isOpenRouter ? {
            highEffort: badges.includes('reasoning') && (
              model.reasoning?.supported_efforts === null ||
              (Array.isArray(model.reasoning?.supported_efforts) && model.reasoning.supported_efforts.includes('high'))
            ),
          } : {}),
          ...(badges.length ? { badges } : {}),
          ...(description ? { description } : {}),
          ...(Array.isArray(inputs)
            ? { images: inputs.includes('image') }
            : isKnownTextOnlyPresetModel(id, model.id, base) ? { images: false } : {}),
        });
      }
      return models;
    },
    async (request, signal) => {
      const model = request.model || config.model;
      if (request.images?.length && !catalogAllowsImages({ ...config, model })) throw visionUnsupported();
      const official = id === 'openai' && base === preset.baseUrl;
      const officialGroq = id === 'groq' && base === preset.baseUrl;
      const reasons = supportsThink({ ...config, model });
      const think = request.answerMode === 'think' && reasons;
      const quiet = request.auxiliary === true && reasons;
      const routerEffort = !isOpenRouter || !reasons ? undefined
        : think ? 'high' : openRouterFastEffort(model) ?? (quiet ? 'low' : undefined);
      const effort = think && id !== 'openrouter' ? (id === 'deepseek' ? 'max' : 'high')
        : official ? openAiReasoningEffort(model)
          : reasons && (id === 'groq' || id === 'ollama') ? hostedFastEffort(model, quiet) : undefined;
      const send = (cap: number | undefined, failure?: FailureMapper) => fetchProvider(`${base}/chat/completions`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        signal,
        body: JSON.stringify({
          model,
          messages: chatMessages(request, official),
          stream: true,
          stream_options: includeUsage ? { include_usage: true } : undefined,
          [tokenField]: cap,
          reasoning: routerEffort && { effort: routerEffort, exclude: true },
          // On by default, so Fast has to turn it off: https://api-docs.deepseek.com/guides/thinking_mode
          thinking: id === 'deepseek' && reasons ? { type: think ? 'enabled' : 'disabled' } : undefined,
          reasoning_effort: effort,
          reasoning_format: officialGroq ? groqReasoningFormat(model) : undefined,
          temperature: effort === undefined || effort === 'none' ? request.temperature : undefined,
        }),
      }, undefined, withImageFailure(request, failure));
      if (!officialGroq || !think) return send(request.maxTokens, mapFailure);
      let retryCap: number | undefined;
      try {
        return await send(request.maxTokens, (status, body) => {
          retryCap = groqRetryCap(status, body, request.maxTokens);
          return undefined;
        });
      } catch (cause) {
        if (retryCap === undefined || signal.aborted) throw cause;
        return send(retryCap);
      }
    },
    (frame, request) => {
      const choice = frame.choices?.[0];
      if (choice?.error || choice?.finish_reason === 'error') {
        const status = typeof choice.error?.code === 'number' && choice.error.code >= 400 ? choice.error.code : 500;
        const payload = { error: choice.error };
        throw classifyStreamImageFailure(request, status, payload) ?? responseFailure(status, payload);
      }
      const text = choice?.delta?.content;
      const usage = frame.usage ?? frame.x_groq?.usage;
      return {
        text: typeof text === 'string' ? text : undefined,
        usage: tokenUsage(usage?.prompt_tokens, usage?.completion_tokens),
        reachedTokenLimit: choice?.finish_reason === 'length',
      };
    },
    async (signal) => {
      if (isOpenRouter) {
        const response = await fetchProvider(`${base}/key`, { headers, signal });
        void response.body?.cancel().catch(() => {});
        return;
      }
      const models = await provider.listModels(signal);
      if (id === 'ollama' && models.length === 0) throw new ProviderFailure('bad-request', { reason: 'ollama-no-models' });
      if (!apiKey) return;

      try {
        const publicCatalog = await fetchProvider(`${base}/models`, { signal }, undefined, mapFailure);
        void publicCatalog.body?.cancel().catch(() => {});
      } catch (cause) {
        if (cause instanceof ProviderFailure && cause.error.code === 'auth') return;
        if (!(cause instanceof ProviderFailure && cause.error.code === 'bad-request')) throw cause;
      }

      // Use generation to verify the key because the catalog is public.
      const model = models.find(({ id }) => id === config.model)?.id ?? models[0]?.id ?? config.model;
      const response = await fetchProvider(`${base}/chat/completions`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Hi' }], [tokenField]: 1, stream: false }),
      }, undefined, mapFailure);
      const body = (await response.json()) as ChatFrame | null;
      if (body?.error) {
        const code = body.error.code;
        const status = typeof code === 'number' && code >= 400 ? code : response.status;
        throw responseFailure(status, body);
      }
      if (!Array.isArray(body?.choices) || body.choices.length === 0) throw new ProviderFailure('server');
    },
    undefined,
    id === 'ollama' || base !== preset.baseUrl,
  );
  return {
    ...provider,
    async *stream(request, signal) {
      const model = request.model || config.model;
      const resolved = { ...config, model };
      const think = request.answerMode === 'think' && supportsThink(resolved);
      const { windowTokens, unknownLocal } = resolveContextWindow(config, model);
      const input = estimateContextTokens([request.contextBlock?.text ?? '', ...request.messages.map(m => m.content)].join('\n'));
      const images = (request.images?.length ?? 0) * 2048;
      const reserve = Math.max(256, Math.ceil(windowTokens * 0.1)) + images;
      const left = Math.floor(windowTokens - input - reserve);
      if (!think) {
        // The extra reasoning allowance yields to the safety margin. Even the visible
        // cap must fit the estimated window, unless the window is only a local guess.
        const available = Math.floor(windowTokens - input - images);
        if (!unknownLocal && available <= 0) {
          yield { type: 'error', error: new ProviderFailure('bad-request', { reason: 'context-overflow' }).error };
          return;
        }
        // A request already over the free Groq limit needs a paid plan, so only the window limits it.
        const perMinute = GROQ_FREE_TOKENS_PER_MINUTE - input - images;
        const fitsFree = id === 'groq' && perMinute >= (request.maxTokens ?? 0);
        const cap = fastMaxTokens(resolved, request, fitsFree ? Math.min(left, perMinute) : left);
        const maxTokens = unknownLocal || cap === undefined ? cap : Math.min(cap, available);
        yield* provider.stream({ ...request, maxTokens }, signal);
        return;
      }
      const room = unknownLocal ? THINK_MAX_TOKENS : left;
      if (room <= 0) {
        yield { type: 'error', error: new ProviderFailure('bad-request', { reason: 'context-overflow' }).error };
        return;
      }
      // Below 2K there is little room for reasoning plus a visible answer.
      const fast = room < 2048;
      const visible = Math.min(room, request.maxTokens ?? 1024);
      const maxTokens = fast ? fastMaxTokens(resolved, { maxTokens: visible }, room) : Math.min(room, THINK_MAX_TOKENS);
      const attempt = { ...request, maxTokens, answerMode: fast ? 'fast' as const : request.answerMode };
      for await (const chunk of provider.stream(attempt, signal)) {
        yield fast && chunk.type !== 'error' ? { ...chunk, fallback: 'window' as const } : chunk;
      }
    },
  };
}
