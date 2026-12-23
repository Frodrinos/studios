import type { AIProvider, ChatMessage, GenerateRequest, ModelInfo, ProviderConfig } from '@/src/core/contracts';
import { ANTHROPIC_PRESET } from './anthropic-preset';
import {
  asProviderFailure,
  failureDetail, isContextOverflowResponse, ProviderFailure, responseFailure,
} from './errors';
import { fetchProvider, tokenUsage } from './http';
import { classifyStreamImageFailure, imageMessageIndex, withImageFailure } from './images';
import { anthropicLatencyProfile, anthropicModelFamily, fastMaxTokens, supportsThink, THINK_MAX_TOKENS } from './latency-profile';
import { modelMetadata } from './model-catalog';
import { parseSse, streamInactivity } from './sse';

// Only these models support it; the server picks the fallback for the refusal category.
// https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/server-side-fallback
// https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/reference/fallback-models
const REFUSAL_FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const refusalFallbackModels = new Set([
  'claude-fable-5-2', 'claude-fable-5-1', 'claude-fable-5',
  'claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5',
  'claude-sonnet-5-6', 'claude-sonnet-5-5',
]);

const errorStatuses = new Map<string, number>([
  ['authentication_error', 401], ['permission_error', 403], ['billing_error', 402],
  ['invalid_request_error', 400], ['not_found_error', 404], ['rate_limit_error', 429],
  ['timeout_error', 500], ['api_error', 500], ['overloaded_error', 529],
]);

// A spent limit or balance looks like a rate limit or a bad request. Waiting or another model does not help.
// https://platform.claude.com/docs/en/api/rate-limits
const spendLimitCodes = new Set([
  'enforced_spend_limit_reached', 'contract_spend_limit_reached', 'linked_organization_spend_limit_reached',
]);
const spendLimitMessage = /^(?:You have reached your specified (?:workspace )?API usage limits|Your credit balance is too low)/;

interface AnthropicUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

interface AnthropicFrame {
  type?: string;
  message?: { usage?: AnthropicUsage };
  content_block?: { type?: string };
  delta?: { type?: string; text?: string; stop_reason?: string | null };
  usage?: AnthropicUsage;
}

interface AnthropicModel {
  id?: string;
  display_name?: string;
  max_input_tokens?: number | null;
  lifecycle?: string;
}

function anthropicFailure(status: number, body: unknown, retryAfter: string | null): ProviderFailure {
  const error = (body as {
    error?: { type?: unknown; message?: unknown; details?: { error_code?: unknown } | null };
  } | null)?.error;
  const type = error?.type;
  const spent = spendLimitCodes.has(error?.details?.error_code as string) ||
    (typeof error?.message === 'string' && spendLimitMessage.test(error.message));
  const knownStatus = typeof type === 'string' ? errorStatuses.get(type) : undefined;
  const fallbackStatus = status === 0 || status === 408 ? 500 : status;
  const effectiveStatus = spent ? 402 : knownStatus ?? fallbackStatus;
  const failure = isContextOverflowResponse(effectiveStatus, body)
    ? new ProviderFailure('bad-request', { reason: 'context-overflow' })
    : responseFailure(effectiveStatus, undefined, retryAfter);
  failure.error.detail = failureDetail(status, knownStatus ? { error: { type } } : undefined);
  return failure;
}

/**
 * Messages with optional leading reference-document `contextBlock` (with `cache_control` when
 * whole-doc cacheable) and base64 `image` blocks in the last user message, before its text
 * (Anthropic recommends image-then-text).
 */
export function anthropicMessages(
  messages: ChatMessage[],
  images: GenerateRequest['images'],
  contextBlock?: GenerateRequest['contextBlock'],
) {
  const imageTarget = imageMessageIndex({ messages, images });
  const contextTarget = contextBlock ? messages.findIndex((m) => m.role === 'user') : -1;
  return messages.map((message, index) => {
    const hasContext = index === contextTarget && contextBlock !== undefined;
    const hasImages = index === imageTarget && images !== undefined && images.length > 0;
    if (!hasContext && !hasImages) return message;
    const blocks: Array<Record<string, unknown>> = [];
    if (hasContext) {
      blocks.push({
        type: 'text',
        text: contextBlock.text,
        ...(contextBlock.cacheable ? { cache_control: { type: 'ephemeral' } } : {}),
      });
    }
    if (hasImages) {
      for (const image of images) {
        blocks.push({ type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.data } });
      }
    }
    blocks.push({ type: 'text', text: message.content });
    return { role: message.role, content: blocks };
  });
}

export function createAnthropic(config: ProviderConfig): AIProvider {
  const apiKey = config.apiKey?.trim();
  const headers = {
    'x-api-key': apiKey ?? '',
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  };

  function request(path: string, init: RequestInit, images?: GenerateRequest['images']): Promise<Response> {
    init.signal?.throwIfAborted();
    if (!apiKey) throw new ProviderFailure('auth');
    return fetchProvider(`${ANTHROPIC_PRESET.baseUrl}${path}`, init, undefined, withImageFailure({ images }, anthropicFailure));
  }

  async function loadModels(signal?: AbortSignal): Promise<AnthropicModel[]> {
    const response = await request('/v1/models?limit=1000', { headers, signal });
    const body = await response.json() as { data?: AnthropicModel[] } | null;
    signal?.throwIfAborted();
    if (!Array.isArray(body?.data)) throw new ProviderFailure('server');
    return body.data;
  }

  return {
    id: 'anthropic',
    displayName: ANTHROPIC_PRESET.displayName,
    async validate(signal) {
      try {
        await loadModels(signal);
        return { ok: true };
      } catch (cause) {
        return { ok: false, error: asProviderFailure(cause, signal).error };
      }
    },
    async listModels(signal) {
      try {
        const models = new Map<string, ModelInfo>();
        for (const model of await loadModels(signal)) {
          if (typeof model?.id !== 'string' || !model.id.trim() || model.lifecycle === 'retired') continue;
          models.set(model.id, modelMetadata(model.id, model.display_name, model.max_input_tokens));
        }
        const recommended: ModelInfo[] = [];
        for (const preset of ANTHROPIC_PRESET.fallbackModels) {
          const model = models.get(preset.id);
          if (!model) continue;
          recommended.push({ ...preset, ...model });
          models.delete(preset.id);
        }
        return [...recommended, ...models.values()];
      } catch (cause) {
        throw asProviderFailure(cause, signal);
      }
    },
    async *stream(generation, parent) {
      if (parent.aborted) return;
      const idle = streamInactivity(parent, generation.answerMode === 'think');
      const signal = idle.signal;
      const startedAt = performance.now();
      let firstTokenMs: number | undefined;
      try {
        const history = generation.messages.filter((message) => message.role !== 'system');
        // Claude accepts assistant history but its current models reject assistant prefill.
        while (history.at(-1)?.role === 'assistant') history.pop();
        if (history.length === 0) throw new ProviderFailure('bad-request');
        const messages = anthropicMessages(history, generation.images, generation.contextBlock);
        const system = generation.messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n\n');
        const model = generation.model || config.model || ANTHROPIC_PRESET.defaultModel;
        const think = generation.answerMode === 'think' && supportsThink({ id: 'anthropic', model });
        const withFallback = !generation.auxiliary && refusalFallbackModels.has(anthropicModelFamily(model));
        const response = await request('/v1/messages', {
          method: 'POST',
          headers: {
            ...headers,
            'content-type': 'application/json',
            Accept: 'text/event-stream',
            ...(withFallback ? { 'anthropic-beta': REFUSAL_FALLBACK_BETA } : {}),
          },
          signal,
          body: JSON.stringify({
            model,
            messages,
            max_tokens: think ? THINK_MAX_TOKENS
              : fastMaxTokens({ id: 'anthropic', model }, { ...generation, maxTokens: generation.maxTokens ?? 1024 }),
            stream: true,
            ...(system ? { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] } : {}),
            ...anthropicLatencyProfile(model, think),
            ...(withFallback ? { fallbacks: 'default' } : {}),
          }),
        }, generation.images);
        if (!response.body) throw new ProviderFailure('server');

        let counts: AnthropicUsage = {};
        let stopReason: string | null | undefined;
        for await (const { data, event } of parseSse(response.body, signal, idle.reset)) {
          signal.throwIfAborted();
          if (event === 'ping' || !data.trim()) continue;
          const frame = JSON.parse(data) as AnthropicFrame | null;
          if (!frame || typeof frame !== 'object' || Array.isArray(frame)) throw new ProviderFailure('server');
          switch (event || frame.type) {
            case 'message_start':
              counts = frame.message?.usage ?? {};
              break;
            case 'content_block_start':
              // A refusal can trigger server-side fallback after a partial answer.
              if (frame.content_block?.type === 'fallback' && firstTokenMs !== undefined) {
                throw new ProviderFailure('bad-request', { reason: 'anthropic-refusal' });
              }
              break;
            case 'content_block_delta': {
              const text = frame.delta?.type === 'text_delta' ? frame.delta.text : undefined;
              if (typeof text !== 'string' || !text) break;
              if (firstTokenMs === undefined && text.trim()) {
                firstTokenMs = Math.max(0, Math.round(performance.now() - startedAt));
              }
              yield { type: 'text', text };
              break;
            }
            case 'message_delta':
              counts = { ...counts, ...frame.usage };
              stopReason = frame.delta?.stop_reason ?? stopReason;
              break;
            case 'message_stop': {
              if (stopReason === 'refusal') {
                throw new ProviderFailure('bad-request', { reason: 'anthropic-refusal' });
              }
              if (!stopReason) throw new ProviderFailure('server');
              if (firstTokenMs === undefined) {
                throw new ProviderFailure('server', { reason: stopReason === 'max_tokens' ? 'token-limit' : 'empty-completion' });
              }
              const input = typeof counts.input_tokens === 'number'
                ? counts.input_tokens + (counts.cache_read_input_tokens ?? 0) + (counts.cache_creation_input_tokens ?? 0)
                : undefined;
              const usage = tokenUsage(input, counts.output_tokens);
              yield {
                type: 'done',
                ...(usage ? { usage } : {}),
                firstTokenMs,
              };
              return;
            }
            case 'error':
              throw classifyStreamImageFailure(generation, 0, frame) ??
                anthropicFailure(0, frame, response.headers.get('retry-after'));
          }
        }
        throw new ProviderFailure('server');
      } catch (cause) {
        if (parent.aborted) return;
        const failure = signal.aborted ? new ProviderFailure('network') : asProviderFailure(cause, signal);
        yield { type: 'error', error: failure.error };
      } finally {
        idle.clear();
      }
    },
  };
}
