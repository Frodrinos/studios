import type { ProviderConfig } from '@/src/core/contracts';
import { getSettings, updateConnection } from '@/src/core/settings';
import { credentialsUnreadable } from '@/src/core/settings-credentials';
import {
  activeProfile,
  clearProfileTokens,
  DIRECT_PLAN_SCOPE,
  getAuthState,
  getOrCreateAuthState,
  hasChatGptPlanGrant,
  registrationProfiles,
  withChatGptSessionLock,
  type ChatGptConnection,
  type ChatGptRegistration,
  type ChatGptSignInResult,
} from './chatgpt-accounts';
import {
  CHATGPT_AUTH_ISSUER,
  ChatGptSignInError,
  DYNAMIC_CLIENT_ID,
  validateCallback,
  verifyIdToken,
} from './chatgpt-oidc';
import { asProviderFailure, ProviderFailure, reconnectFailure, responseFailure } from './errors';
import { fetchProvider } from './http';
import { pkceChallenge, randomOAuthValue } from './oauth-pkce';
import { hasHostPermissions } from './permissions';

export {
  getChatGptAccountInfo,
  markChatGptWelcomeSeen,
  type ChatGptAccountInfo,
} from './chatgpt-accounts';
export {
  ChatGptSignInError,
  matchesChatGptCallback,
  type ChatGptSignInErrorCode,
} from './chatgpt-oidc';

export const CHATGPT_AUTHORIZE_URL = `${CHATGPT_AUTH_ISSUER}/api/accounts/authorize`;
export const CHATGPT_TOKEN_URL = `${CHATGPT_AUTH_ISSUER}/api/accounts/oauth/token`;
export const CHATGPT_RESOURCE_URL = 'https://api.openai.com/v1';

const AGENT_NAME_HINT = 'Studios';
const CALLBACK_PATH = '/auth/callback';
const REQUESTED_SCOPE = `openid profile email offline_access resource.invoke ${DIRECT_PLAN_SCOPE}`;
const CHALLENGE_METHOD = 'S256';
const REFRESH_MARGIN_MS = 5 * 60 * 1000;
const REFRESH_TIMEOUT_MS = 25_000;
export const AUTH_TIMEOUT_MS = 5 * 60 * 1000;

export const CHATGPT_SIGNIN_ORIGINS = [
  CHATGPT_AUTH_ISSUER,
  'https://api.openai.com',
  'http://127.0.0.1/*',
] as const;

export const CHATGPT_RUNTIME_ORIGINS = [
  CHATGPT_AUTH_ISSUER,
  'https://api.openai.com',
] as const;

const TERMINAL_REFRESH_ERRORS = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
  'invalid_client',
]);

export class ChatGptCodeExpired extends ChatGptSignInError {
  constructor(readonly clientId: string) {
    super('exchange-failed');
  }
}

export interface ChatGptSignInRequest {
  verifier: string;
  state: string;
  nonce: string;
  callbackUrl: string;
  hostId: string;
  existingRegistration: ChatGptRegistration | null;
  retryClientId?: string;
}

export interface ChatGptSignInOptions {
  newAccount?: boolean;
  clientId?: string;
  reconsent?: boolean;
  retryClientId?: string;
}

function randomLoopbackPort(): number {
  const buf = new Uint16Array(1);
  crypto.getRandomValues(buf);
  return 49152 + ((buf[0] ?? 0) % 16384);
}

interface TokenEndpointResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  id_token?: unknown;
  expires_in?: unknown;
  scope?: unknown;
  token_type?: unknown;
}

function grantedScopes(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value.trim().split(/\s+/).filter(Boolean);
}

function tokenString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function tokenLifetimeSeconds(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 3600;
}

function hasBearerTokenType(value: unknown): boolean {
  return value === undefined || String(value).toLowerCase() === 'bearer';
}

export async function prepareChatGptSignIn(choice?: boolean | ChatGptSignInOptions): Promise<{
  authorizeUrl: string;
  request: ChatGptSignInRequest;
}> {
  if (!(await hasHostPermissions(CHATGPT_SIGNIN_ORIGINS))) {
    throw new ChatGptSignInError('permission-denied');
  }

  const authState = await getOrCreateAuthState();
  const options = typeof choice === 'boolean' ? { newAccount: choice } : choice;
  const selectedId = options?.clientId ?? options?.retryClientId;
  let selected = selectedId ? registrationProfiles(authState)[selectedId] : undefined;
  if (!selectedId && !options?.newAccount) {
    selected = activeProfile(authState, (await getSettings()).connections.chatgpt);
  }
  const existingRegistration = selected?.registration ?? null;
  if (options?.clientId && !existingRegistration) throw new ChatGptSignInError('authorization-failed');
  const clientId = existingRegistration?.clientId ?? options?.retryClientId ?? DYNAMIC_CLIENT_ID;

  const verifier = randomOAuthValue();
  const state = randomOAuthValue();
  const nonce = randomOAuthValue();
  const challenge = await pkceChallenge(verifier);

  const callbackUrl = new URL(`http://127.0.0.1:${randomLoopbackPort()}${CALLBACK_PATH}`);
  const params = new URLSearchParams({
    client_id: clientId,
    ext_agent_host_id: authState.hostId,
    response_type: 'code',
    redirect_uri: callbackUrl.href,
    scope: REQUESTED_SCOPE,
    resource: CHATGPT_RESOURCE_URL,
    state,
    nonce,
    code_challenge_method: CHALLENGE_METHOD,
    code_challenge: challenge,
  });

  if (clientId === DYNAMIC_CLIENT_ID) {
    params.set('agent_name_hint', AGENT_NAME_HINT);
  } else if (selected) {
    if (selected.idToken) params.set('id_token_hint', selected.idToken);
    if (selected.registration.email) params.set('login_hint', selected.registration.email);
  }
  if (options?.reconsent && existingRegistration) params.set('prompt', 'consent');

  return {
    authorizeUrl: `${CHATGPT_AUTHORIZE_URL}?${params.toString()}`,
    request: {
      verifier,
      state,
      nonce,
      callbackUrl: callbackUrl.href,
      hostId: authState.hostId,
      existingRegistration,
      retryClientId: options?.retryClientId,
    },
  };
}

export async function completeChatGptSignIn(
  request: ChatGptSignInRequest,
  redirectResult: string,
  signal?: AbortSignal,
): Promise<ChatGptSignInResult> {
  const { verifier, state, nonce, callbackUrl, hostId, existingRegistration } = request;
  const { code, clientId } = validateCallback(
    redirectResult,
    new URL(callbackUrl),
    state,
    existingRegistration?.clientId ?? request.retryClientId ?? null,
  );

  let tokenBody: TokenEndpointResponse | null;
  try {
    const response = await fetchProvider(CHATGPT_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal,
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        code_verifier: verifier,
        redirect_uri: callbackUrl,
        resource: CHATGPT_RESOURCE_URL,
      }).toString(),
    }, undefined, (_status, body) => {
      if ((body as { error?: unknown } | null)?.error === 'invalid_grant') throw new ChatGptCodeExpired(clientId);
      return undefined;
    });
    tokenBody = (await response.json()) as TokenEndpointResponse | null;
  } catch (cause) {
    signal?.throwIfAborted();
    if (cause instanceof ChatGptCodeExpired) throw cause;
    const kind = asProviderFailure(cause).error.code === 'network' ? 'network' : 'exchange-failed';
    throw new ChatGptSignInError(kind);
  }

  const accessToken = tokenString(tokenBody?.access_token);
  const idToken = tokenString(tokenBody?.id_token);
  const refreshToken = tokenString(tokenBody?.refresh_token) || undefined;
  const expiresInSec = tokenLifetimeSeconds(tokenBody?.expires_in);

  if (!idToken || !hasBearerTokenType(tokenBody?.token_type)) {
    throw new ChatGptSignInError('exchange-failed');
  }

  const identity = await verifyIdToken(idToken, clientId, nonce, signal);
  if (existingRegistration && identity.subject !== existingRegistration.subject) {
    throw new ChatGptSignInError('identity-mismatch');
  }

  const scopes = grantedScopes(tokenBody?.scope);
  if (scopes.includes(DIRECT_PLAN_SCOPE) && (!accessToken || (scopes.includes('offline_access') && !refreshToken))) {
    throw new ChatGptSignInError('exchange-failed');
  }

  const seenWelcome = Boolean((await getAuthState())?.seenWelcome);
  return {
    authState: {
      hostId,
      registration: { clientId, subject: identity.subject, email: identity.email },
      idToken,
      seenWelcome,
    },
    apiKey: accessToken,
    refreshToken,
    expiresAt: Date.now() + expiresInSec * 1000,
    email: identity.email,
    subject: identity.subject,
    isFirstSignIn: !seenWelcome,
    scopes,
  };
}

function needsChatGptRefresh(config: ProviderConfig): boolean {
  if (config.id !== 'chatgpt') return false;
  if (!config.apiKey?.trim()) return true;
  if (typeof config.expiresAt !== 'number' || !Number.isFinite(config.expiresAt)) return false;
  const margin = config.refreshToken?.trim() ? REFRESH_MARGIN_MS : 0;
  return config.expiresAt - Date.now() <= margin;
}

class ChatGptSessionExpired extends ProviderFailure {
  constructor(readonly invalidClient: boolean) {
    super('auth');
  }
}

async function performRefresh(config: ChatGptConnection, clientId: string): Promise<ChatGptConnection> {
  const refreshToken = config.refreshToken?.trim();

  if (!clientId || !refreshToken) {
    throw new ProviderFailure('auth');
  }

  const allowed = await hasHostPermissions([CHATGPT_AUTH_ISSUER]);
  if (!allowed) throw new ProviderFailure('bad-request', { reason: 'host-permission' });

  const signal = AbortSignal.timeout(REFRESH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(CHATGPT_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal,
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: refreshToken,
        resource: CHATGPT_RESOURCE_URL,
      }).toString(),
    });
  } catch (cause) {
    if (signal.aborted) throw new ProviderFailure('network', { reason: 'chatgpt-timeout' });
    throw asProviderFailure(cause);
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    if (signal.aborted) throw new ProviderFailure('network', { reason: 'chatgpt-timeout' });
    const errorCode = typeof body?.error === 'string' ? body.error : '';
    if (TERMINAL_REFRESH_ERRORS.has(errorCode)) throw new ChatGptSessionExpired(errorCode === 'invalid_client');
    throw responseFailure(response.status, undefined, response.headers.get('Retry-After'));
  }

  let body: TokenEndpointResponse | null;
  try {
    body = (await response.json()) as TokenEndpointResponse | null;
  } catch (cause) {
    if (signal.aborted) throw new ProviderFailure('network', { reason: 'chatgpt-timeout' });
    throw asProviderFailure(cause);
  }

  const nextAccess = tokenString(body?.access_token);
  if (!nextAccess || !hasBearerTokenType(body?.token_type)) {
    throw new ProviderFailure('server');
  }

  const nextRefresh = tokenString(body?.refresh_token);
  if (!nextRefresh) throw new ProviderFailure('server');
  const expiresInSec = tokenLifetimeSeconds(body?.expires_in);
  return {
    ...config,
    apiKey: nextAccess,
    refreshToken: nextRefresh,
    expiresAt: Date.now() + expiresInSec * 1000,
    chatGptClientId: clientId,
    // OAuth allows an unchanged grant to omit scope. A returned grant replaces it.
    chatGptScopes: body?.scope !== undefined ? grantedScopes(body.scope) : config.chatGptScopes,
  };
}

export async function ensureFreshChatGptConfig(
  config: ProviderConfig,
  signal?: AbortSignal,
): Promise<ProviderConfig> {
  if (config.id !== 'chatgpt') return config;
  signal?.throwIfAborted();

  return withChatGptSessionLock(async () => {
    // Model listing can refresh a saved connection while another provider is active.
    const saved: ChatGptConnection | undefined = (await getSettings()).connections.chatgpt;
    if (!saved) throw new ProviderFailure('auth');
    if (credentialsUnreadable(saved)) throw reconnectFailure();
    const state = await getAuthState();
    const clientId = state && activeProfile(state, saved)?.registration.clientId;
    if (!clientId) throw reconnectFailure();
    const requestedClientId = (config as ChatGptConnection).chatGptClientId;
    if (requestedClientId && requestedClientId !== clientId) throw new ProviderFailure('auth');
    if (!hasChatGptPlanGrant(saved)) throw new ProviderFailure('auth', { reason: 'chatgpt-not-eligible' });
    if (!needsChatGptRefresh(saved)) return { ...saved, chatGptClientId: clientId };
    signal?.throwIfAborted();

    const expectedAccessToken = saved.apiKey;
    const expectedRefreshToken = saved.refreshToken;
    const expectedClientId = saved.chatGptClientId;
    // Once started, persist rotation even if the requesting Meet port is cancelled.
    async function replaceCredentials({
      apiKey, refreshToken, expiresAt, chatGptClientId, chatGptScopes,
    }: Partial<ChatGptConnection>): Promise<ChatGptConnection> {
      const patch: Partial<ChatGptConnection> = { apiKey, refreshToken, expiresAt, chatGptClientId, chatGptScopes };
      let applied = false;
      const next = await updateConnection('chatgpt', patch, (current: ChatGptConnection) => {
        applied = current.apiKey === expectedAccessToken && current.refreshToken === expectedRefreshToken &&
          current.chatGptClientId === expectedClientId;
        return applied;
      });
      if (!applied) throw new ProviderFailure('auth');
      return next.connections.chatgpt!;
    }

    try {
      const refreshed = await replaceCredentials(await performRefresh(saved, clientId));
      if (!hasChatGptPlanGrant(refreshed)) throw new ProviderFailure('auth', { reason: 'chatgpt-not-eligible' });
      return refreshed;
    } catch (cause) {
      if (cause instanceof ChatGptSessionExpired) {
        await replaceCredentials({ chatGptClientId: cause.invalidClient ? undefined : clientId });
        await clearProfileTokens(clientId, cause.invalidClient);
      }
      // Refresh starts before expiry, so a temporary failure must not reject a token that still works.
      const temporary = cause instanceof ProviderFailure && ['network', 'server', 'rate-limit'].includes(cause.error.code);
      if (temporary && (saved.expiresAt ?? 0) > Date.now()) return { ...saved, chatGptClientId: clientId };
      throw cause;
    }
  }, signal);
}
