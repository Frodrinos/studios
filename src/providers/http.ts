import type { AIProvider, GenerateRequest, ModelInfo, ProviderId, TokenUsage } from '@/src/core/contracts';
import { asProviderFailure, ProviderFailure, responseFailure } from './errors';
import { hasHostPermission } from './permissions';
import { parseSse } from './sse';

export type FailureMapper = (
  status: number,
  body: unknown,
  retryAfter: string | null,
  headers: Headers,
) => ProviderFailure | undefined | Promise<ProviderFailure | undefined>;

export async function fetchProvider(
  url: string,
  init: RequestInit,
  onResponse?: (response: Response) => void,
  mapFailure?: FailureMapper,
): Promise<Response> {
  const allowed = await hasHostPermission(new URL(url).origin);
  init.signal?.throwIfAborted();
  if (!allowed) throw new ProviderFailure('bad-request', { reason: 'host-permission' });
  // Keep authorization headers, including Gemini's custom key header, at the selected endpoint.
  const response = await fetch(url, { ...init, credentials: 'omit', redirect: 'error' });
  onResponse?.(response);
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    const retryHint =
      response.headers.get('Retry-After') ??
      response.headers.get('x-ratelimit-reset-requests') ??
      response.headers.get('x-ratelimit-reset-tokens');
    throw (await mapFailure?.(response.status, body, retryHint, response.headers)) ??
      responseFailure(response.status, body, retryHint);
  }
  return response;
}

export function tokenUsage(input: unknown, output: unknown): TokenUsage | undefined {
  if (typeof input === 'number' && typeof output === 'number' && Number.isFinite(input) && Number.isFinite(output)) {
    return { inputTokens: input, outputTokens: output };
  }
}

export function createHttpProvider<T extends { error?: { code?: unknown } }>(
  id: ProviderId,
  displayName: string,
  loadModels: (signal?: AbortSignal) => Promise<ModelInfo[]>,
  generate: (request: GenerateRequest, signal: AbortSignal) => Promise<Response>,
  readFrame: (frame: T) => { text?: string; usage?: TokenUsage; reachedTokenLimit?: boolean },
  checkAccess: (signal?: AbortSignal) => Promise<unknown> = loadModels,
  mapFrameFailure?: (status: number, frame: T, request: GenerateRequest) => ProviderFailure | undefined,
): AIProvider {
  return {
    id,
    displayName,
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
        await checkAccess(signal);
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
      try {
        const response = await generate(request, signal);
        if (!response.body) throw new ProviderFailure('server');
        let usage: TokenUsage | undefined;
        let reachedTokenLimit = false;
        for await (const event of parseSse(response.body, signal)) {
          if (signal.aborted) return;
          if (!event.data.trim() && event.event !== 'error') continue;
          const frame = JSON.parse(event.data) as T;
          if (!frame || typeof frame !== 'object' || Array.isArray(frame)) throw new ProviderFailure('server');
          if (frame.error || event.event === 'error') {
            const code = frame.error?.code;
            const status = typeof code === 'number' && code >= 400 ? code : 500;
            throw mapFrameFailure?.(status, frame, request) ?? responseFailure(status, frame);
          }
          const delta = readFrame(frame);
          reachedTokenLimit ||= delta.reachedTokenLimit === true;
          usage = delta.usage ?? usage;
          if (delta.text) {
            if (firstTokenMs === undefined && delta.text.trim()) {
              firstTokenMs = Math.max(0, Math.round(performance.now() - startedAt));
            }
            yield { type: 'text', text: delta.text };
          }
        }
        if (signal.aborted) return;
        if (firstTokenMs === undefined) {
          throw new ProviderFailure('server', { reason: reachedTokenLimit ? 'token-limit' : 'empty-completion' });
        }
        yield {
          type: 'done',
          ...(usage ? { usage } : {}),
          firstTokenMs,
        };
      } catch (cause) {
        if (!signal.aborted) yield { type: 'error', error: asProviderFailure(cause, signal).error };
      }
    },
  };
}
