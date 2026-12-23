import { redactSecrets } from '@/src/docs/safety';
import { connectionIdentity, settingsGate } from '@/src/core/consent';
import { GENERATE_PORT } from '@/src/core/contracts';
import type {
  ContextQuery,
  GeneratePortRequest,
  GeneratePortResponse,
  GenerateRequest,
  ModelInfo,
  ImageAttachment,
  ProviderConfig,
  ProviderError,
  ProviderId,
  Settings,
  TokenUsage,
  Utterance,
} from '@/src/core/contracts';
import { holdWorker } from '@/src/core/keep-alive';
import { isMeetingPageUrl } from '@/src/core/runtime-messages';
import { credentialsUnreadable } from '@/src/core/settings-credentials';
import { streamWithContextOverflowRetry, type AttachContextResult, type ContextSnapshot } from '@/src/docs/service';
import { wantsCompactPrompt } from '@/src/engine/compact';
import { buildAnswerPrompt } from '@/src/prompts/answer';
import { buildScreenPrompt } from '@/src/prompts/screen';
import { ensureFreshChatGptConfig } from './chatgpt-auth';
import type { ChatGptRateLimit } from './chatgpt-usage';
import { asProviderFailure, CONTEXT_CHANGED_ERROR, ProviderFailure, reconnectFailure } from './errors';
import { streamGeminiWithFallback, usesGeminiFallback } from './gemini-fallback';
import { catalogAllowsImages, streamWithImageFallback, visionUnsupported, withoutImages } from './images';
import { createProvider } from './index';
import { supportsThink } from './latency-profile';
import { destinationAllowed, destinationOf, type RunDestination } from './run-destination';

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
/** One screenshot per screen question. */
const MAX_IMAGES = 1;
/** Base64 characters per image: about 3 MB of JPEG, far above a downscaled screenshot (see screen-capture). */
const MAX_IMAGE_CHARS = 4_000_000;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function buildImages(value: unknown): ImageAttachment[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_IMAGES) throw new ProviderFailure('bad-request');
  return value.map((image: Partial<ImageAttachment> | null) => {
    const data = image?.data;
    if (image?.mimeType !== 'image/jpeg' || typeof data !== 'string' || !data || data.length > MAX_IMAGE_CHARS ||
        data.length % 4 !== 0 || !BASE64.test(data)) {
      throw new ProviderFailure('bad-request');
    }
    return { mimeType: image.mimeType, data };
  });
}

const MAX_CONTEXT_QUERY_CHARS = 1500;
const MAX_CONTEXT_TOPIC_CHARS = 300;

function buildContextQuery(value: unknown): ContextQuery | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ProviderFailure('bad-request');
  const raw = value as Partial<ContextQuery>;
  if (raw.path !== 'answer' && raw.path !== 'screen') throw new ProviderFailure('bad-request');
  if (typeof raw.primary !== 'string') throw new ProviderFailure('bad-request');
  const primary = raw.primary.trim().slice(0, MAX_CONTEXT_QUERY_CHARS);
  if (!primary) throw new ProviderFailure('bad-request');
  if (raw.secondary !== undefined && typeof raw.secondary !== 'string') throw new ProviderFailure('bad-request');
  if (raw.topic !== undefined && typeof raw.topic !== 'string') throw new ProviderFailure('bad-request');
  if (raw.compact !== undefined && typeof raw.compact !== 'boolean') throw new ProviderFailure('bad-request');
  if (raw.allowSelfTarget !== undefined && typeof raw.allowSelfTarget !== 'boolean') {
    throw new ProviderFailure('bad-request');
  }
  if (raw.utteranceId !== undefined && (typeof raw.utteranceId !== 'string' || raw.utteranceId.length > 128)) {
    throw new ProviderFailure('bad-request');
  }
  const secondary = raw.secondary?.trim().slice(0, MAX_CONTEXT_QUERY_CHARS);
  const topic = raw.topic?.trim().slice(0, MAX_CONTEXT_TOPIC_CHARS);
  return {
    path: raw.path,
    ...(raw.path === 'answer' && raw.automatic === true ? { automatic: true } : {}),
    ...(raw.path === 'answer' && raw.utteranceId ? { utteranceId: raw.utteranceId } : {}),
    primary,
    ...(secondary ? { secondary } : {}),
    ...(topic ? { topic } : {}),
    ...(raw.compact ? { compact: true } : {}),
    ...(raw.path === 'answer' && raw.allowSelfTarget ? { allowSelfTarget: true } : {}),
  };
}

function parsePayload(content: string): Record<string, unknown> {
  try {
    return JSON.parse(content) as Record<string, unknown>;
  } catch {
    throw new ProviderFailure('bad-request');
  }
}

function payloadUserName(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function payloadTranscript(value: unknown, idPrefix: string): Utterance[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((u): u is { speaker?: unknown; text?: unknown; isSelf?: unknown } => Boolean(u && typeof u === 'object'))
    .slice(-20)
    .map((u, idx) => ({
      id: `${idPrefix}-${idx}`,
      speaker: typeof u.speaker === 'string' ? u.speaker : '',
      text: typeof u.text === 'string' ? u.text : '',
      isSelf: u.isSelf === true,
      startedAt: idx,
      updatedAt: idx,
      final: true,
    }));
}

/**
 * Validates that a context-bearing meeting port request carries a genuine meeting task payload
 * and rebuilds its system prompt in the background (never appending `contextGuard` to a
 * caller-supplied system prompt).
 */
function rebuildTrustedMeetingRequest(
  baseRequest: GenerateRequest,
  query: ContextQuery,
  config: ProviderConfig,
  settings: GenerationSettings,
): GenerateRequest {
  if (baseRequest.messages.length !== 2) throw new ProviderFailure('bad-request');
  const [sysMsg, userMsg] = baseRequest.messages;
  if (sysMsg?.role !== 'system' || userMsg?.role !== 'user') throw new ProviderFailure('bad-request');

  const compact = wantsCompactPrompt(config) || query.compact === true;
  const answerLanguage = settings.answerLanguage ?? baseRequest.answerLanguage ?? 'auto';
  // The compact transcript has no structured turns, and a long history may have
  // been trimmed. Keep the validated language resolved from the original turns
  // as the fallback for an ambiguous follow-up.
  const language = (answerLanguage === 'auto' ? baseRequest.answerLanguage : undefined) ?? settings.language ?? 'en';
  const style = settings.style ?? 'short';
  const meetingTopic = settings.meetingTopic ?? query.topic ?? '';

  if (query.path === 'answer') {
    let targetText: string;
    let speaker: string;
    let localUserName: string | undefined;
    let isSelf: boolean;
    let transcript: Utterance[] = [];

    const trimmed = userMsg.content.trim();
    if (trimmed.startsWith('{')) {
      const parsed = parsePayload(trimmed);
      const target = parsed.target as { text?: unknown; speaker?: unknown; isSelf?: unknown } | undefined;
      if (!target || typeof target.text !== 'string' || !target.text.trim()) {
        throw new ProviderFailure('bad-request');
      }
      targetText = target.text.trim();
      speaker = typeof target.speaker === 'string' ? target.speaker : '';
      isSelf = target.isSelf === true;
      localUserName = payloadUserName(parsed.localUserName);
      transcript = payloadTranscript(parsed.transcript, 't');
    } else {
      // Compact answer prompt format: lines ending with `Target: <speaker>: <question>`.
      const targetMatch = /(?:^|\n)Target(\s*\(self\))?:\s*([^:\n]*):\s*(.+)$/u.exec(trimmed);
      if (!targetMatch || !targetMatch[3]?.trim()) {
        throw new ProviderFailure('bad-request');
      }
      isSelf = Boolean(targetMatch[1]);
      speaker = targetMatch[2]?.trim() ?? '';
      targetText = targetMatch[3].trim();
      const localMatch = /(?:^|\n)Local user:\s*([^\n]+)/u.exec(trimmed);
      if (localMatch?.[1]?.trim()) localUserName = localMatch[1].trim();
    }

    const rebuilt = buildAnswerPrompt({
      question: {
        utteranceId: 'target',
        speaker,
        question: targetText,
        confidence: 1,
        speculative: false,
      },
      transcript: [
        ...transcript,
        { id: 'target', speaker, text: targetText, isSelf, startedAt: 0, updatedAt: 0, final: true },
      ],
      language,
      answerLanguage,
      style,
      meetingTopic,
      ...(localUserName ? { localUserName } : {}),
      compact,
      // Same rule as the meeting orchestrator: a manual answer, or self speech the user did not ignore.
      allowSelfTarget: query.allowSelfTarget === true || settings.ignoreSelf === false,
    });
    return {
      ...baseRequest,
      messages: [rebuilt[0]!, userMsg],
    };
  }

  // Screen question path: must be a valid JSON meeting screen payload.
  const parsed = parsePayload(userMsg.content.trim());
  const hasScreenText = typeof parsed.screenText === 'string' && parsed.screenText.trim().length > 0;
  const hasImage = Boolean(baseRequest.images?.length);
  const hasTranscript = Array.isArray(parsed.transcript) && parsed.transcript.length > 0;
  if (typeof parsed.request !== 'string' || (!hasScreenText && !hasImage && !hasTranscript)) {
    throw new ProviderFailure('bad-request');
  }
  const localUserName = payloadUserName(parsed.localUserName);
  const rebuilt = buildScreenPrompt({
    transcript: payloadTranscript(parsed.transcript, 's'),
    language,
    answerLanguage,
    style,
    meetingTopic,
    ...(localUserName ? { localUserName } : {}),
    compact,
    ...(hasScreenText ? { screenText: { question: query.primary, options: [], multiSelect: false } } : {}),
    image: hasImage,
  });
  return {
    ...baseRequest,
    messages: [rebuilt[0]!, userMsg],
  };
}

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
  if (answerLanguage !== undefined && answerLanguage !== 'ru' && answerLanguage !== 'uk' && answerLanguage !== 'en') {
    throw new ProviderFailure('bad-request');
  }
  const images = buildImages(input.images);
  if (input.imageOptional !== undefined && typeof input.imageOptional !== 'boolean') throw new ProviderFailure('bad-request');
  if (
    input.expectedDestination !== undefined &&
    (typeof input.expectedDestination !== 'string' || !input.expectedDestination || input.expectedDestination.length > 128)
  ) {
    throw new ProviderFailure('bad-request');
  }
  const contextQuery = buildContextQuery(input.contextQuery);
  return {
    messages, maxTokens: Math.min(maxTokens, MAX_OUTPUT_TOKENS), temperature,
    ...(answerLanguage ? { answerLanguage } : {}),
    ...(input.expectedDestination ? { expectedDestination: input.expectedDestination } : {}),
    ...(images ? { images, ...(input.imageOptional ? { imageOptional: true } : {}) } : {}),
    // Never accept caller-supplied `contextBlock`: only the trusted background resolver may attach documents.
    ...(contextQuery ? { contextQuery } : {}),
  };
}

/** Meet, or a Zoom web client frame (the only pages the meeting content scripts run on). */
function isMeetingSender(url?: string): boolean {
  try {
    return new URL(url ?? '').protocol === 'https:' && isMeetingPageUrl(url);
  } catch {
    return false;
  }
}

export type BackgroundContextResolver = (params: {
  request: GenerateRequest;
  query: ContextQuery;
  config: ProviderConfig;
  settings: GenerationSettings;
  modelOverride?: string;
  expectedSnapshot?: ContextSnapshot;
  signal: AbortSignal;
}) => Promise<AttachContextResult>;

export interface GeneratePortServerOptions {
  /** Refuses a page whose site access the user removed (see src/zoom/access-guard.ts). */
  allowsPage?: (sender: GeneratePort['sender']) => Promise<boolean>;
  resolveContext?: BackgroundContextResolver;
  /** Re-verifies an attached context snapshot before each provider attempt. */
  verifyContextSnapshot?: (
    snapshot: NonNullable<AttachContextResult['snapshot']>,
    settings: GenerationSettings,
  ) => Promise<boolean>;
  onAnswerComplete?: (info: { providerId: ProviderId; tabId: number; usage?: TokenUsage }) => Promise<void> | void;
  onRateLimit?: (info: { providerId: ProviderId; tabId: number; rateLimit: ChatGptRateLimit }) => Promise<void> | void;
  onGeminiCatalogRefresh?: (models: ModelInfo[], fetchedAt: number, config: ProviderConfig) => Promise<void> | void;
  onProviderError?: (code: ProviderError['code'], reason?: ProviderError['reason']) => Promise<void> | void;
  onFirstToken?: (ms: number) => Promise<void> | void;
}

function runSideEffect(label: string, effect: () => Promise<void> | void) {
  void Promise.resolve().then(effect).catch(() => console.warn(`[Studios] ${label} failed`));
}

export type GenerationSettings = Pick<Settings, 'provider' | 'consents'> &
  Partial<Pick<Settings, 'answerMode' | 'language' | 'answerLanguage' | 'style' | 'meetingTopic' | 'ignoreSelf'>>;

interface ActiveGeneration {
  url: string | undefined;
  evict(error?: ProviderError): void;
  destination?: RunDestination;
  hasContext?: boolean;
}

interface GeneratePortServer {
  (port: GeneratePort): void;
  abortAll(error: ProviderError): void;
  abortRevoked(settings: Pick<Settings, 'provider' | 'connections' | 'consents'>, error: ProviderError): void;
  /** Aborts the generations of matching pages. */
  abortPages(matches: (url: string | undefined) => boolean): void;
  /** Aborts any active generation bound to context documents when activation/revision changes. */
  abortContextChanged(): void;
}

export function gateError(reason: 'consent-required'): ProviderError {
  return new ProviderFailure('bad-request', { reason }).error;
}

// Read the connection and consent together so a concurrent settings change cannot mix the two.
export function createGeneratePortServer(
  resolveSettings: (signal: AbortSignal) => GenerationSettings | Promise<GenerationSettings>,
  options?: GeneratePortServerOptions,
): GeneratePortServer {
  const activeByTab = new Map<number, ActiveGeneration[]>();

  const serve = (port: GeneratePort) => {
    if (port.name !== GENERATE_PORT) return;
    const senderTabId = port.sender?.tab?.id;
    if (senderTabId === undefined || !Number.isInteger(senderTabId) || senderTabId < 0 || !isMeetingSender(port.sender?.url)) {
      port.disconnect();
      return;
    }
    const tabId = senderTabId;

    const controller = new AbortController();
    const { signal } = controller;
    let requestId: string | undefined;
    const activeEntry: ActiveGeneration = { url: port.sender?.url, evict };

    function detach() {
      const active = activeByTab.get(tabId);
      const index = active?.indexOf(activeEntry) ?? -1;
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
      // The detail holds only an HTTP status and fixed error codes (see failureDetail).
      console.warn(redactSecrets(`[Studios] ${stage} failed (${reason}${error.detail ? `, ${error.detail}` : ''})`).text);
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
      const releaseWorker = holdWorker();
      try {
        let request = buildRequest(value);
        const active = activeByTab.get(tabId) ?? [];
        while (active.length >= MAX_GENERATIONS_PER_TAB) active.shift()!.evict();
        active.push(activeEntry);
        activeByTab.set(tabId, active);
        // Checked once this run can be aborted, so access removed at the same time cannot slip through.
        if (options?.allowsPage && !(await options.allowsPage(port.sender))) throw new ProviderFailure('bad-request');
        if (signal.aborted) return;
        const settings = await resolveSettings(signal);
        if (signal.aborted) return;
        const gate = settingsGate(settings);
        if (gate === 'consent-required') {
          throw new ProviderFailure('bad-request', { reason: gate });
        }
        const resolved = settings.provider;
        if (gate !== 'active' || !resolved?.model.trim()) throw new ProviderFailure('bad-request');
        if (request.expectedDestination && request.expectedDestination !== connectionIdentity(resolved)) {
          throw new ProviderFailure('bad-request', { reason: 'consent-required' });
        }
        activeEntry.destination = destinationOf(resolved);
        providerStarted = true;
        if (credentialsUnreadable(resolved)) throw reconnectFailure();
        if (request.images && !catalogAllowsImages(resolved)) {
          // The prompt also has the text read from the image: a text-only model answers from that.
          if (!request.imageOptional) throw visionUnsupported();
          request = withoutImages(request);
        }
        stage = 'Provider credential refresh';
        const config = await ensureFreshChatGptConfig(resolved, signal);
        if (signal.aborted) return;
        stage = 'Provider generation';
        if (settings.answerMode === 'think' && supportsThink(config)) request.answerMode = 'think';

        const { contextQuery, ...cleanRequest } = request;
        const rawBaseRequest: GenerateRequest = { ...cleanRequest, model: config.model };
        // For context-carrying meeting requests, validate the meeting payload and rebuild the
        // trusted system prompt in the background (never append contextGuard to caller system prompts).
        const baseRequest: GenerateRequest = contextQuery
          ? rebuildTrustedMeetingRequest(rawBaseRequest, contextQuery, config, settings)
          : rawBaseRequest;
        const attached: AttachContextResult =
          contextQuery && options?.resolveContext
            ? await options.resolveContext({
                request: baseRequest,
                query: contextQuery,
                config,
                settings,
                signal,
              })
            : { request: baseRequest, baseRequest, sourceCount: 0, attached: false };
        if (signal.aborted) return;
        if (attached.attached) {
          activeEntry.hasContext = true;
        }

        const beforeAttempt =
          attached.attached && attached.snapshot && options?.verifyContextSnapshot
            ? async () => {
                if (signal.aborted) return false;
                const live = await Promise.resolve(resolveSettings(signal)).catch(() => null);
                if (!live || signal.aborted) return false;
                return options.verifyContextSnapshot!(attached.snapshot!, live);
              }
            : undefined;

        const open = (attempt: GenerateRequest) => (usesGeminiFallback(config)
          ? streamGeminiWithFallback(config, attempt, signal, {
              createProvider: (cfg, onGeminiRateLimit) => createProvider(cfg, { onGeminiRateLimit }),
              saveCatalog: options?.onGeminiCatalogRefresh
                ? async (models, fetchedAt) => {
                    await options.onGeminiCatalogRefresh?.(models, fetchedAt, config);
                  }
                : undefined,
              beforeAttempt,
              // Re-pack context per candidate model/mode (e.g. Fast fallback) — never restore dropped evidence.
              prepareAttempt:
                attempt.contextBlock && contextQuery && options?.resolveContext && attached.snapshot
                  ? async (candidateModel, candidateRequest) => {
                      const candidateBase: GenerateRequest = {
                        ...baseRequest,
                        model: candidateModel,
                        answerMode: candidateRequest.answerMode,
                        images: candidateRequest.images,
                        imageOptional: candidateRequest.imageOptional,
                      };
                      const repacked = await options.resolveContext!({
                        request: candidateBase,
                        query: contextQuery,
                        config,
                        settings,
                        modelOverride: candidateModel,
                        expectedSnapshot: attached.snapshot,
                        signal,
                      });
                      return {
                        request: repacked.request,
                        contextSourceCount: repacked.attached ? repacked.sourceCount : 0,
                      };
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
              return provider.stream({ ...attempt, model: config.model }, signal);
            })());
        const openWithImages = (attempt: GenerateRequest) => streamWithImageFallback(attempt, (a) => open({ ...a, model: config.model }));
        const stream = streamWithContextOverflowRetry(attached, openWithImages, signal, { beforeAttempt });

        const started = performance.now();
        let firstTokenMs: number | undefined;
        for await (const chunk of stream) {
          if (signal.aborted) return;
          if (chunk.type === 'error') {
            fail(chunk.error);
            return;
          }
          const safeCount =
            typeof chunk.contextSourceCount === 'number' && Number.isInteger(chunk.contextSourceCount) && chunk.contextSourceCount > 0
              ? chunk.contextSourceCount
              : undefined;
          if (chunk.type === 'done') {
            const ttft = firstTokenMs ?? chunk.firstTokenMs;
            runSideEffect('Recording a completed answer', () =>
              options?.onAnswerComplete?.({ providerId: config.id, tabId, usage: chunk.usage }),
            );
            send({
              requestId: id,
              chunk: {
                type: 'done',
                ...(chunk.usage !== undefined ? { usage: chunk.usage } : {}),
                ...(ttft !== undefined ? { firstTokenMs: ttft } : {}),
                model: chunk.model ?? config.model,
                ...(chunk.fallback !== undefined ? { fallback: chunk.fallback } : {}),
                ...(safeCount !== undefined ? { contextSourceCount: safeCount } : {}),
              },
            });
            return;
          }
          if (firstTokenMs === undefined && chunk.text.trim()) {
            const ms = Math.max(0, Math.round(performance.now() - started));
            firstTokenMs = ms;
            if (options?.onFirstToken) runSideEffect('Recording first token', () => options.onFirstToken?.(ms));
          }
          send({
            requestId: id,
            chunk: {
              type: 'text',
              text: chunk.text,
              model: chunk.model ?? config.model,
              ...(chunk.fallback !== undefined ? { fallback: chunk.fallback } : {}),
              ...(safeCount !== undefined ? { contextSourceCount: safeCount } : {}),
            },
          });
          if (signal.aborted) return;
        }
        throw new ProviderFailure('server');
      } catch (cause) {
        fail(asProviderFailure(cause, signal).error);
      } finally {
        releaseWorker();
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

  /** Evicting changes the lists, so this walks copies of them. */
  function* activeEntries() {
    for (const active of [...activeByTab.values()]) yield* [...active];
  }

  return Object.assign(serve, {
    abortAll(error: ProviderError) {
      for (const entry of activeEntries()) entry.evict(error);
    },
    abortRevoked(settings: Pick<Settings, 'provider' | 'connections' | 'consents'>, error: ProviderError) {
      const gateActive = settingsGate(settings) === 'active';
      for (const entry of activeEntries()) {
        const allowed = entry.destination ? destinationAllowed(entry.destination, settings) : gateActive;
        if (!allowed) entry.evict(error);
      }
    },
    abortPages(matches: (url: string | undefined) => boolean) {
      for (const entry of activeEntries()) if (matches(entry.url)) entry.evict();
    },
    abortContextChanged() {
      for (const entry of activeEntries()) {
        if (entry.hasContext) entry.evict({ ...CONTEXT_CHANGED_ERROR });
      }
    },
  });
}
