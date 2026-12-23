import { ProviderFailure } from './errors';

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isLoopbackHostname(hostname: string): boolean {
  return loopbackHosts.has(hostname.toLowerCase());
}

export function parseBaseUrl(value?: string): URL {
  let url: URL;
  try {
    url = new URL(value ?? '');
  } catch {
    throw new ProviderFailure('bad-request', { reason: 'invalid-base-url' });
  }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHostname(url.hostname));
  if (!secure || !url.hostname || url.hostname.includes('*') || url.username || url.password || /[?#]/.test(url.href)) {
    throw new ProviderFailure('bad-request', { reason: 'invalid-base-url' });
  }
  return url;
}
