/**
 * The settings store: the single source of truth for settings. Credentials in storage.local are
 * encrypted. Only trusted contexts (background, extension pages) may use this module; the Meet content
 * script goes through `src/core/remote-settings-store.ts`.
 */
import { browser, storage, type WxtStorageItem } from '#imports';
import { createConsent } from './consent';
import type { AnswerLanguage, ProviderConfig, ProviderId, Settings, SettingsEdit, SettingsPatch } from './contracts';
import { decryptSettings, encryptSettings, hasPlaintextCredentials } from './settings-credentials';
import {
  applySettingsPatch,
  DEFAULT_SETTINGS,
  listConnections,
  normalizeSettings,
  resolveDefaultUiLanguage,
} from './settings-pure';

export { DEFAULT_SETTINGS, listConnections, normalizeSettings };

function detectBrowserUiLanguage(): AnswerLanguage {
  try {
    return resolveDefaultUiLanguage(browser.i18n.getUILanguage());
  } catch {
    // No chrome.i18n outside an extension runtime (unit tests, standalone previews).
    return DEFAULT_SETTINGS.language;
  }
}

/** Default settings for a fresh install, in the browser UI language. */
export function getDefaultSettings(): Settings {
  return normalizeSettings(null, detectBrowserUiLanguage());
}

let settingsItem: WxtStorageItem<Partial<Settings> | null, Record<string, unknown>> | null = null;

function item(): WxtStorageItem<Partial<Settings> | null, Record<string, unknown>> {
  settingsItem ??= storage.defineItem<Partial<Settings> | null>('local:settings', {
    fallback: null,
    version: 1,
  });
  return settingsItem;
}

export async function getSettings(): Promise<Settings> {
  return readSettings(await item().getValue());
}

export async function migrateLegacySettings(): Promise<void> {
  if (needsUpgrade(await item().getValue())) await mutateSettings((current) => current);
}

function missingActiveConnection(value: Partial<Settings>): boolean {
  return Boolean(value.provider && !value.connections?.[value.provider.id]);
}

/**
 * Settings written by older builds that the current reader would lose: the active provider without
 * a saved connection, no onboardingDone flag, or plaintext credentials.
 */
function needsUpgrade(value: Partial<Settings> | null): value is Partial<Settings> {
  return value !== null &&
    (missingActiveConnection(value) || typeof value.onboardingDone !== 'boolean' || hasPlaintextCredentials(value));
}

function upgrade(value: Partial<Settings>): Partial<Settings> {
  const { provider } = value;
  const connections = provider && missingActiveConnection(value)
    ? { ...value.connections, [provider.id]: provider }
    : value.connections;
  const onboardingDone = typeof value.onboardingDone === 'boolean'
    ? value.onboardingDone
    : Object.keys(connections ?? {}).length > 0;
  return { ...value, connections, onboardingDone };
}

function readSettings(value: Partial<Settings> | null): Promise<Settings> {
  return decryptSettings(normalizeSettings(needsUpgrade(value) ? upgrade(value) : value, detectBrowserUiLanguage()));
}

async function writeSettings(next: Settings): Promise<Settings> {
  const normalized = normalizeSettings(next, detectBrowserUiLanguage());
  await item().setValue(await encryptSettings(normalized));
  return normalized;
}

/** Web Lock held by every read-modify-write of the settings blob. */
const SETTINGS_LOCK = 'suflyor/settings';

export function withSettingsLock<T>(run: () => Promise<T>): Promise<T> {
  // Node (unit tests) has no Web Locks.
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(SETTINGS_LOCK, run) : run();
}

/**
 * Reads, changes and writes settings as one step. The lock is shared by the background and every
 * extension page, so a preference write (overlay drag, popup toggle) can never write back
 * credentials that a ChatGPT token refresh has just rotated. Not reentrant: `change` must not call
 * another settings writer.
 */
async function mutateSettings(change: (current: Settings) => Settings): Promise<Settings> {
  return withSettingsLock(async () => {
    const stored = await item().getValue();
    const current = await readSettings(stored);
    const next = change(current);
    return next !== current || needsUpgrade(stored) ? writeSettings(next) : current;
  });
}

/**
 * Use the connection helpers below for `provider` and `connections`. A patch that sets `provider`
 * can only point at a saved connection; one that sets only `connections` re-reads the active
 * provider from it (null when it was removed). `overlay` fields merge into the stored overlay inside
 * the lock, so send only the ones that change.
 */
export async function updateSettings(patch: SettingsPatch): Promise<Settings> {
  return mutateSettings((current) => {
    const next = applySettingsPatch(current, patch);
    if (patch.connections && !('provider' in patch) && current.provider) {
      next.provider = patch.connections[current.provider.id] ?? null;
    }
    return next;
  });
}

/** Applies the edits of a closing page in order. Each one counts only while its `from` is still stored. */
export async function applySettingsEdits(edits: readonly SettingsEdit[]): Promise<Settings> {
  return mutateSettings((current) => edits.reduce((settings, edit) => {
    if (edit?.field === 'meetingTopic' && typeof edit.to === 'string' && settings.meetingTopic === edit.from) {
      return applySettingsPatch(settings, { meetingTopic: edit.to });
    }
    if (edit?.field === 'opacity' && typeof edit.to === 'number' && settings.overlay.opacity === edit.from) {
      return applySettingsPatch(settings, { overlay: { opacity: edit.to } });
    }
    return settings;
  }, current));
}

export function watchSettings(listener: (settings: Settings) => void): () => void {
  let revision = 0;
  const stop = item().watch((value) => {
    const current = ++revision;
    void readSettings(value).then((settings) => {
      if (current === revision) listener(settings);
    });
  });
  return () => {
    revision++;
    stop();
  };
}

// Connection helpers. Trusted contexts only (the background and extension pages).

function savedConnection(settings: Settings, id: ProviderId): ProviderConfig {
  const config = settings.connections[id];
  if (!config) throw new Error(`No saved connection for ${id}`);
  return config;
}

/**
 * Saves a provider's credentials, replacing any saved ones, and stamps `savedAt`. The connection
 * becomes active when `activate` is set, when nothing is active, or when it already was active.
 */
export async function saveConnection(config: ProviderConfig, options: { activate?: boolean } = {}): Promise<Settings> {
  return mutateSettings((current) => {
    const saved: ProviderConfig = { ...config, savedAt: Date.now() };
    const activate = options.activate === true || !current.provider || current.provider.id === saved.id;
    return {
      ...current,
      connections: { ...current.connections, [saved.id]: saved },
      provider: activate ? saved : current.provider,
    };
  });
}

/** Makes a saved connection active, optionally switching its model. Throws when it is not saved. */
export async function activateConnection(id: ProviderId, model?: string): Promise<Settings> {
  return mutateSettings((current) => {
    const saved = savedConnection(current, id);
    const config = model?.trim() ? { ...saved, model: model.trim() } : saved;
    return { ...current, connections: { ...current.connections, [id]: config }, provider: config };
  });
}

/**
 * Merges fields into a saved connection, keeping its `savedAt` and which connection is active.
 * The active provider follows when it is this connection. Throws when it is not saved.
 * A predicate can discard a stale background result against the connection being updated.
 */
export async function updateConnection(
  id: ProviderId,
  patch: Partial<Omit<ProviderConfig, 'id' | 'savedAt'>>,
  shouldUpdate?: (config: ProviderConfig) => boolean,
): Promise<Settings> {
  return mutateSettings((current) => {
    const saved = savedConnection(current, id);
    if (shouldUpdate && !shouldUpdate(saved)) return current;
    const config: ProviderConfig = { ...saved, ...patch, id, savedAt: saved.savedAt };
    return {
      ...current,
      connections: { ...current.connections, [id]: config },
      provider: current.provider?.id === id ? config : current.provider,
    };
  });
}

/** Changes a saved connection's model (and the active provider's, when it is this one). */
export async function setConnectionModel(id: ProviderId, model: string): Promise<Settings> {
  const trimmed = model.trim();
  if (!trimmed) throw new TypeError('Model is required');
  return updateConnection(id, { model: trimmed });
}

/**
 * Forgets a connection's stored credentials. When it was active, the next active connection is
 * ChatGPT if saved, else the most recently saved one, else none. Local only: it revokes nothing
 * and keeps host permissions; `deleteConnection` in `src/providers/connections.ts` does both.
 */
export async function removeConnection(id: ProviderId): Promise<Settings> {
  return mutateSettings((current) => {
    const connections = { ...current.connections };
    delete connections[id];
    const consents = { ...current.consents };
    delete consents[id];
    const provider = current.provider?.id === id
      ? connections.chatgpt ?? listConnections({ connections }).at(-1) ?? null
      : current.provider;
    return { ...current, connections, provider, consents };
  });
}

// Consent. Trusted contexts only: the Meet content script never grants it.

/**
 * Records the user's consent to send captions to a saved connection's current destination under
 * `CONSENT_POLICY_VERSION`. Call only from the consent screen's affirmative action. Throws when the
 * connection is not saved. A later destination change or version bump makes it 'outdated'.
 */
export async function grantConsent(id: ProviderId): Promise<Settings> {
  return mutateSettings((current) => {
    const config = savedConnection(current, id);
    return { ...current, consents: { ...current.consents, [id]: createConsent(config) } };
  });
}

/**
 * Withdraws consent for one connection, or for all of them. The gate closes at once: Meet tabs stop
 * reading captions and the background aborts running generations (see the background watcher).
 */
export async function withdrawConsent(id: ProviderId | 'all'): Promise<Settings> {
  return mutateSettings((current) => {
    if (id === 'all') return Object.keys(current.consents).length > 0 ? { ...current, consents: {} } : current;
    if (!current.consents[id]) return current;
    const consents = { ...current.consents };
    delete consents[id];
    return { ...current, consents };
  });
}

/**
 * Hides storage.local from content scripts. Call once from the background on startup,
 * before any key is saved.
 */
export async function restrictStorageToTrustedContexts(): Promise<void> {
  try {
    await browser.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  } catch (error) {
    console.error('[Studios] could not restrict storage access', error);
  }
}
