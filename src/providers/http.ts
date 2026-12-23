import type { AIProvider, GenerateRequest, ModelInfo, ProviderId, TokenUsage } from '@/src/core/contracts';
import { asProviderFailure, ProviderFailure, responseFailure } from './errors';
import { classifyStreamImageFailure } from './images';
import { hasHostPermission } from './permissions';
import { parseSse, streamInactivity } from './sse';

export type FailureMapper = (
  status: number,
  body: unknown,
  retryAfter: string | null,
  headers: Headers,
) => ProviderFailure | undefined | Promise<ProviderFailure | undefined>;

async function readErrorBody(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => '');
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export async function fetchProvider(
  url: string,
  init: RequestInit,
  onResponse?: (response: Response) => void,
  mapFailure?: FailureMapper,
): Promise<Response> {
  const allowed = await hasHostPermission(new URL(url).origin);
  init.signal?.throwIfAborted();
  if (!allowed) throw new ProviderFailure('bad-request', { reason: 'host-permission' });
  let headers: Headers;
  try {
    headers = new Headers(init.headers);
  } catch {
    // A key with characters no header can carry, such as Cyrillic letters. `fetch` would report it as a lost connection.
    throw new ProviderFailure('auth');
  }
  // Keep authorization headers, including Gemini's custom key header, at the selected endpoint.
  const response = await fetch(url, { ...init, headers, credentials: 'omit', redirect: 'error' });
  onResponse?.(response);
  if (!response.ok) {
    const body = await readErrorBody(response);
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

interface FrameResult {
  text?: string;
  usage?: TokenUsage;
  reachedTokenLimit?: boolean;
  /** A safety filter stopped the answer. The rest of the frame must not be shown. */
  blocked?: boolean;
  /** The model broke off, so the text so far is not a complete answer. */
  failed?: boolean;
}

export function createHttpProvider<T extends { error?: { code?: unknown } }>(
  id: ProviderId,
  displayName: string,
  loadModels: (signal?: AbortSignal) => Promise<ModelInfo[]>,
  generate: (request: GenerateRequest, signal: AbortSignal) => Promise<Response>,
  readFrame: (frame: T, request: GenerateRequest) => FrameResult,
  checkAccess: (signal?: AbortSignal) => Promise<unknown> = loadModels,
  mapFrameFailure?: (status: number, frame: T, request: GenerateRequest) => ProviderFailure | undefined,
  ownServer = false,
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
    async *stream(request, parent) {
      if (parent.aborted) return;
      const idle = streamInactivity(parent, request.answerMode === 'think', ownServer);
      const { signal } = idle;
      const startedAt = performance.now();
      let firstTokenMs: number | undefined;
      try {
        const response = await generate(request, signal);
        if (!response.body) throw new ProviderFailure('server');
        let usage: TokenUsage | undefined;
        let reachedTokenLimit = false;
        let failed = false;
        for await (const event of parseSse(response.body, signal, idle.reset)) {
          signal.throwIfAborted();
          if (!event.data.trim() && event.event !== 'error') continue;
          const frame = JSON.parse(event.data) as T;
          if (!frame || typeof frame !== 'object' || Array.isArray(frame)) throw new ProviderFailure('server');
          if (frame.error || event.event === 'error') {
            const code = frame.error?.code;
            const status = typeof code === 'number' && code >= 400 ? code : 500;
            throw classifyStreamImageFailure(request, status, frame) ??
              mapFrameFailure?.(status, frame, request) ??
              responseFailure(status, frame);
          }
          const delta = readFrame(frame, request);
          if (delta.blocked) {
            // Nothing is wrong with the model or the key: with no text on screen, ask to rephrase.
            throw firstTokenMs === undefined
              ? new ProviderFailure('server', { reason: 'empty-completion' }) : new ProviderFailure('bad-request');
          }
          failed ||= delta.failed === true;
          reachedTokenLimit ||= delta.reachedTokenLimit === true;
          usage = delta.usage ?? usage;
          if (delta.text) {
            if (firstTokenMs === undefined && delta.text.trim()) {
              firstTokenMs = Math.max(0, Math.round(performance.now() - startedAt));
            }
            yield { type: 'text', text: delta.text };
          }
        }
        signal.throwIfAborted();
        if (firstTokenMs === undefined) {
          throw new ProviderFailure('server', { reason: reachedTokenLimit ? 'token-limit' : 'empty-completion' });
        }
        if (failed) throw new ProviderFailure('server');
        yield {
          type: 'done',
          ...(usage ? { usage } : {}),
          firstTokenMs,
        };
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
