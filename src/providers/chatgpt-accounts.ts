import { storage, type WxtStorageItem } from '#imports';
import type { ProviderConfig } from '@/src/core/contracts';
import { openSecret, sealSecret, type EncryptedSecret } from '@/src/core/secret-storage';
import { getSettings, removeConnection, saveConnection, updateConnection, withSettingsLock } from '@/src/core/settings';
import { credentialsUnreadable } from '@/src/core/settings-credentials';
import { CHATGPT_AUTH_ISSUER, ChatGptSignInError } from './chatgpt-oidc';
import { clearChatGptRateLimit, clearChatGptRequestPause } from './chatgpt-usage';
import { asProviderFailure } from './errors';
import { fetchProvider } from './http';
import { hasHostPermissions } from './permissions';

export const CHATGPT_DISCOVERY_URL = `${CHATGPT_AUTH_ISSUER}/.well-known/openid-configuration`;
export const DIRECT_PLAN_SCOPE = 'chatgpt.tokens.use.direct';

export interface ChatGptRegistration {
  clientId: string;
  subject: string;
  email?: string;
}

export type ChatGptConnection = ProviderConfig & {
  chatGptClientId?: string;
  chatGptScopes?: string[];
};

interface ChatGptProfile {
  registration: ChatGptRegistration;
  idToken?: string;
  /** The active connection's tokens live in Settings. Other sessions are sealed here. */
  credentials?: Pick<ChatGptConnection, 'apiKey' | 'refreshToken' | 'expiresAt' | 'chatGptScopes'>;
}

export interface ChatGptAuthState {
  hostId: string;
  registration: ChatGptRegistration | null;
  // Clear the ID token on sign-out even when retaining the registration for reuse.
  idToken?: string;
  seenWelcome?: boolean;
  profiles?: Record<string, ChatGptProfile>;
}

export interface ChatGptSignInResult {
  authState: ChatGptAuthState;
  apiKey: string;
  refreshToken?: string;
  expiresAt: number;
  email?: string;
  subject: string;
  isFirstSignIn: boolean;
  scopes: string[];
}

export interface ChatGptAccountInfo {
  email?: string;
  subject?: string;
  seenWelcome: boolean;
  needsReconnect?: true;
  savedAccounts?: Array<{
    clientId: string;
    label: string;
    active: boolean;
    planEnabled: boolean;
  }>;
}

type StoredAuthState = ChatGptAuthState | EncryptedSecret | null;
let authStorageItem: WxtStorageItem<StoredAuthState, Record<string, unknown>> | null = null;

function authItem(): WxtStorageItem<StoredAuthState, Record<string, unknown>> {
  authStorageItem ??= storage.defineItem<StoredAuthState>('local:chatgptAuth', {
    fallback: null,
    version: 1,
  });
  return authStorageItem;
}

const AUTH_SCOPE = 'chatgpt:account';

function isLegacyAuthState(stored: StoredAuthState): stored is ChatGptAuthState {
  return stored !== null && typeof stored === 'object' && 'hostId' in stored && typeof stored.hostId === 'string';
}

async function readAuthState(stored: StoredAuthState) {
  if (stored === null || isLegacyAuthState(stored)) return stored;
  return openSecret<ChatGptAuthState>(AUTH_SCOPE, stored);
}

async function mutateAuthState(change: (current: ChatGptAuthState | null | undefined) => ChatGptAuthState | null | undefined) {
  return withSettingsLock(async () => {
    const stored = await authItem().getValue();
    const current = await readAuthState(stored);
    const next = change(current);
    if (next && (next !== current || isLegacyAuthState(stored))) {
      await authItem().setValue(await sealSecret(AUTH_SCOPE, next));
    }
    return next;
  });
}

export async function getAuthState() {
  return readAuthState(await authItem().getValue());
}

export async function migrateLegacyChatGptAuth(): Promise<void> {
  if (isLegacyAuthState(await authItem().getValue())) await mutateAuthState((state) => state);
}

export function registrationProfiles(state: ChatGptAuthState): Record<string, ChatGptProfile> {
  const profiles = Object.assign(Object.create(null) as Record<string, ChatGptProfile>, state.profiles);
  const registration = state.registration;
  if (registration && !Object.hasOwn(profiles, registration.clientId)) {
    profiles[registration.clientId] = { registration, idToken: state.idToken };
  }
  return profiles;
}

export function activeProfile(state: ChatGptAuthState, config?: ChatGptConnection): ChatGptProfile | undefined {
  const id = config?.chatGptClientId ?? state.registration?.clientId;
  return id ? registrationProfiles(state)[id] : undefined;
}

export async function getChatGptAccountInfo(includeSavedAccounts = false): Promise<ChatGptAccountInfo> {
  const [state, settings] = await Promise.all([getAuthState(), getSettings()]);
  const config: ChatGptConnection | undefined = settings.connections.chatgpt;
  const profile = state && activeProfile(state, config);
  const result: ChatGptAccountInfo = {
    email: profile?.registration.email,
    subject: profile?.registration.subject,
    seenWelcome: Boolean(state?.seenWelcome),
    ...(state === undefined ? { needsReconnect: true } : {}),
  };
  if (includeSavedAccounts && state) {
    const activeId = config ? profile?.registration.clientId : undefined;
    result.savedAccounts = Object.values(registrationProfiles(state)).map(({ registration, credentials }) => {
      const active = registration.clientId === activeId;
      const session = active ? config : credentials;
      return {
        clientId: registration.clientId,
        label: `${registration.email ?? 'ChatGPT'} · ${registration.clientId}`,
        active,
        planEnabled: Boolean(session?.apiKey && hasChatGptPlanGrant(session)),
      };
    });
  }
  return result;
}

export function withChatGptSessionLock<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  return navigator.locks.request('suflyor/chatgpt-refresh', { signal }, run);
}

export async function markChatGptWelcomeSeen(): Promise<void> {
  await mutateAuthState((state) => state && { ...state, seenWelcome: true });
}

export async function getOrCreateAuthState(): Promise<ChatGptAuthState> {
  return (await mutateAuthState((existing) => existing?.hostId ? existing : {
    hostId: `urn:uuid:${crypto.randomUUID()}`,
    registration: null,
    seenWelcome: false,
  }))!;
}

function sessionCredentials({ apiKey, refreshToken, expiresAt, chatGptScopes }: ChatGptConnection) {
  return { apiKey, refreshToken, expiresAt, chatGptScopes };
}

export function hasChatGptPlanGrant(config: Pick<ChatGptConnection, 'chatGptScopes'>): boolean {
  return config.chatGptScopes?.includes(DIRECT_PLAN_SCOPE) ?? true;
}

export async function commitChatGptSignIn(
  result: ChatGptSignInResult,
  candidate: ProviderConfig,
): Promise<void> {
  await withChatGptSessionLock(async () => {
    const { authState, scopes } = result;
    const registration = authState.registration;
    if (!registration) throw new ChatGptSignInError('exchange-failed');
    const current = await getAuthState();
    if (current?.hostId !== authState.hostId) throw new ChatGptSignInError('interrupted');
    const previous: ChatGptConnection | undefined = (await getSettings()).connections.chatgpt;
    const oldProfile = activeProfile(current, previous);
    const profiles = registrationProfiles(current);
    const knownProfile = profiles[registration.clientId];
    if (knownProfile && knownProfile.registration.subject !== registration.subject) {
      throw new ChatGptSignInError('identity-mismatch');
    }
    const connection: ChatGptConnection = {
      ...candidate, apiKey: result.apiKey || undefined, refreshToken: result.refreshToken, expiresAt: result.expiresAt,
      chatGptClientId: registration.clientId, chatGptScopes: scopes,
    };
    const enabled = hasChatGptPlanGrant(connection);
    const sameAccount = oldProfile?.registration.clientId === registration.clientId;
    // Keep the prior session available when switching to a different account.
    if (oldProfile && previous && !sameAccount) {
      const oldId = oldProfile.registration.clientId;
      if (!previous.chatGptClientId) {
        const patch: Partial<ChatGptConnection> = { chatGptClientId: oldId };
        await updateConnection('chatgpt', patch);
      }
      profiles[oldId] = { ...oldProfile, credentials: sessionCredentials(previous) };
    }
    profiles[registration.clientId] = {
      registration, idToken: authState.idToken, credentials: enabled ? undefined : sessionCredentials(connection),
    };
    await mutateAuthState((state) => state && {
      ...state,
      registration: enabled || !previous ? registration : state.registration,
      idToken: enabled || !previous ? authState.idToken : state.idToken,
      profiles,
    });
    if (!enabled) {
      if (previous && sameAccount) {
        await removeConnection('chatgpt');
        await clearChatGptRateLimit();
      }
      throw new ChatGptSignInError('plan-not-enabled');
    }
    await saveConnection(connection, { activate: true });
    if (oldProfile?.registration.clientId !== registration.clientId) await clearChatGptRateLimit();
  });
}

async function revocationEndpoint(): Promise<string | undefined> {
  const response = await fetchProvider(CHATGPT_DISCOVERY_URL, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5_000),
  });
  const discovery = (await response.json()) as { issuer?: unknown; revocation_endpoint?: unknown } | null;
  if (discovery?.issuer !== CHATGPT_AUTH_ISSUER || typeof discovery.revocation_endpoint !== 'string') return;
  const url = URL.parse(discovery.revocation_endpoint);
  if (url?.origin === CHATGPT_AUTH_ISSUER && !url.username && !url.password && !url.hash && !url.search) {
    return url.href;
  }
}

async function revokeChatGptRefreshToken(refreshToken?: string, clientId?: string): Promise<boolean> {
  if (!refreshToken?.trim()) return true;
  if (!clientId || !(await hasHostPermissions([CHATGPT_AUTH_ISSUER]))) return false;
  let endpoint: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      endpoint ??= await revocationEndpoint();
      if (!endpoint) return false;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
        body: new URLSearchParams({ token: refreshToken.trim(), token_type_hint: 'refresh_token', client_id: clientId }),
      });
      if (response.status === 200) return true;
      if (response.status < 500) return false;
    } catch (cause) {
      const code = asProviderFailure(cause).error.code;
      if (code === 'auth' || code === 'bad-request' || code === 'rate-limit') return false;
    }
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

export async function clearProfileTokens(clientId: string, forgetRegistration: boolean): Promise<void> {
  await mutateAuthState((state) => {
    if (!state) return state;
    const profiles = registrationProfiles(state);
    const profile = profiles[clientId];
    if (!profile) return state;
    if (forgetRegistration) delete profiles[clientId];
    else profiles[clientId] = { registration: profile.registration };
    return {
      ...state,
      profiles,
      ...(state.registration?.clientId === clientId
        ? { idToken: undefined, ...(forgetRegistration ? { registration: null } : {}) }
        : {}),
    };
  });
}

// Capture refresh tokens before deletion so the caller can revoke them after clearing local data.
export async function forgetChatGptAccounts(active?: ChatGptConnection): Promise<() => Promise<boolean>> {
  const state = await getAuthState();
  const activeId = state ? activeProfile(state, active)?.registration.clientId : undefined;
  const profiles = state ? registrationProfiles(state) : {};
  const archived = Object.values(profiles).flatMap(({ registration, credentials }) =>
    credentials && (registration.clientId !== activeId || !active)
      ? [[credentials.refreshToken, registration.clientId] as const] : []);
  await withSettingsLock(() => authItem().removeValue({ removeMeta: true }));
  await Promise.all(Object.keys(profiles).map(clearChatGptRequestPause));
  return async () => {
    const revocations = await Promise.all([
      revokeChatGptRefreshToken(active?.refreshToken, activeId),
      ...archived.map(([token, id]) => revokeChatGptRefreshToken(token, id)),
    ]);
    return state !== undefined && !(active && credentialsUnreadable(active)) && revocations.every(Boolean);
  };
}
