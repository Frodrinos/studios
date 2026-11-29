import type { AIProvider, ModelInfo, ProviderConfig, ProviderId } from '@/src/core/contracts';
import { ProviderFailure, responseFailure } from './errors';
import { parseBaseUrl } from './endpoint';
import { createHttpProvider, fetchProvider, tokenUsage, type FailureMapper } from './http';
import { openAiReasoningEffort } from './latency-profile';
import { modelDescription } from './model-catalog';

export const OPENAI_COMPATIBLE_PRESETS = {
  openai: { displayName: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  groq: { displayName: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  deepseek: { displayName: 'DeepSeek', baseUrl: 'https://api.deepseek.com' },
  openrouter: { displayName: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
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

export function createOpenAICompatible(config: ProviderConfig & { id: CompatibleId }): AIProvider {
  const { id } = config;
  const apiKey = config.apiKey?.trim();
  const preset = OPENAI_COMPATIBLE_PRESETS[id];
  const base = parseBaseUrl(config.baseUrl ?? preset.baseUrl).href.replace(/\/+$/, '');
  const isOpenRouter = id === 'openrouter' && base === preset.baseUrl;
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (isOpenRouter) {
    headers['HTTP-Referer'] = 'https://github.com/Frodrinos/suflyor';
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
          ...(badges.length ? { badges } : {}),
          ...(description ? { description } : {}),
        });
      }
      return models;
    },
    (request, signal) => {
      const model = request.model || config.model;
      const effort = id === 'openai' && base === preset.baseUrl ? openAiReasoningEffort(model) : undefined;
      return fetchProvider(`${base}/chat/completions`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        signal,
        body: JSON.stringify({
          model,
          messages: request.messages,
          stream: true,
          stream_options: includeUsage ? { include_usage: true } : undefined,
          [tokenField]: request.maxTokens,
          reasoning_effort: effort,
          temperature: effort === undefined || effort === 'none' ? request.temperature : undefined,
        }),
      }, undefined, mapFailure);
    },
    (frame) => {
      const choice = frame.choices?.[0];
      if (choice?.error || choice?.finish_reason === 'error') {
        throw responseFailure(choice.error?.code ?? 500, { error: choice.error });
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
  );
  return provider;
}
