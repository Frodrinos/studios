import { browser } from '#imports';
import { asProviderFailure } from './errors';
import { fetchProvider } from './http';
import { OPENAI_COMPATIBLE_PRESETS } from './openai-compatible';
import { pkceChallenge, randomOAuthValue } from './oauth-pkce';
import { ensureHostPermission, hasHostPermission } from './permissions';

const baseUrl = OPENAI_COMPATIBLE_PRESETS.openrouter.baseUrl;
const challengeMethod = 'S256';
const messages = {
  'permission-denied': 'OpenRouter host access is required to sign in.',
  closed: 'The OpenRouter sign-in window was closed.',
  denied: 'OpenRouter authorization was denied.',
  network: 'Could not connect to OpenRouter.',
  'authorization-failed': 'OpenRouter sign-in could not be completed.',
  'exchange-failed': 'OpenRouter could not issue an API key. Start sign-in again.',
};

export class OpenRouterSignInError extends Error {
  readonly code: keyof typeof messages;

  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.name = 'OpenRouterSignInError';
    this.code = code;
  }
}

async function authorize(verifier: string, state: string): Promise<string> {
  let callbackUrl: URL;
  let result: string | undefined;
  try {
    const challenge = await pkceChallenge(verifier);
    callbackUrl = new URL(browser.identity.getRedirectURL());
    const url = new URL('/auth', baseUrl);
    url.search = new URLSearchParams({
      callback_url: callbackUrl.href,
      code_challenge: challenge,
      code_challenge_method: challengeMethod,
      state,
    }).toString();
    result = await browser.identity.launchWebAuthFlow({ url: url.href, interactive: true });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : cause;
    if (message === 'The user did not approve access.') throw new OpenRouterSignInError('closed');
    if (message === 'Authorization page could not be loaded.') throw new OpenRouterSignInError('network');
    throw new OpenRouterSignInError('authorization-failed');
  }

  if (!result) throw new OpenRouterSignInError('closed');
  let redirect: URL;
  try {
    redirect = new URL(result);
  } catch {
    throw new OpenRouterSignInError('authorization-failed');
  }
  if (redirect.origin !== callbackUrl.origin || redirect.pathname !== callbackUrl.pathname ||
      redirect.username || redirect.password || redirect.hash) {
    throw new OpenRouterSignInError('authorization-failed');
  }

  const [error, ...extraErrors] = redirect.searchParams.getAll('error');
  const [responseState, ...extraStates] = redirect.searchParams.getAll('state');
  const [code, ...extraCodes] = redirect.searchParams.getAll('code');
  if (extraStates.length || (responseState !== undefined && responseState !== state)) {
    throw new OpenRouterSignInError('authorization-failed');
  }
  if (error === 'access_denied' && extraErrors.length === 0 && code === undefined) {
    throw new OpenRouterSignInError('denied');
  }
  if (error !== undefined || !code?.trim() || extraCodes.length) {
    throw new OpenRouterSignInError('authorization-failed');
  }
  return code;
}

export async function signInWithOpenRouter(): Promise<{ apiKey: string }> {
  // Start the request in the caller's user gesture. A background caller can use an existing grant.
  if (!(await ensureHostPermission(baseUrl)) && !(await hasHostPermission(baseUrl))) {
    throw new OpenRouterSignInError('permission-denied');
  }

  const verifier = randomOAuthValue();
  const state = randomOAuthValue();
  const code = await authorize(verifier, state);
  let body: { key?: unknown } | null;
  try {
    const response = await fetchProvider(`${baseUrl}/auth/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: challengeMethod }),
    });
    body = await response.json() as { key?: unknown } | null;
  } catch (cause) {
    const kind = asProviderFailure(cause).error.code === 'network' ? 'network' : 'exchange-failed';
    throw new OpenRouterSignInError(kind);
  }

  if (typeof body?.key !== 'string' || !body.key.trim()) throw new OpenRouterSignInError('exchange-failed');
  return { apiKey: body.key };
}
