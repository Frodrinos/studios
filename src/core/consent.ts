/**
 * Data consent: pure helpers shared by the background, extension pages and the Meet content script.
 * Nothing reads captions or sends a request unless `assistantGate` is 'active'. The writers (grant,
 * withdraw) live in `src/core/settings.ts`.
 */
import {
  CONSENT_POLICY_VERSION,
  type AssistantGate,
  type ConsentDestination,
  type ConsentState,
  type DataConsent,
  type ProviderConfig,
  type ProviderId,
  type PublicSettings,
  type Settings,
} from './contracts';

/** Hosts that never leave this device: localhost, *.localhost, 127.0.0.0/8 and [::1]. */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(host);
}

/** The endpoint's origin, or the trimmed text when it is not a URL (it still keys the consent). */
function endpointOrigin(baseUrl: string | undefined): { origin: string; local: boolean } | null {
  const raw = baseUrl?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const web = url.protocol === 'https:' || url.protocol === 'http:';
    return { origin: web ? url.origin : raw, local: web && isLoopbackHost(url.hostname) };
  } catch {
    return { origin: raw, local: false };
  }
}

/**
 * Where this connection sends captions. Chrome built-in AI runs on the device; Ollama defaults to
 * localhost; any other provider is 'cloud' unless its stored endpoint is a loopback address.
 */
export function consentDestination(config: Pick<ProviderConfig, 'id' | 'baseUrl'>): ConsentDestination {
  const provider = config.id;
  if (provider === 'chrome-ai') return { key: provider, provider, kind: 'local' };
  const endpoint = endpointOrigin(config.baseUrl);
  if (!endpoint) return { key: provider, provider, kind: provider === 'ollama' ? 'local' : 'cloud' };
  return {
    key: `${provider}@${endpoint.origin}`,
    provider,
    kind: endpoint.local ? 'local' : 'cloud',
    origin: endpoint.origin,
  };
}

/** A consent record for this connection under the current policy version. */
export function createConsent(config: Pick<ProviderConfig, 'id' | 'baseUrl'>, at = Date.now()): DataConsent {
  return { version: CONSENT_POLICY_VERSION, destination: consentDestination(config).key, acceptedAt: at };
}

function opaqueHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (code + i) & 0xffff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Opaque destination identity for a saved connection (provider id + hashed endpoint, savedAt and ChatGPT client id).
 * Safe to pass through content scripts because it never exposes custom base URLs or account identifiers.
 */
export function connectionIdentity(
  config: Pick<ProviderConfig, 'id' | 'baseUrl' | 'savedAt'> & { chatGptClientId?: string },
): string {
  const destKey = consentDestination(config).key;
  const raw = `${destKey}|${config.savedAt ?? ''}|${config.id === 'chatgpt' ? (config.chatGptClientId ?? '') : ''}`;
  return `${config.id}:${opaqueHash(raw)}`;
}

function stateOf(consent: DataConsent | undefined, config: ProviderConfig | null | undefined): ConsentState {
  if (!config || !consent) return 'missing';
  const current = consent.version === CONSENT_POLICY_VERSION && consent.destination === consentDestination(config).key;
  return current ? 'granted' : 'outdated';
}

/** The consent state of a saved connection. 'missing' when the connection is not saved. */
export function consentState(settings: Pick<Settings, 'connections' | 'consents'>, id: ProviderId): ConsentState {
  return stateOf(settings.consents[id], settings.connections[id]);
}

/** True when the active connection's consent is 'granted'. */
export function hasActiveConsent(settings: Pick<Settings, 'provider' | 'consents'>): boolean {
  const { provider } = settings;
  return provider !== null && stateOf(settings.consents[provider.id], provider) === 'granted';
}

/** The gate for trusted contexts (full settings). The background checks it before every generation. */
export function settingsGate(settings: Pick<Settings, 'provider' | 'consents'>): AssistantGate {
  return gateOf(settings.provider !== null, hasActiveConsent(settings));
}

/** The same gate from `PublicSettings`, for the Meet content script and the overlay. */
export function assistantGate(settings: Pick<PublicSettings, 'provider' | 'consented'>): AssistantGate {
  return gateOf(settings.provider !== null, settings.consented);
}

function gateOf(connected: boolean, consented: boolean): AssistantGate {
  if (!connected) return 'no-connection';
  return consented ? 'active' : 'consent-required';
}

function isDataConsent(value: unknown): value is DataConsent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const consent = value as Partial<DataConsent>;
  return Number.isInteger(consent.version) && (consent.version ?? 0) > 0 &&
    typeof consent.destination === 'string' && consent.destination.length > 0 &&
    typeof consent.acceptedAt === 'number' && Number.isFinite(consent.acceptedAt);
}

/**
 * Keeps well-formed consents of saved connections only, so a removed connection's consent never
 * comes back with a new connection to the same provider. Outdated ones stay (state 'outdated').
 */
export function normalizeConsents(value: unknown, connections: Settings['connections']): Settings['consents'] {
  const next: Settings['consents'] = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return next;
  for (const [id, consent] of Object.entries(value)) {
    const config = Object.hasOwn(connections, id) ? connections[id as ProviderId] : undefined;
    if (config && isDataConsent(consent)) {
      next[config.id] = { version: consent.version, destination: consent.destination, acceptedAt: consent.acceptedAt };
    }
  }
  return next;
}
