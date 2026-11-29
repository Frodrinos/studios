import type { AIProvider, ModelInfo, ProviderConfig } from '@/src/core/contracts';
import { ANTHROPIC_PRESET } from './anthropic-preset';
import {
  asProviderFailure,
  failureDetail, ProviderFailure, responseFailure,
} from './errors';
import { fetchProvider, tokenUsage } from './http';
import { anthropicLatencyProfile, anthropicModelFamily } from './latency-profile';
import { parseSse } from './sse';

const REFUSAL_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

const errorStatuses = new Map<string, number>([
  ['authentication_error', 401], ['permission_error', 403], ['billing_error', 402],
  ['invalid_request_error', 400], ['not_found_error', 404], ['rate_limit_error', 429],
  ['timeout_error', 500], ['api_error', 500], ['overloaded_error', 529],
]);

interface AnthropicUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

interface AnthropicFrame {
  type?: string;
  message?: { usage?: AnthropicUsage };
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
  const type = (body as { error?: { type?: unknown } } | null)?.error?.type;
  const knownStatus = typeof type === 'string' ? errorStatuses.get(type) : undefined;
  const fallbackStatus = status === 0 || status === 408 ? 500 : status;
  const failure = responseFailure(knownStatus ?? fallbackStatus, undefined, retryAfter);
  failure.error.detail = failureDetail(status, knownStatus ? { error: { type } } : undefined);
  return failure;
}

export function createAnthropic(config: ProviderConfig): AIProvider {
  const apiKey = config.apiKey?.trim();
  const headers = {
    'x-api-key': apiKey ?? '',
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  };

  function request(path: string, init: RequestInit): Promise<Response> {
    init.signal?.throwIfAborted();
    if (!apiKey) throw new ProviderFailure('auth');
    return fetchProvider(`${ANTHROPIC_PRESET.baseUrl}${path}`, init, undefined, anthropicFailure);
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
          models.set(model.id, {
            id: model.id,
            label: model.display_name || model.id,
            ...(model.max_input_tokens ? { contextTokens: model.max_input_tokens } : {}),
          });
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
    async *stream(generation, signal) {
      if (signal.aborted) return;
      const startedAt = performance.now();
      let firstTokenMs: number | undefined;
      try {
        const messages = generation.messages.filter((message) => message.role !== 'system');
        // Claude accepts assistant history but its current models reject assistant prefill.
        while (messages.at(-1)?.role === 'assistant') messages.pop();
        if (messages.length === 0) throw new ProviderFailure('bad-request');
        const system = generation.messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n\n');
        const model = generation.model || config.model || ANTHROPIC_PRESET.defaultModel;
        const family = anthropicModelFamily(model);
        const withFallback = family === 'claude-sonnet-5-5' || family === 'claude-opus-5-5';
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
            max_tokens: generation.maxTokens ?? 1024,
            stream: true,
            ...(system ? { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] } : {}),
            ...anthropicLatencyProfile(model),
            ...(withFallback ? { fallbacks: 'default' } : {}),
          }),
        });
        if (!response.body) throw new ProviderFailure('server');

        let counts: AnthropicUsage = {};
        let stopReason: string | null | undefined;
        for await (const { data, event } of parseSse(response.body, signal)) {
          if (signal.aborted) return;
          if (event === 'ping' || !data.trim()) continue;
          const frame = JSON.parse(data) as AnthropicFrame | null;
          if (!frame || typeof frame !== 'object' || Array.isArray(frame)) throw new ProviderFailure('server');
          switch (event || frame.type) {
            case 'message_start':
              counts = frame.message?.usage ?? {};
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
              throw anthropicFailure(0, frame, response.headers.get('retry-after'));
          }
        }
        if (!signal.aborted) throw new ProviderFailure('server');
      } catch (cause) {
        if (!signal.aborted) yield { type: 'error', error: asProviderFailure(cause, signal).error };
      }
    },
  };
}
