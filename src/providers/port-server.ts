import { settingsGate } from '@/src/core/consent';
import { GENERATE_PORT } from '@/src/core/contracts';
import type {
  GeneratePortRequest,
  GeneratePortResponse,
  GenerateRequest,
  ModelInfo,
  ProviderConfig,
  ProviderError,
  ProviderId,
  Settings,
  TokenUsage,
} from '@/src/core/contracts';
import { credentialsUnreadable } from '@/src/core/settings-credentials';
import { ensureFreshChatGptConfig } from './chatgpt-auth';
import type { ChatGptRateLimit } from './chatgpt-usage';
import { asProviderFailure, ProviderFailure, reconnectFailure } from './errors';
import { isPaidOnlyGeminiModel } from './gemini';
import { streamGeminiWithFallback } from './gemini-fallback';
import { createProvider } from './index';

interface PortEvent<Listener> {
  addListener(listener: Listener): void;
  removeListener(listener: Listener): void;
}

interface GeneratePort {
  name: string;
  sender?: { id?: string; url?: string; tab?: { id?: number } };
  onMessage: PortEvent<(message: unknown) => void>;
  onDisconnect: PortEvent<() => void>;
  postMessage(message: GeneratePortResponse): void;
  disconnect(): void;
}

const MAX_MESSAGES = 256;
// Keep the visible answer running until the next candidate produces text or a SKIP marker.
const MAX_GENERATIONS_PER_TAB = 2;
const MAX_INPUT_CHARS = 32_768;
const MAX_OUTPUT_TOKENS = 2048;

function buildRequest(value: unknown): Omit<GenerateRequest, 'model'> {
  const input = value as Partial<GenerateRequest> | null;
  if (!Array.isArray(input?.messages) || input.messages.length === 0 || input.messages.length > MAX_MESSAGES) {
    throw new ProviderFailure('bad-request');
  }

  const messages: GenerateRequest['messages'] = [];
  let inputChars = 0;
  for (const message of input.messages) {
    const role = message?.role;
    const content = message?.content;
    if ((role !== 'system' && role !== 'user' && role !== 'assistant') || typeof content !== 'string') {
      throw new ProviderFailure('bad-request');
    }
    inputChars += content.length;
    if (inputChars > MAX_INPUT_CHARS) throw new ProviderFailure('bad-request');
    messages.push({ role, content });
  }

  const { maxTokens = MAX_OUTPUT_TOKENS, temperature, answerLanguage } = input;
  if (!Number.isInteger(maxTokens) || maxTokens <= 0) throw new ProviderFailure('bad-request');
  if (temperature !== undefined && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)) {
    throw new ProviderFailure('bad-request');
  }
  if (answerLanguage !== undefined && answerLanguage !== 'ru' && answerLanguage !== 'uk') {
    throw new ProviderFailure('bad-request');
  }
  return {
    messages, maxTokens: Math.min(maxTokens, MAX_OUTPUT_TOKENS), temperature,
    ...(answerLanguage ? { answerLanguage } : {}),
  };
}

function isMeetSender(url?: string): boolean {
  try {
    const senderUrl = new URL(url ?? '');
    return senderUrl.protocol === 'https:' && senderUrl.origin === 'https://meet.google.com';
  } catch {
    return false;
  }
}

export interface GeneratePortServerOptions {
  onAnswerComplete?: (info: { providerId: ProviderId; tabId: number; usage?: TokenUsage }) => Promise<void> | void;
  onRateLimit?: (info: { providerId: ProviderId; tabId: number; rateLimit: ChatGptRateLimit }) => Promise<void> | void;
  onGeminiCatalogRefresh?: (models: ModelInfo[], fetchedAt: number, config: ProviderConfig) => Promise<void> | void;
  onProviderError?: (code: ProviderError['code'], reason?: ProviderError['reason']) => Promise<void> | void;
  onFirstToken?: (ms: number) => Promise<void> | void;
}

function runSideEffect(label: string, effect: () => Promise<void> | void) {
  void Promise.resolve().then(effect).catch(() => console.warn(`[Studios] ${label} failed`));
}

export type GenerationSettings = Pick<Settings, 'provider' | 'consents'>;

interface GeneratePortServer {
  (port: GeneratePort): void;
  abortAll(error: ProviderError): void;
}

const GATE_REASONS = { 'consent-required': 'consent-required' } as const;

export function gateError(gate: keyof typeof GATE_REASONS): ProviderError {
  return new ProviderFailure('bad-request', { reason: GATE_REASONS[gate] }).error;
}

// Read the connection and consent together so a concurrent settings change cannot mix the two.
export function createGeneratePortServer(
  resolveSettings: (signal: AbortSignal) => GenerationSettings | Promise<GenerationSettings>,
  options?: GeneratePortServerOptions,
): GeneratePortServer {
  const activeByTab = new Map<number, Array<(error?: ProviderError) => void>>();

  const serve = (port: GeneratePort) => {
    if (port.name !== GENERATE_PORT) return;
    const senderTabId = port.sender?.tab?.id;
    if (senderTabId === undefined || !Number.isInteger(senderTabId) || senderTabId < 0 || !isMeetSender(port.sender?.url)) {
      port.disconnect();
      return;
    }
    const tabId = senderTabId;

    const controller = new AbortController();
    const { signal } = controller;
    let requestId: string | undefined;

    function detach() {
      const active = activeByTab.get(tabId);
      const index = active?.indexOf(evict) ?? -1;
      if (index >= 0) active!.splice(index, 1);
      if (active?.length === 0) activeByTab.delete(tabId);
      port.onMessage.removeListener(onMessage);
      port.onDisconnect.removeListener(stop);
    }

    function stop() {
      controller.abort();
      detach();
    }

    function evict(error?: ProviderError) {
      if (error && requestId !== undefined) sendError(requestId, error, 'Generation');
      stop();
      try {
        port.disconnect();
      } catch {
        // Already closed.
      }
    }

    function send(message: GeneratePortResponse) {
      if (signal.aborted) return;
      try {
        port.postMessage(message);
      } catch {
        console.warn('[Studios] Could not deliver a generation chunk');
        stop();
      }
    }

    function sendError(id: string, error: ProviderError, stage: string) {
      if (signal.aborted) return;
      const reason = error.reason === 'host-permission' ? 'host permission missing' : error.code;
      console.warn(`[Studios] ${stage} failed (${reason}${error.detail ? `, ${error.detail}` : ''})`);
      send({ requestId: id, chunk: { type: 'error', error } });
    }

    async function generate(id: string, value: unknown) {
      let stage = 'Generation setup';
      let providerStarted = false;
      function fail(error: ProviderError) {
        if (signal.aborted) return;
        if (providerStarted && options?.onProviderError) {
          const { code, reason } = error;
          runSideEffect('Recording provider error', () => options.onProviderError?.(code, reason));
        }
        sendError(id, error, stage);
      }
      try {
        const request = buildRequest(value);
        const active = activeByTab.get(tabId) ?? [];
        while (active.length >= MAX_GENERATIONS_PER_TAB) active.shift()!();
        active.push(evict);
        activeByTab.set(tabId, active);
        const settings = await resolveSettings(signal);
        if (signal.aborted) return;
        const gate = settingsGate(settings);
        if (gate === 'consent-required') {
          throw new ProviderFailure('bad-request', { reason: GATE_REASONS[gate] });
        }
        const resolved = settings.provider;
        if (gate !== 'active' || !resolved?.model.trim()) throw new ProviderFailure('bad-request');
        providerStarted = true;
        if (credentialsUnreadable(resolved)) throw reconnectFailure();
        stage = 'Provider credential refresh';
        const config = await ensureFreshChatGptConfig(resolved, signal);
        if (signal.aborted) return;
        stage = 'Provider generation';
        const useGeminiFallback =
          config.id === 'gemini' &&
          config.autoFallback !== false &&
          !isPaidOnlyGeminiModel(config.model);

        const stream = useGeminiFallback
          ? streamGeminiWithFallback(config, request, signal, {
              createProvider: (cfg, onGeminiRateLimit) => createProvider(cfg, { onGeminiRateLimit }),
              saveCatalog: options?.onGeminiCatalogRefresh
                ? async (models, fetchedAt) => {
                    await options.onGeminiCatalogRefresh?.(models, fetchedAt, config);
                  }
                : undefined,
            })
          : (() => {
              const provider = options?.onRateLimit
                ? createProvider(config, {
                    onRateLimit: (rateLimit) => {
                      runSideEffect('Recording provider rate limits', () =>
                        options.onRateLimit?.({ providerId: config.id, tabId, rateLimit }),
                      );
                    },
                  })
                : createProvider(config);
              return provider.stream({ ...request, model: config.model }, signal);
            })();

        const started = performance.now();
        let firstTokenMs: number | undefined;
        for await (const chunk of stream) {
          if (signal.aborted) return;
          if (chunk.type === 'error') {
            fail(chunk.error);
            return;
          }
          if (chunk.type === 'done') {
            const ttft = firstTokenMs ?? chunk.firstTokenMs;
            runSideEffect('Recording a completed answer', () =>
              options?.onAnswerComplete?.({ providerId: config.id, tabId, usage: chunk.usage }),
            );
            send({ requestId: id, chunk: { ...chunk, ...(ttft !== undefined ? { firstTokenMs: ttft } : {}) } });
            return;
          }
          if (firstTokenMs === undefined && chunk.text.trim()) {
            const ms = Math.max(0, Math.round(performance.now() - started));
            firstTokenMs = ms;
            if (options?.onFirstToken) runSideEffect('Recording first token', () => options.onFirstToken?.(ms));
          }
          send({ requestId: id, chunk });
          if (signal.aborted) return;
        }
        throw new ProviderFailure('server');
      } catch (cause) {
        fail(asProviderFailure(cause, signal).error);
      } finally {
        detach();
      }
    }

    function onMessage(value: unknown) {
      const message = value as GeneratePortRequest | null;
      if (signal.aborted || typeof message?.requestId !== 'string' || !message.requestId || message.requestId.length > 128) return;
      if (message.type === 'abort' && message.requestId === requestId) stop();
      if (message.type !== 'start' || requestId !== undefined) return;
      requestId = message.requestId;
      void generate(requestId, message.request);
    }

    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(stop);
  };

  return Object.assign(serve, {
    abortAll(error: ProviderError) {
      for (const active of [...activeByTab.values()]) {
        for (const evict of [...active]) evict(error);
      }
    },
  });
}
