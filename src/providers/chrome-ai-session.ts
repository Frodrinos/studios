// API reference: https://developer.chrome.com/docs/ai/prompt-api, https://webmachinelearning.github.io/prompt-api/
import type {
  AnswerLanguage, ChatMessage, GenerateRequest, ImageAttachment, ProviderError, ProviderErrorCode, ProviderErrorReason, StreamChunk, TokenUsage,
} from '@/src/core/contracts';
import { PROVIDER_ERROR_MESSAGES } from '@/src/core/provider-error-messages';

export const CHROME_AI_MODEL = 'gemini-nano';

export const CHROME_AI_UNAVAILABLE = PROVIDER_ERROR_MESSAGES['chrome-ai-unavailable'];
export const CHROME_AI_NOT_DOWNLOADED = PROVIDER_ERROR_MESSAGES['chrome-ai-not-downloaded'];
export const CHROME_AI_DOWNLOADING = PROVIDER_ERROR_MESSAGES['chrome-ai-downloading'];

export type ChromeAiAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

// Minimal local typing of the Prompt API; TypeScript's DOM lib does not declare it.
type LanguageCode = AnswerLanguage;
interface LanguageModelExpected { type: 'text' | 'image'; languages?: LanguageCode[] }
interface LanguageModelCoreOptions {
  expectedInputs?: LanguageModelExpected[];
  expectedOutputs?: LanguageModelExpected[];
}
type LanguageModelMessage = Pick<ChatMessage, 'role' | 'content'>;
/** A multimodal user message: text and image parts (Prompt API "Multimodal capabilities"). */
interface LanguageModelContentMessage {
  role: 'user';
  content: Array<{ type: 'text'; value: string } | { type: 'image'; value: Blob }>;
}
type LanguageModelPrompt = string | LanguageModelMessage[] | LanguageModelContentMessage[];
interface LanguageModelCreateOptions extends LanguageModelCoreOptions {
  initialPrompts?: LanguageModelMessage[];
  signal?: AbortSignal;
}
export interface LanguageModelSession {
  promptStreaming(input: LanguageModelPrompt, options?: { signal?: AbortSignal }): ReadableStream<unknown>;
  clone?(options?: { signal?: AbortSignal }): Promise<LanguageModelSession>;
  destroy(): void;
  readonly contextUsage?: number;
  /** Deprecated name of `contextUsage`, extension contexts only. */
  readonly inputUsage?: number;
  measureContextUsage?(input: LanguageModelPrompt): Promise<number>;
  measureInputUsage?(input: LanguageModelPrompt): Promise<number>;
}
export interface LanguageModelApi {
  availability(options?: LanguageModelCoreOptions): Promise<ChromeAiAvailability>;
  create(options?: LanguageModelCreateOptions): Promise<LanguageModelSession>;
}

export function languageModelGlobal(): LanguageModelApi | undefined {
  const api = (globalThis as { LanguageModel?: Partial<LanguageModelApi> }).LanguageModel;
  return typeof api?.availability === 'function' && typeof api.create === 'function' ? (api as LanguageModelApi) : undefined;
}

/**
 * Chrome warns about every availability() or create() call without an output language. Russian and
 * Ukrainian are not supported output languages, so probes and the fallback session declare English;
 * the system prompt still asks for the answer language.
 */
const SUPPORTED_OUTPUT: LanguageModelExpected = { type: 'text', languages: ['en'] };

/** Options for a plain "is the model there" check. */
export const CHROME_AI_PROBE: LanguageModelCoreOptions = { expectedOutputs: [SUPPORTED_OUTPUT] };

class ChromeAiFailure extends Error {
  constructor(readonly error: ProviderError) {
    super(error.message);
  }
}

function failure(code: ProviderErrorCode, reason: ProviderErrorReason, detail: string): ChromeAiFailure {
  return new ChromeAiFailure({ code, reason, message: PROVIDER_ERROR_MESSAGES[reason], detail });
}

export function availabilityError(state: Exclude<ChromeAiAvailability, 'available'>): ProviderError {
  if (state === 'downloadable') return { code: 'bad-request', reason: 'chrome-ai-not-downloaded', message: CHROME_AI_NOT_DOWNLOADED, detail: state };
  if (state === 'downloading') return { code: 'server', reason: 'chrome-ai-downloading', message: CHROME_AI_DOWNLOADING, detail: state };
  return { code: 'bad-request', reason: 'chrome-ai-unavailable', message: CHROME_AI_UNAVAILABLE, detail: 'unavailable' };
}

const EXCEPTIONS: Record<string, [ProviderErrorCode, ProviderErrorReason]> = {
  QuotaExceededError: ['bad-request', 'chrome-ai-prompt-too-long'],
  NotAllowedError: ['bad-request', 'chrome-ai-unavailable'],
  NotSupportedError: ['bad-request', 'chrome-ai-failed'],
  NetworkError: ['network', 'chrome-ai-failed'],
  InvalidStateError: ['server', 'chrome-ai-failed'],
  OperationError: ['server', 'chrome-ai-failed'],
  UnknownError: ['server', 'chrome-ai-failed'],
};

/** Maps Prompt API DOMExceptions by name only: their messages are not meant for display. */
export function toChromeAiError(cause: unknown): ProviderError {
  if (cause instanceof ChromeAiFailure) return cause.error;
  const name = (cause as { name?: unknown } | null)?.name;
  if (name === 'AbortError') return { code: 'aborted', message: 'The provider request was cancelled.' };
  const known = typeof name === 'string' && Object.hasOwn(EXCEPTIONS, name);
  const [code, reason] = known ? EXCEPTIONS[name]! : ['unknown', 'chrome-ai-failed'] as const;
  return { code, reason, message: PROVIDER_ERROR_MESSAGES[reason], detail: known ? name : 'chrome-ai' };
}

function abortError(): Error {
  return new DOMException('Aborted', 'AbortError');
}

function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

function scriptLanguage(text: string): LanguageCode {
  if (/[іїєґ]/iu.test(text)) return 'uk';
  return /\p{Script=Cyrillic}/u.test(text) ? 'ru' : 'en';
}

export function expectedAnswerLanguage(system: string, input: string, resolved?: AnswerLanguage): LanguageCode {
  if (resolved) return resolved;
  const named = /\b(?:answer|reply|respond|write)\b[^.\n]{0,60}?\bin\s+(russian|ukrainian|english)\b/i.exec(system)?.[1];
  if (named?.toLowerCase() === 'english') return 'en';
  if (named) return named.toLowerCase() === 'ukrainian' ? 'uk' : 'ru';
  return scriptLanguage(input);
}

interface Plan {
  options: LanguageModelCoreOptions;
  /** True when the answer language could not be declared and Nano runs with the English fallback output. */
  languageFallback: boolean;
}

// Chrome does not advertise Russian or Ukrainian. Fall back to a supported output and check the output script.
async function resolvePlan(api: LanguageModelApi, system: string, input: string, answer: LanguageCode): Promise<Plan> {
  const inputs = [...new Set<LanguageCode>([scriptLanguage(system), scriptLanguage(input), 'en'])];
  const declared: LanguageModelCoreOptions = {
    expectedInputs: [{ type: 'text', languages: inputs }],
    expectedOutputs: [{ type: 'text', languages: [answer] }],
  };
  if (answer !== 'en' && (await api.availability(declared)) === 'available') return { options: declared, languageFallback: false };
  const state = await api.availability(CHROME_AI_PROBE);
  if (state !== 'available') throw new ChromeAiFailure(availabilityError(state));
  return { options: CHROME_AI_PROBE, languageFallback: answer !== 'en' };
}

// A repeated prefix can be a delta or a cumulative update. Hold it until a third chunk disambiguates.
export function createChunkNormalizer() {
  let mode: 'delta' | 'cumulative' | undefined;
  let total = '';
  let held: string | undefined;
  return {
    push(chunk: unknown): string {
      if (typeof chunk !== 'string' || !chunk) return '';
      if (mode === 'cumulative') {
        if (chunk.length <= total.length) return '';
        const delta = chunk.slice(total.length);
        total = chunk;
        return delta;
      }
      if (mode === 'delta' || !total) {
        total += chunk;
        return chunk;
      }
      if (held === undefined) {
        if (chunk.length > total.length && chunk.startsWith(total)) {
          held = chunk;
          return '';
        }
        mode = 'delta';
        total += chunk;
        return chunk;
      }
      const cumulative = chunk.length > held.length && chunk.startsWith(held);
      const delta = cumulative ? chunk.slice(total.length) : held + chunk;
      mode = cumulative ? 'cumulative' : 'delta';
      total = cumulative ? chunk : total + delta;
      held = undefined;
      return delta;
    },
    // Treat an unconfirmed prefix as a delta when the stream ends.
    flush(): string {
      if (held === undefined) return '';
      const delta = held;
      held = undefined;
      total += delta;
      return delta;
    },
  };
}

const REPEAT_TAIL = /(.{1,40}?)\1{5,}$/su;
const REPEAT_MIN_CHARS = 80;
const LANGUAGE_SAMPLE_LETTERS = 80;
const MIN_CYRILLIC_SHARE = 0.1;

function createOutputGuard(checkLanguage: boolean) {
  let languageChecked = !checkLanguage;
  let checkedLength = 0;
  return (text: string) => {
    if (text.length - checkedLength >= 16) {
      checkedLength = text.length;
      const repeated = REPEAT_TAIL.exec(text.slice(-240));
      if (repeated && repeated[0].length >= REPEAT_MIN_CHARS) throw failure('server', 'chrome-ai-repetitive', 'repetition');
    }
    if (languageChecked) return;
    const prose = text.replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');
    const letters = prose.match(/\p{L}/gu)?.length ?? 0;
    if (letters < LANGUAGE_SAMPLE_LETTERS) return;
    languageChecked = true;
    const cyrillic = prose.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
    if (cyrillic / letters < MIN_CYRILLIC_SHARE) throw failure('bad-request', 'chrome-ai-wrong-language', 'output-language');
  };
}

function readOrAbort<T>(reader: ReadableStreamDefaultReader<T>, signal: AbortSignal) {
  return untilAborted(reader.read(), signal);
}

function contextUsage(session: LanguageModelSession): number | undefined {
  const value = session.contextUsage ?? session.inputUsage;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

async function measureUsage(session: LanguageModelSession, input: LanguageModelPrompt, before: number | undefined) {
  const measure = session.measureContextUsage ?? session.measureInputUsage;
  const after = contextUsage(session);
  if (before === undefined || after === undefined || typeof measure !== 'function') return undefined;
  const prompt = await measure.call(session, input).catch(() => undefined);
  if (typeof prompt !== 'number' || !Number.isFinite(prompt)) return undefined;
  const inputTokens = Math.round(before + prompt);
  return { inputTokens, outputTokens: Math.max(0, Math.round(after - inputTokens)) } satisfies TokenUsage;
}

function splitRequest(messages: ChatMessage[], contextBlock?: GenerateRequest['contextBlock']) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const rest = messages.filter((m) => m.role !== 'system').map(({ role, content }) => ({ role, content }));
  if (rest.length === 0) throw failure('bad-request', 'chrome-ai-failed', 'empty-prompt');
  const contextTurn = contextBlock ? rest.findIndex((m) => m.role === 'user') : -1;
  if (contextTurn >= 0 && contextBlock) {
    rest[contextTurn] = { ...rest[contextTurn]!, content: `${contextBlock.text}\n\n${rest[contextTurn]!.content}` };
  }
  const only = rest.length === 1 && rest[0]!.role === 'user' ? rest[0]!.content : undefined;
  return { system, input: only ?? rest, inputText: rest.map((m) => m.content).join('\n') };
}

/** Chrome has no output token limit; this caps runaway output at a generous size for `maxTokens`. */
const CHARS_PER_TOKEN = 4;
const DEFAULT_MAX_TOKENS = 2048;
const IDLE_MS = 5 * 60_000;
/** A session that takes images as well as text. Chrome says 'unavailable' when the model has no image input. */
export const CHROME_AI_IMAGE_INPUTS: LanguageModelCoreOptions = {
  expectedInputs: [{ type: 'text' }, { type: 'image' }],
  expectedOutputs: [SUPPORTED_OUTPUT],
};

function imageBlob(image: ImageAttachment): Blob {
  const bytes = Uint8Array.from(atob(image.data), (char) => char.charCodeAt(0));
  return new Blob([bytes], { type: image.mimeType });
}

/**
 * A one-off session for a screen question: the system prompt, then one user message with the text and the
 * images. It is not the cached text template, so images never stay in a reused context.
 */
async function imageSession(api: LanguageModelApi, request: GenerateRequest, signal: AbortSignal) {
  const state = await untilAborted(api.availability(CHROME_AI_IMAGE_INPUTS), signal);
  if (state === 'unavailable') throw failure('bad-request', 'vision-unsupported', 'image-input');
  if (state !== 'available') throw new ChromeAiFailure(availabilityError(state));
  const { system, inputText } = splitRequest(request.messages, request.contextBlock);
  const initialPrompts: LanguageModelMessage[] = system ? [{ role: 'system', content: system }] : [];
  const session = await untilAborted(api.create({ ...CHROME_AI_IMAGE_INPUTS, initialPrompts, signal }), signal);
  const input: LanguageModelContentMessage[] = [{
    role: 'user',
    content: [{ type: 'text', value: inputText }, ...request.images!.map((image) => ({ type: 'image' as const, value: imageBlob(image) }))],
  }];
  return { session, input, languageFallback: expectedAnswerLanguage(system, inputText, request.answerLanguage) !== 'en' };
}

export interface ChromeAiRunner {
  availability(signal?: AbortSignal): Promise<ChromeAiAvailability>;
  run(request: GenerateRequest, signal: AbortSignal): AsyncGenerator<StreamChunk>;
}

interface Template {
  key: string;
  ready: Promise<{ session: LanguageModelSession; languageFallback: boolean }>;
}

// Clone the system-prompt session so Nano only processes that prompt once.
export function createChromeAiRunner(api: LanguageModelApi): ChromeAiRunner {
  let template: Template | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let running = 0;

  function drop(entry: Template | undefined) {
    if (!entry || template !== entry) return;
    template = undefined;
    void entry.ready.then(({ session }) => session.destroy(), () => {});
  }

  function templateFor(system: string, inputText: string, resolved: AnswerLanguage | undefined): Template {
    const answer = expectedAnswerLanguage(system, inputText, resolved);
    const key = JSON.stringify([system, answer, scriptLanguage(inputText)]);
    if (template?.key === key) return template;
    drop(template);
    const entry: Template = {
      key,
      ready: (async () => {
        const plan = await resolvePlan(api, system, inputText, answer);
        const initialPrompts: LanguageModelMessage[] = system ? [{ role: 'system', content: system }] : [];
        const session = await api.create({ ...plan.options, initialPrompts });
        return { session, languageFallback: plan.languageFallback };
      })(),
    };
    entry.ready.catch(() => drop(entry));
    template = entry;
    return entry;
  }

  /** A clone of the template session, or the template itself (used once) when clone() is missing. */
  async function templateSession(entry: Template, base: LanguageModelSession, signal: AbortSignal): Promise<LanguageModelSession> {
    if (typeof base.clone === 'function') {
      const cloning = base.clone({ signal });
      // A clone that resolves after an abort is never used: destroy it.
      cloning.then((clone) => { if (signal.aborted) clone.destroy(); }, () => {});
      return untilAborted(cloning, signal).catch((cause: unknown) => {
        if (!signal.aborted) drop(entry);
        throw cause;
      });
    }
    // Without clone() the session would keep this answer in its context: use it once.
    if (template === entry) template = undefined;
    return base;
  }

  return {
    async availability(signal) {
      return untilAborted(api.availability(CHROME_AI_PROBE), signal);
    },
    async *run(request, signal) {
      if (signal.aborted) return;
      const startedAt = performance.now();
      clearTimeout(idleTimer);
      running++;
      let session: LanguageModelSession | undefined;
      let reader: ReadableStreamDefaultReader<unknown> | undefined;
      try {
        let input: LanguageModelPrompt;
        let languageFallback: boolean;
        if (request.images?.length) {
          const created = await imageSession(api, request, signal);
          session = created.session;
          input = created.input;
          languageFallback = created.languageFallback;
        } else {
          const split = splitRequest(request.messages, request.contextBlock);
          input = split.input;
          const entry = templateFor(split.system, split.inputText, request.answerLanguage);
          const ready = await untilAborted(entry.ready, signal);
          languageFallback = ready.languageFallback;
          session = await templateSession(entry, ready.session, signal);
        }
        const before = contextUsage(session);
        reader = session.promptStreaming(input, { signal }).getReader();
        const normalizer = createChunkNormalizer();
        const guard = createOutputGuard(languageFallback);
        const maxChars = (request.maxTokens ?? DEFAULT_MAX_TOKENS) * CHARS_PER_TOKEN;
        let text = '';
        let firstTokenMs: number | undefined;
        for (;;) {
          const { done, value } = await readOrAbort(reader, signal);
          if (signal.aborted) return;
          const delta = done ? normalizer.flush() : normalizer.push(value);
          if (delta) {
            text += delta;
            guard(text);
            if (firstTokenMs === undefined && delta.trim()) {
              firstTokenMs = Math.max(0, Math.round(performance.now() - startedAt));
            }
            yield { type: 'text', text: delta };
            if (signal.aborted) return;
          }
          if (done || text.length >= maxChars) break;
        }
        if (firstTokenMs === undefined) {
          const reason = text.length >= maxChars ? 'token-limit' : 'empty-completion';
          throw new ChromeAiFailure({ code: 'server', reason, message: PROVIDER_ERROR_MESSAGES[reason] });
        }
        const usage = request.images?.length ? undefined : await measureUsage(session, input, before);
        if (signal.aborted) return;
        yield { type: 'done', ...(usage ? { usage } : {}), firstTokenMs };
      } catch (cause) {
        if (!signal.aborted) yield { type: 'error', error: toChromeAiError(cause) };
      } finally {
        reader?.cancel().catch(() => {});
        session?.destroy();
        if (--running === 0 && template) {
          const idle = template;
          idleTimer = setTimeout(() => drop(idle), IDLE_MS);
        }
      }
    },
  };
}

const runners = new WeakMap<LanguageModelApi, ChromeAiRunner>();

export function chromeAiRunner(api: LanguageModelApi): ChromeAiRunner {
  let runner = runners.get(api);
  if (!runner) runners.set(api, (runner = createChromeAiRunner(api)));
  return runner;
}
