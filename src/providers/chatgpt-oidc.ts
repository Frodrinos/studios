import { asProviderFailure } from './errors';
import { fetchProvider } from './http';

export const CHATGPT_AUTH_ISSUER = 'https://auth.openai.com';
export const CHATGPT_JWKS_URL = `${CHATGPT_AUTH_ISSUER}/.well-known/jwks.json`;
export const DYNAMIC_CLIENT_ID = 'dynamic_agent_client';
const CLOCK_SKEW_MS = 60_000;

const messages = {
  'permission-denied': 'OpenAI host access is required to sign in with ChatGPT.',
  closed: 'The ChatGPT sign-in tab was closed.',
  interrupted: 'ChatGPT sign-in was interrupted. Start sign-in again.',
  denied: 'ChatGPT authorization was denied.',
  'plan-not-enabled': 'ChatGPT plan usage was not authorized.',
  network: 'Could not connect to OpenAI.',
  'authorization-failed': 'ChatGPT sign-in could not be completed.',
  'exchange-failed': 'OpenAI could not issue ChatGPT credentials. Start sign-in again.',
  'identity-mismatch': 'The signed-in ChatGPT account did not match the expected account.',
} as const;

export type ChatGptSignInErrorCode = keyof typeof messages;

export class ChatGptSignInError extends Error {
  readonly code: ChatGptSignInErrorCode;

  constructor(code: ChatGptSignInErrorCode) {
    super(messages[code]);
    this.name = 'ChatGptSignInError';
    this.code = code;
  }
}

function fromBase64Url(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replaceAll('-', '+').replaceAll('_', '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function sameCallback(candidate: URL, expected: URL): boolean {
  return candidate.origin === expected.origin && candidate.pathname === expected.pathname;
}

export function matchesChatGptCallback(candidate: string | undefined, callbackUrl: string): candidate is string {
  const expected = new URL(callbackUrl);
  if (!candidate) return false;
  try {
    return sameCallback(new URL(candidate), expected);
  } catch {
    return false;
  }
}

export function validateCallback(
  resultUrl: string,
  expectedCallback: URL,
  expectedState: string,
  existingClientId: string | null,
): { code: string; clientId: string } {
  let redirect: URL;
  try {
    redirect = new URL(resultUrl);
  } catch {
    throw new ChatGptSignInError('authorization-failed');
  }

  if (
    !sameCallback(redirect, expectedCallback) ||
    redirect.username ||
    redirect.password ||
    redirect.hash
  ) {
    throw new ChatGptSignInError('authorization-failed');
  }

  const [state, ...extraStates] = redirect.searchParams.getAll('state');
  if (extraStates.length > 0 || state !== expectedState) {
    throw new ChatGptSignInError('authorization-failed');
  }

  const [error, ...extraErrors] = redirect.searchParams.getAll('error');
  const [code, ...extraCodes] = redirect.searchParams.getAll('code');
  if (error === 'access_denied' && extraErrors.length === 0 && code === undefined) {
    throw new ChatGptSignInError('denied');
  }
  if (error !== undefined || !code?.trim() || extraCodes.length > 0) {
    throw new ChatGptSignInError('authorization-failed');
  }

  const [returnedClientId, ...extraClients] = redirect.searchParams.getAll('client_id');
  if (extraClients.length > 0) {
    throw new ChatGptSignInError('authorization-failed');
  }

  if (existingClientId === null) {
    // Dynamic registration returns a new client ID in the callback.
    if (!returnedClientId || returnedClientId === DYNAMIC_CLIENT_ID ||
        !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(returnedClientId)) {
      throw new ChatGptSignInError('authorization-failed');
    }
    return { code, clientId: returnedClientId };
  }

  // Reauthorization may omit client_id; if supplied, it must match the saved registration.
  if (returnedClientId !== undefined && returnedClientId !== existingClientId) {
    throw new ChatGptSignInError('authorization-failed');
  }
  return { code, clientId: existingClientId };
}

interface JwkEntry extends JsonWebKey {
  kid?: string;
  use?: string;
  kty?: string;
}

interface IdTokenClaims {
  iss?: unknown;
  aud?: unknown;
  sub?: unknown;
  iat?: unknown;
  sid?: unknown;
  azp?: unknown;
  nonce?: unknown;
  exp?: unknown;
  nbf?: unknown;
  email?: unknown;
}

function decodeIdToken(idToken: string) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new ChatGptSignInError('exchange-failed');
  const [headerB64, payloadB64, signatureB64] = parts as [string, string, string];

  try {
    const decoder = new TextDecoder();
    return {
      header: JSON.parse(decoder.decode(fromBase64Url(headerB64))) as { alg?: unknown; kid?: unknown } | null,
      claims: JSON.parse(decoder.decode(fromBase64Url(payloadB64))) as IdTokenClaims | null,
      signature: fromBase64Url(signatureB64),
      signedPart: `${headerB64}.${payloadB64}`,
    };
  } catch {
    throw new ChatGptSignInError('exchange-failed');
  }
}

async function fetchSigningKeys(expectedKid: string | undefined, signal?: AbortSignal): Promise<JwkEntry[]> {
  let jwks: { keys?: unknown } | null;
  try {
    const response = await fetchProvider(CHATGPT_JWKS_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal,
    });
    jwks = (await response.json()) as { keys?: unknown } | null;
  } catch (cause) {
    signal?.throwIfAborted();
    const kind = asProviderFailure(cause).error.code === 'network' ? 'network' : 'exchange-failed';
    throw new ChatGptSignInError(kind);
  }

  if (!Array.isArray(jwks?.keys)) throw new ChatGptSignInError('exchange-failed');
  return (jwks.keys as JwkEntry[]).filter(
    (entry) =>
      entry &&
      entry.kty === 'RSA' &&
      (!entry.use || entry.use === 'sig') &&
      (expectedKid === undefined || entry.kid === expectedKid),
  );
}

async function verifySignature(
  candidates: JwkEntry[],
  signedPart: string,
  signature: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  const signingInput = new TextEncoder().encode(signedPart);
  for (const jwk of candidates) {
    try {
      const key = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      );
      if (await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signingInput)) {
        return true;
      }
    } catch {
      // A malformed key can precede a usable key in the JWKS.
    }
  }
  return false;
}

export async function verifyIdToken(
  idToken: string,
  expectedClientId: string,
  expectedNonce: string,
  signal?: AbortSignal,
): Promise<{ subject: string; email?: string }> {
  const { header, claims, signature, signedPart } = decodeIdToken(idToken);
  if (header?.alg !== 'RS256') throw new ChatGptSignInError('exchange-failed');

  const expectedKid = typeof header.kid === 'string' ? header.kid : undefined;
  const candidates = await fetchSigningKeys(expectedKid, signal);
  if (!candidates.length || !(await verifySignature(candidates, signedPart, signature)) || !claims) {
    throw new ChatGptSignInError('exchange-failed');
  }

  const now = Date.now();
  const audMatch =
    claims.aud === expectedClientId ||
    (Array.isArray(claims.aud) && claims.aud.includes(expectedClientId));
  const validExp =
    typeof claims.exp === 'number' &&
    Number.isFinite(claims.exp) &&
    claims.exp * 1000 > now - CLOCK_SKEW_MS;
  const validNbf =
    claims.nbf === undefined ||
    (typeof claims.nbf === 'number' &&
      Number.isFinite(claims.nbf) &&
      claims.nbf * 1000 <= now + CLOCK_SKEW_MS);

  if (
    claims.iss !== CHATGPT_AUTH_ISSUER ||
    !audMatch ||
    (Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== expectedClientId) ||
    (claims.azp !== undefined && claims.azp !== expectedClientId) ||
    claims.nonce !== expectedNonce ||
    typeof claims.iat !== 'number' || !Number.isFinite(claims.iat) || claims.iat * 1000 > now + CLOCK_SKEW_MS ||
    (claims.sid !== undefined && (typeof claims.sid !== 'string' || !claims.sid.trim())) ||
    !validExp ||
    !validNbf ||
    typeof claims.sub !== 'string' ||
    !claims.sub.trim()
  ) {
    throw new ChatGptSignInError('exchange-failed');
  }

  const email = typeof claims.email === 'string' ? claims.email.trim() || undefined : undefined;
  return { subject: claims.sub, email };
}
