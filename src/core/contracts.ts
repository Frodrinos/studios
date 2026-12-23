/**
 * Types and constants shared by the modules. Modules talk to each other only through this file.
 *
 * Data flow (content script on the meeting page unless noted):
 *
 *   MeetingAdapter ──CaptionEvent──▶ UtteranceAssembler ──Utterance──▶ QuestionDetector
 *        (src/meet)                       (src/engine)                    (src/engine)
 *                                                                              │ QuestionCandidate
 *                                                                              ▼
 *   Overlay UI ◀──AnswerEvent── AnswerOrchestrator ──GenerateRequest (Port)──▶ background
 *    (src/ui)                       (src/engine)        uses src/prompts        AIProvider (src/providers)
 */

// Shared

/** Milliseconds since epoch (Date.now()). */
export type Timestamp = number;

/** Languages the assistant answers in. */
export type AnswerLanguage = 'ru' | 'uk' | 'en';
export type AnswerLanguageMode = AnswerLanguage | 'auto';

// Captions (src/meet)

/**
 * One caption block as currently shown by Meet. Meet rewrites the tail of a
 * block while the speaker talks, so the same `id` arrives many times with
 * growing/changing `text`.
 */
export interface CaptionSegment {
  /** Stable for the lifetime of one on-screen caption block. */
  id: string;
  /** Display name as Meet shows it. */
  speaker: string;
  /** True when the speaker is the local user ("You" / "Вы" / "Ви"). */
  isSelf: boolean;
  /** Full current text of the block (not a delta). */
  text: string;
  startedAt: Timestamp;
  updatedAt: Timestamp;
}

export type CaptionsStatus = 'on' | 'off' | 'unknown';

export type CaptionEvent =
  | { type: 'segment'; segment: CaptionSegment }
  /** The block left the screen; its text will not change anymore. */
  | { type: 'segment-removed'; segmentId: string; at: Timestamp }
  | { type: 'status'; status: CaptionsStatus; at: Timestamp };

/** A meeting platform integration. */
export interface MeetingAdapter {
  /** Start observing. Returns a function that stops observing. */
  start(onEvent: (event: CaptionEvent) => void): () => void;
  /**
   * The page moved to another call. Captions of the previous one that are still on the page are never emitted
   * again, and its local user name is forgotten. Call it while stopped, then `start` again.
   */
  endCall(): void;
  /**
   * The local user's display name as the meeting page shows it, or undefined when it cannot be read.
   * Feeds `PromptInput.localUserName`. Never logged or traced.
   */
  localUserName(): string | undefined;
}

// Engine (src/engine)

/** A deduplicated phrase by one speaker. */
export interface Utterance {
  id: string;
  speaker: string;
  isSelf: boolean;
  text: string;
  startedAt: Timestamp;
  updatedAt: Timestamp;
  /**
   * False while the speaker may still be talking. Becomes true after a pause,
   * a speaker change, or the caption block being removed.
   */
  final: boolean;
}

export interface UtteranceAssembler {
  push(event: CaptionEvent): void;
  /** Called with every new or changed utterance (partial and final). */
  onUtterance(listener: (utterance: Utterance) => void): () => void;
  /** Most recent utterances, oldest first, within `windowMs`. */
  transcript(windowMs: number): Utterance[];
  dispose(): void;
}

export interface QuestionCandidate {
  utteranceId: string;
  question: string;
  speaker: string;
  /** 0..1 */
  confidence: number;
  /** True when produced from a non-final utterance, for an early answer. */
  speculative: boolean;
}

export interface QuestionDetector {
  /** Returns a candidate when the utterance looks like a question to answer. */
  detect(utterance: Utterance, transcript: Utterance[]): QuestionCandidate | null;
}

// Prompts (src/prompts)

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type AnswerStyle = 'short' | 'detailed';

export type DetectorSensitivity = 'balanced' | 'max';

export interface PromptInput {
  question: QuestionCandidate;
  /** Recent transcript, oldest first. */
  transcript: Utterance[];
  /** Interface language and fallback for captions without language cues. */
  language: AnswerLanguage;
  answerLanguage: AnswerLanguageMode;
  style: AnswerStyle;
  /** Free-form context from the user, e.g. "Algorithms lecture" or "React interview". */
  meetingTopic: string;
  /**
   * The local user's display name as Meet shows it, when the adapter could read it. Lets the
   * prompt tell a question addressed to the user by name from one addressed to someone else.
   * Unknown or empty: treat name-addressed questions as possibly meant for the user.
   */
  localUserName?: string;
  /**
   * Small-context models (Chrome built-in AI, small local Ollama models): use a shorter system
   * prompt and a smaller transcript tail so the whole prompt stays within a few thousand tokens.
   * The orchestrator sets it from the active connection. Omitted or false: the full prompt.
   */
  compact?: boolean;
  /**
   * Answer the target even when it is the local user's own speech: set when "ignore my speech" is
   * off, or for a manual request (overlay button / hotkey). Omitted or false: a self target gets
   * SKIP_MARKER.
   */
  allowSelfTarget?: boolean;
}

/**
 * The model starts its reply with this marker when the input is not a question
 * worth answering. The orchestrator then drops the answer silently.
 */
export const SKIP_MARKER = '[SKIP]';

export type BuildAnswerPrompt = (input: PromptInput) => ChatMessage[];

/**
 * A screen question (the user asks about a screenshot of the meeting tab): the same context as
 * `PromptInput`, without a detected target. The model answers what the screen shows, or a recent
 * question from the captions using the screen.
 */
export type ScreenPromptInput = Omit<PromptInput, 'question' | 'allowSelfTarget'> & {
  /** Text read from the screenshot on the device (OCR), when any was found. */
  screenText?: ScreenText;
  /** A screenshot goes with the request (vision models); without it the model only gets `screenText`. */
  image: boolean;
};

export type BuildScreenPrompt = (input: ScreenPromptInput) => ChatMessage[];

// Providers (src/providers, run in the background service worker)

export type ProviderId =
  | 'chatgpt'
  | 'openrouter'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'groq'
  | 'deepseek'
  | 'openai-compatible'
  | 'ollama'
  | 'chrome-ai';

export interface ProviderConfig {
  id: ProviderId;
  /** API key or OAuth access token. Never logged, never in storage.sync. */
  apiKey?: string;
  /** OAuth refresh token (e.g. ChatGPT). Never logged, never in storage.sync or PublicSettings. */
  refreshToken?: string;
  /** Access token expiration timestamp in ms since epoch, when applicable. */
  expiresAt?: number;
  /** Required for 'openai-compatible' and 'ollama'; optional override otherwise. */
  baseUrl?: string;
  model: string;
  /** When the connection was last saved (ms since epoch); orders `Settings.connections`. */
  savedAt?: number;
  /** Automatically fall back across free-tier Gemini models on quota exhaustion. Defaults to true. */
  autoFallback?: boolean;
  /** Cached model catalog for this connection (never exposed in PublicSettings). */
  cachedModels?: { models: ModelInfo[]; fetchedAt: number };
}

export interface ModelInfo {
  id: string;
  label: string;
  /** Context window in tokens, if known. */
  contextTokens?: number;
  group?: string;
  recommended?: boolean;
  badges?: Array<'fast' | 'reasoning' | 'free' | 'preview' | 'paid'>;
  description?: string;
  /** Whether the OpenRouter catalog advertises free text requests. */
  free?: boolean;
  /** OpenRouter advertises high reasoning effort for this model. */
  highEffort?: boolean;
  /** The model accepts image input, from the provider catalog. Absent when the catalog does not say. */
  images?: boolean;
}

/**
 * A picture sent with one request (a screenshot of the meeting tab). It lives only in memory for that
 * request: never stored, logged or traced.
 */
export interface ImageAttachment {
  mimeType: 'image/jpeg';
  /** Base64 data without the `data:` prefix. */
  data: string;
}

/** One answer option read from the screen, with its label as shown ("B)", "2.", or '' for bullets and plain lines). */
export interface ScreenOption {
  label: string;
  text: string;
}

/**
 * Text read from a screenshot on the user's device (OCR), structured for a test question. Like the image it lives
 * only in memory for one screen question: never stored, logged or traced.
 */
export interface ScreenText {
  /** The question with the text above it; every line read when no options were found. */
  question: string;
  /** The answer options in screen order; empty for a plain question. */
  options: ScreenOption[];
  /** Checkboxes or "select all that apply": more than one option may be right. */
  multiSelect: boolean;
}

/** What a screen question answers from: the screenshot (vision models) and/or the text read from it. */
export interface ScreenCapture {
  image?: ImageAttachment;
  text?: ScreenText;
  /** Opaque destination identity bound at probe/capture time; generation refuses on mismatch. */
  destination?: string;
}

/** Lightweight active document-set summary safe for content scripts (no IDs, filenames or text). */
export interface ActiveContextSummary {
  name: string;
  docCount: number;
  /** True when actively sending matching context; false when paused. */
  enabled: boolean;
  /** True when auto-paused after switching connections until re-confirmed in Settings. */
  needsConfirm?: boolean;
}

/** Small structured query sent from a meeting content script to the background for document retrieval. */
export interface ContextQuery {
  automatic?: boolean;
  /** The caption being answered. Search keywords are requested at most once for each. */
  utteranceId?: string;
  path: 'answer' | 'screen';
  /** Primary question or OCR question text (bounded in background). */
  primary: string;
  /** Recent utterances for follow-ups or OCR option text (bounded in background). */
  secondary?: string;
  /** Meeting topic (tie-breaker only). */
  topic?: string;
  /** Compact prompt mode active for this request. */
  compact?: boolean;
  /**
   * The answer prompt may target the user's own speech (a manual answer, or self speech not ignored).
   * Only relaxes a skip rule when the background rebuilds the trusted prompt; never affects retrieval.
   */
  allowSelfTarget?: boolean;
}

/**
 * Trusted reference-document block assembled exclusively in the background service worker and
 * attached at the start of the first user turn. Never accepted from content scripts.
 */
export interface ContextBlock {
  text: string;
  cacheable: boolean;
}

export interface GenerateRequest {
  /**
   * A background helper request whose failure must not affect the answer: lowest supported reasoning, no
   * fallback model, and no pause of the connection after an error. Never accepted from a page.
   */
  auxiliary?: true;
  /** Set by the background from the saved settings snapshot. */
  answerMode?: Settings['answerMode'];
  /** The prompt also has the text read from the images: without image support, send it without them. */
  imageOptional?: boolean;
  /** Opaque destination identity this capture was confirmed for; refused if the active connection changed. */
  expectedDestination?: string;
  /** Structured query for background document retrieval (meeting content scripts only). */
  contextQuery?: ContextQuery;
  /** Trusted reference-document block set ONLY by the background service worker. */
  contextBlock?: ContextBlock;
  messages: ChatMessage[];
  model: string;
  maxTokens?: number;
  temperature?: number;
  /**
   * The resolved answer language (never 'auto'). Lets providers that take language hints, such as
   * Chrome built-in AI, declare the expected output language instead of parsing it from the prompt.
   */
  answerLanguage?: AnswerLanguage;
  /** Images for the last user message. Providers whose model cannot take images fail with 'vision-unsupported'. */
  images?: ImageAttachment[];
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export type ProviderErrorCode =
  | 'auth'
  | 'rate-limit'
  | 'quota'
  | 'network'
  | 'bad-request'
  | 'server'
  | 'aborted'
  | 'unknown';

export type ProviderErrorReason =
  | 'anthropic-refusal'
  | 'api-key-required'
  | 'chatgpt-no-answer'
  | 'chatgpt-not-eligible'
  | 'chatgpt-timeout'
  | 'chatgpt-usage-unavailable'
  | 'chrome-ai-downloading'
  | 'chrome-ai-failed'
  | 'chrome-ai-not-downloaded'
  | 'chrome-ai-prompt-too-long'
  | 'chrome-ai-repetitive'
  | 'chrome-ai-unavailable'
  | 'chrome-ai-wrong-language'
  /** The background refused or stopped a generation: the active connection has no granted consent. */
  | 'consent-required'
  /** Confirmed pre-stream provider context length overflow (eligible for one retry without documents). */
  | 'context-overflow'
  | 'empty-completion'
  | 'gemini-free-exhausted'
  | 'gemini-paid-model'
  | 'host-permission'
  /** The provider rejected the screenshot as invalid or too large. */
  | 'image-rejected'
  | 'invalid-base-url'
  | 'ollama-no-models'
  | 'ollama-origin'
  | 'token-limit'
  /** The active model does not accept images (a screen question). */
  | 'vision-unsupported'
  /** A screen question for a model without image input found no text to read on the screen. */
  | 'screen-no-text'
  | 'worker-restarted';

export interface ProviderError {
  code: ProviderErrorCode;
  /** Stable identifier for a specific failure within the broad error code. */
  reason?: ProviderErrorReason;
  /** Safe for display. Must never contain the API key. */
  message: string;
  retryAfterMs?: number;
  /** Diagnostic only: HTTP status and the provider's machine error code/param, e.g. "HTTP 400 · unsupported_model". */
  detail?: string;
}

export type StreamChunk =
  | { type: 'text'; text: string; model?: string; fallback?: boolean | 'window'; contextSourceCount?: number }
  | {
      type: 'done';
      usage?: TokenUsage;
      /** Milliseconds from generation start to the first visible text token. */
      firstTokenMs?: number;
      model?: string;
      fallback?: boolean | 'window';
      /** Positive count of unique context files attached to this answer (no raw filenames cross boundaries). */
      contextSourceCount?: number;
    }
  | { type: 'error'; error: ProviderError };

export interface AIProvider {
  readonly id: ProviderId;
  readonly displayName: string;
  /** Streams the reply. Must stop promptly and yield nothing more once `signal` aborts. */
  stream(request: GenerateRequest, signal: AbortSignal): AsyncIterable<StreamChunk>;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
  /** Cheap check that the config works (key valid, endpoint reachable). */
  validate(signal?: AbortSignal): Promise<{ ok: true } | { ok: false; error: ProviderError }>;
}

export type CreateProvider = (config: ProviderConfig) => AIProvider;

// Content script ⇄ background messaging

/** Name of the long-lived chrome.runtime Port used for one generation. */
export const GENERATE_PORT = 'suflyor/generate';

/** Content → background over a GENERATE_PORT port. One port per generation. */
export type GeneratePortRequest =
  | { type: 'start'; requestId: string; request: GenerateRequest }
  /** Disconnecting the port also aborts. */
  | { type: 'abort'; requestId: string };

/** Background → content over the same port. */
export type GeneratePortResponse = { requestId: string; chunk: StreamChunk };

// Answers → UI (src/engine → src/ui)

export type AnswerEvent =
  | {
      type: 'start';
      answerId: string;
      question: QuestionCandidate;
      at: Timestamp;
      /** The answer is about a screenshot of the meeting tab (a screen question). */
      screen?: boolean;
    }
  | { type: 'delta'; answerId: string; text: string; model?: string; fallback?: boolean | 'window'; contextSourceCount?: number }
  | {
      type: 'done';
      answerId: string;
      usage?: TokenUsage;
      /** Milliseconds from generation start to the first visible text token. */
      firstTokenMs?: number;
      at: Timestamp;
      model?: string;
      fallback?: boolean | 'window';
      contextSourceCount?: number;
    }
  | { type: 'skipped'; answerId: string }
  /** The same speaker answered their own question while an early answer was still in flight. */
  | { type: 'withdrawn'; answerId: string }
  | { type: 'cancelled'; answerId: string; reason: 'superseded' | 'user' }
  | { type: 'error'; answerId: string; error: ProviderError };

export interface AnswerOrchestrator {
  /** Feed every utterance from the assembler. */
  handleUtterance(utterance: Utterance): void;
  /**
   * Manually answer the latest non-self utterance (overlay button / hotkey), or the user's own latest
   * utterance when nobody else has spoken.
   */
  answerLatest(): void;
  /**
   * Ask the question of an earlier answer again, with the transcript it was asked with (the overlay's
   * "Retry" after an error). Unknown or expired ids fall back to `answerLatest()`.
   */
  retry(answerId: string): void;
  /**
   * Answer what a screenshot of the meeting tab shows, with the recent transcript as context (the screen
   * question). Replaces the answer on screen at once. The image and text are used for this request only.
   */
  answerScreen(capture: ScreenCapture): void;
  /** Stop the current answer. */
  cancel(): void;
  onAnswer(listener: (event: AnswerEvent) => void): () => void;
  dispose(): void;
}

/** Live status shown in the overlay and popup. */
export interface AssistantStatus {
  captions: CaptionsStatus;
  provider: { id: ProviderId; model: string } | null;
  autoAnswer: boolean;
}

// Data consent (helpers in src/core/consent.ts)

/**
 * Version of the data practices the consent screen describes. Bump it when they change (new data,
 * new use, new recipient type): every stored consent then counts as outdated and is asked again.
 */
export const CONSENT_POLICY_VERSION = 1;

/** Where a connection sends meeting captions. Consent is given to one destination. */
export interface ConsentDestination {
  /**
   * Stable id stored with the consent: the provider, plus the endpoint origin when the connection
   * stores its own endpoint (custom or local servers, or an override). A new key asks again.
   */
  key: string;
  provider: ProviderId;
  /**
   * 'local': captions stay on this device (Chrome built-in AI, or an endpoint on localhost / a
   * loopback address). 'cloud': they leave the device for the provider's servers.
   */
  kind: 'cloud' | 'local';
  /**
   * Endpoint origin when the connection stores its own endpoint. Absent for Chrome built-in AI and
   * for preset providers on their default API host (extension pages know it from the preset).
   */
  origin?: string;
}

/** The user's affirmative consent to send meeting captions to one connection's destination. */
export interface DataConsent {
  /** The `CONSENT_POLICY_VERSION` the user accepted. */
  version: number;
  /** `ConsentDestination.key` of the connection when the user accepted. */
  destination: string;
  acceptedAt: Timestamp;
}

/**
 * A connection's consent: 'granted' (current version, same destination), 'missing' (never given,
 * or withdrawn), 'outdated' (given for an older policy version or a different destination).
 * Only 'granted' lets captions be read or sent.
 */
export type ConsentState = 'granted' | 'missing' | 'outdated';

/**
 * Whether the assistant may read captions and request answers. Only 'active' may: otherwise the
 * content script starts no caption observer and no request, and the background refuses generation.
 * Checked in this order: 'no-connection' (nothing active), 'consent-required' (the active
 * connection's consent is not 'granted').
 */
export type AssistantGate = 'active' | 'no-connection' | 'consent-required';

// Settings (chrome.storage.local, see src/core/settings.ts)

/**
 * The meeting site Studios works on. Google Meet needs no extra access; the Zoom web client needs the
 * optional Zoom host permission, requested when the user picks it.
 */
export type MeetingPlatform = 'meet' | 'zoom';

export interface OverlaySettings {
  /** px from the top-left corner of the viewport */
  x: number;
  y: number;
  width: number;
  height: number;
  /** 0.3..1 */
  opacity: number;
  fontSize: number;
  hidden: boolean;
}

/**
 * Settings live in `chrome.storage.local`, restricted to trusted contexts (extension pages and the
 * background). The Meet content script never reads storage directly: it gets `PublicSettings` over
 * a SETTINGS_PORT port and may only change the fields in `ContentSettingsPatch`.
 */
export interface Settings {
  /**
   * The active connection: answers use it. Either null or the same values as
   * `connections[provider.id]`. Change it through the connection helpers in `src/core/settings.ts`.
   */
  provider: ProviderConfig | null;
  /** Saved credentials, one per provider, ordered by `ProviderConfig.savedAt`. */
  connections: Partial<Record<ProviderId, ProviderConfig>>;
  /** Interface language and fallback for captions without language cues. */
  language: AnswerLanguage;
  answerLanguage: AnswerLanguageMode;
  style: AnswerStyle;
  answerMode: 'fast' | 'think';
  /**
   * Where Studios reads captions. Content scripts on the other platform stay idle. Set to 'zoom' only
   * after the Zoom host permission was granted (see src/zoom/access.ts).
   */
  platform: MeetingPlatform;
  /** Answer detected questions automatically. Off = manual hotkey only. */
  autoAnswer: boolean;
  /** Do not react to the local user's own speech. */
  ignoreSelf: boolean;
  /**
   * How eagerly the local detector forwards captions. `balanced`: local rules filter.
   * `max`: almost every substantive non-self utterance is forwarded and the model decides
   * with `SKIP_MARKER` (more provider requests).
   */
  sensitivity: DetectorSensitivity;
  meetingTopic: string;
  /** How much transcript goes into each prompt. */
  contextWindowMs: number;
  overlay: OverlaySettings;
  /**
   * The first-run onboarding (connect an AI, turn on Meet captions) was finished or skipped.
   * New installs start with false.
   */
  onboardingDone: boolean;
  /**
   * Decorative animations (mascot, aurora, shimmer) in every surface, the Meet overlay included.
   * Defaults to true; users on weak PCs turn it off with one switch. Off behaves like
   * prefers-reduced-motion: reduce.
   */
  animations: boolean;
  /**
   * Data consent per saved connection, removed with the connection. Granted only from extension
   * pages (`grantConsent` in src/core/settings.ts), never from the Meet content script. Settings
   * start with none, so the user is asked before captions are read.
   */
  consents: Partial<Record<ProviderId, DataConsent>>;
}

/** A connection as the Meet content script sees it: no credentials, expiry or endpoint, ever. */
export interface PublicConnection {
  id: ProviderId;
  model: string;
}

/** Settings as the Meet content script sees them: connections keep only their id and model. */
export type PublicSettings = Omit<Settings, 'provider' | 'connections' | 'onboardingDone' | 'consents'> & {
  provider: PublicConnection | null;
  /** Saved connections in save order (oldest first). */
  connections: PublicConnection[];
  /**
   * The active connection's consent is 'granted'. False without an active connection. The consent
   * records themselves (with endpoint origins) never reach the Meet page.
   */
  consented: boolean;
  /** Capability of the active connection, without revealing its endpoint or catalog. */
  thinkSupported: boolean;
  /** Lightweight summary of the session's active context document set, or null when off. */
  activeContext: ActiveContextSummary | null;
};

/**
 * A settings change. `overlay` holds only the overlay fields that change: the store merges them into
 * the stored overlay under the settings lock, so writers in different contexts (a drag in Meet, a font
 * size click in the popup) never drop each other's fields.
 */
export type SettingsPatch = Partial<Omit<Settings, 'overlay'>> & { overlay?: Partial<OverlaySettings> };

/** The only settings the Meet content script may change. */
export type ContentSettingsPatch = Pick<
  SettingsPatch,
  'overlay' | 'autoAnswer' | 'meetingTopic' | 'language' | 'answerLanguage' | 'style' | 'answerMode' | 'sensitivity'
> & {
  /** Pause or resume the active context document set for this session. */
  contextEnabled?: boolean;
};

/** Name of the long-lived Port the Meet content script uses for settings. */
export const SETTINGS_PORT = 'suflyor/settings';

/** Content → background over a SETTINGS_PORT port. */
export type SettingsPortRequest = { type: 'update'; patch: ContentSettingsPatch };

/**
 * A typed or dragged value a closing extension page hands to the background. `from` is the stored value the
 * user was changing: the edit is dropped when another window has saved something else since.
 */
export type SettingsEdit =
  | { field: 'meetingTopic'; from: string; to: string }
  | { field: 'opacity'; from: number; to: number };

/** Background → content: sent on connect and after every change. */
export type SettingsPortResponse = { type: 'settings'; settings: PublicSettings };
