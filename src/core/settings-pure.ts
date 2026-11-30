import type {
  AnswerLanguage,
  ContentSettingsPatch,
  OverlaySettings,
  ProviderConfig,
  ProviderId,
  PublicConnection,
  PublicSettings,
  Settings,
  SettingsPatch,
} from './contracts';
import { hasActiveConsent, normalizeConsents } from './consent';

export const DEFAULT_SETTINGS: Settings = {
  provider: null,
  connections: {},
  language: 'ru',
  answerLanguage: 'auto',
  style: 'short',
  autoAnswer: true,
  ignoreSelf: true,
  sensitivity: 'balanced',
  meetingTopic: '',
  contextWindowMs: 10 * 60 * 1000,
  overlay: {
    x: 24,
    y: 96,
    width: 420,
    height: 320,
    opacity: 0.92,
    fontSize: 16,
    hidden: false,
  },
  onboardingDone: false,
  animations: true,
  consents: {},
};

// A Record (not an array) so adding a ProviderId without listing it here fails the typecheck.
const PROVIDER_IDS: Record<ProviderId, true> = {
  chatgpt: true, openrouter: true, openai: true, anthropic: true, gemini: true, groq: true,
  deepseek: true, 'openai-compatible': true, ollama: true, 'chrome-ai': true,
};

function isProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && Object.hasOwn(PROVIDER_IDS, value);
}

function isProviderConfig(value: unknown): value is ProviderConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const config = value as Partial<ProviderConfig>;
  return isProviderId(config.id) && typeof config.model === 'string';
}

/**
 * Drops invalid connections and keeps the invariant: `provider` is null or the same object as
 * `connections[provider.id]`. The active provider is the saved connection it names, or null when
 * that connection is not saved.
 */
function normalizeConnections(provider: unknown, connections: unknown): Pick<Settings, 'provider' | 'connections'> {
  const next: Settings['connections'] = {};
  if (connections && typeof connections === 'object' && !Array.isArray(connections)) {
    for (const [id, config] of Object.entries(connections)) {
      if (isProviderConfig(config) && config.id === id) next[config.id] = config;
    }
  }
  const active = isProviderConfig(provider) ? next[provider.id] ?? null : null;
  return { provider: active, connections: next };
}

/** Maps a browser UI locale tag (e.g. "uk", "uk-UA", "ru-RU", "en-US") to a supported UI language. */
export function resolveDefaultUiLanguage(uiLanguage?: string | null): AnswerLanguage {
  const primary = uiLanguage?.trim().toLowerCase().split(/[-_]/)[0];
  return primary === 'uk' ? 'uk' : 'ru';
}

/**
 * Fills in defaults, including nested overlay fields. Tolerates null or partial stored values.
 * `defaultLanguage` is the interface language when none is stored yet (first run).
 */
export function normalizeSettings(
  value: Partial<Settings> | null | undefined,
  defaultLanguage: AnswerLanguage = DEFAULT_SETTINGS.language,
): Settings {
  const stored = value ?? {};
  const connections = normalizeConnections(stored.provider, stored.connections);
  return {
    ...DEFAULT_SETTINGS, ...stored,
    ...connections,
    consents: normalizeConsents(stored.consents, connections.connections),
    language: isAnswerLanguage(stored.language) ? stored.language : defaultLanguage,
    answerLanguage: isAnswerLanguageMode(stored.answerLanguage) ? stored.answerLanguage : 'auto',
    sensitivity: isDetectorSensitivity(stored.sensitivity) ? stored.sensitivity : 'balanced',
    overlay: { ...DEFAULT_SETTINGS.overlay, ...stored.overlay },
    animations: typeof stored.animations === 'boolean' ? stored.animations : true,
    onboardingDone: stored.onboardingDone === true,
  };
}

/** Saved connections in save order, oldest first. */
export function listConnections(settings: Pick<Settings, 'connections'>): ProviderConfig[] {
  return Object.values(settings.connections)
    .filter((config): config is ProviderConfig => config !== undefined)
    .sort((a, b) => (a.savedAt ?? 0) - (b.savedAt ?? 0));
}

function toPublicConnection({ id, model }: ProviderConfig): PublicConnection {
  return { id, model };
}

/**
 * Strips secrets so settings can be handed to the Meet content script. Built field by field so a
 * new Settings field never reaches the Meet page without a deliberate change here.
 */
export function toPublicSettings(settings: Settings): PublicSettings {
  return {
    provider: settings.provider ? toPublicConnection(settings.provider) : null,
    connections: listConnections(settings).map(toPublicConnection),
    language: settings.language,
    answerLanguage: settings.answerLanguage,
    style: settings.style,
    autoAnswer: settings.autoAnswer,
    ignoreSelf: settings.ignoreSelf,
    sensitivity: settings.sensitivity,
    meetingTopic: settings.meetingTopic,
    contextWindowMs: settings.contextWindowMs,
    overlay: { ...settings.overlay },
    animations: settings.animations,
    consented: hasActiveConsent(settings),
  };
}

/** Fills in defaults for settings from the settings port (or full settings) and strips secrets. */
export function normalizePublicSettings(
  value: Partial<PublicSettings> | Partial<Settings> | null | undefined,
): PublicSettings {
  const { connections, ...rest } = value ?? {};
  if (!Array.isArray(connections)) return toPublicSettings(normalizeSettings(value as Partial<Settings>));
  // The port sends connections as an array in save order; rebuild the record keeping that order.
  const record: Partial<Record<string, ProviderConfig>> = Object.fromEntries(
    connections.map((config, index) => [config?.id, { ...config, savedAt: index }]),
  );
  const provider = rest.provider ? record[rest.provider.id] ?? rest.provider : rest.provider;
  const settings = toPublicSettings(normalizeSettings({ ...rest, provider, connections: record } as Partial<Settings>));
  // The port carries the consent result, not the records: keep it, never true without a provider.
  const consented = 'consented' in rest && rest.consented === true && settings.provider !== null;
  return { ...settings, consented };
}

function isAnswerLanguage(value: unknown): value is AnswerLanguage {
  return value === 'ru' || value === 'uk';
}

function isAnswerLanguageMode(value: unknown): value is Settings['answerLanguage'] {
  return value === 'auto' || value === 'ru' || value === 'uk';
}

function isDetectorSensitivity(value: unknown): value is Settings['sensitivity'] {
  return value === 'balanced' || value === 'max';
}

const CONTENT_PATCH_KEYS = [
  'overlay', 'autoAnswer', 'meetingTopic', 'language', 'answerLanguage', 'style', 'sensitivity',
] as const;

/** Keeps only the fields the content script may change, with basic type checks. */
export function sanitizeContentPatch(patch: unknown): ContentSettingsPatch {
  if (!patch || typeof patch !== 'object') return {};
  const input = patch as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of CONTENT_PATCH_KEYS) {
    if (!(key in input)) continue;
    const value = input[key];
    const ok =
      (key === 'overlay' && !!value && typeof value === 'object') ||
      (key === 'autoAnswer' && typeof value === 'boolean') ||
      (key === 'meetingTopic' && typeof value === 'string' && value.length <= 500) ||
      (key === 'language' && isAnswerLanguage(value)) ||
      (key === 'answerLanguage' && isAnswerLanguageMode(value)) ||
      (key === 'style' && (value === 'short' || value === 'detailed')) ||
      (key === 'sensitivity' && isDetectorSensitivity(value));
    if (ok) out[key] = key === 'overlay' ? sanitizeOverlay(value as Record<string, unknown>) : value;
  }
  return out as ContentSettingsPatch;
}

/** Keeps the overlay fields present in `value` that have the right type, clamped to sane ranges. */
function sanitizeOverlay(value: Record<string, unknown>): Partial<OverlaySettings> {
  const out: Partial<OverlaySettings> = {};
  const clamp = (key: Exclude<keyof OverlaySettings, 'hidden'>, min: number, max: number) => {
    const v = value[key];
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = Math.min(max, Math.max(min, v));
  };
  clamp('x', -10_000, 10_000);
  clamp('y', -10_000, 10_000);
  clamp('width', 200, 4_000);
  clamp('height', 120, 4_000);
  clamp('opacity', 0.3, 1);
  clamp('fontSize', 10, 32);
  if (typeof value.hidden === 'boolean') out.hidden = value.hidden;
  return out;
}

/**
 * Applies a settings patch: top-level fields replace, `overlay` fields merge into the current overlay.
 * The store runs it under the settings lock; pages use it for optimistic state.
 */
export function applySettingsPatch<T extends Pick<Settings, 'overlay'>>(settings: T, patch: SettingsPatch): T {
  const { overlay, ...rest } = patch;
  return { ...settings, ...rest, overlay: overlay ? { ...settings.overlay, ...overlay } : settings.overlay } as T;
}
