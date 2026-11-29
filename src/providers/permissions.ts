import { browser } from '#imports';
import { parseBaseUrl } from './endpoint';

const LOOPBACK_WILDCARDS = new Set(['http://127.0.0.1/*', 'http://localhost/*', 'http://[::1]/*']);

function originPattern(baseUrl: string): string {
  if (LOOPBACK_WILDCARDS.has(baseUrl)) return baseUrl;
  const url = parseBaseUrl(baseUrl);
  // Chrome treats an omitted port as a wildcard and ignores the path for host permissions.
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  return `${url.protocol}//${url.hostname}:${port}/*`;
}

/** Call directly from the initiating extension page's user gesture. */
export async function ensureHostPermission(baseUrl: string): Promise<boolean> {
  return ensureHostPermissions([baseUrl]);
}

export async function ensureHostPermissions(baseUrls: readonly string[]): Promise<boolean> {
  try {
    const origins = [...new Set(baseUrls.map(originPattern))];
    if (origins.length === 0) return true;
    return await browser.permissions.request({ origins });
  } catch {
    return false;
  }
}

export async function hasHostPermission(baseUrl: string): Promise<boolean> {
  return hasHostPermissions([baseUrl]);
}

export async function hasHostPermissions(baseUrls: readonly string[]): Promise<boolean> {
  try {
    const origins = [...new Set(baseUrls.map(originPattern))];
    if (origins.length === 0) return true;
    return await browser.permissions.contains({ origins });
  } catch {
    return false;
  }
}

export async function removeHostPermissions(baseUrls: readonly string[]): Promise<void> {
  const origins = new Set<string>();
  for (const baseUrl of baseUrls) {
    try {
      origins.add(originPattern(baseUrl));
    } catch {
      // Invalid endpoints have no corresponding grant.
    }
  }
  for (const origin of origins) {
    try {
      await browser.permissions.remove({ origins: [origin] });
    } catch {
      // Not granted, or required by the manifest.
    }
  }
}
