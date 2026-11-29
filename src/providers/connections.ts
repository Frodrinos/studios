import type { ProviderConfig, ProviderId, Settings } from '@/src/core/contracts';
import { getSettings, listConnections, removeConnection } from '@/src/core/settings';
import { ANTHROPIC_PRESET } from './anthropic-preset';
import { forgetChatGptAuthStatus } from './auth-controller';
import { forgetChatGptAccounts, withChatGptSessionLock } from './chatgpt-accounts';
import { CHATGPT_SIGNIN_ORIGINS } from './chatgpt-auth';
import { clearChatGptUsage } from './chatgpt-usage';
import { GEMINI_PRESET } from './gemini';
import { clearGeminiQuota } from './gemini-quota';
import { isOpenAICompatible, OPENAI_COMPATIBLE_PRESETS } from './openai-compatible';
import { removeHostPermissions } from './permissions';

export interface DeleteConnectionResult {
  settings: Settings;
  /** False when ChatGPT did not confirm revoking the session. Local data is deleted either way. */
  revoked: boolean;
}

/** Endpoints a connection needs host access to (ChatGPT also needs its sign-in callback). */
export function connectionEndpoints(config: ProviderConfig): string[] {
  if (config.id === 'chatgpt') return [...CHATGPT_SIGNIN_ORIGINS];
  if (config.id === 'anthropic') return [ANTHROPIC_PRESET.baseUrl];
  const preset = config.id === 'gemini'
    ? GEMINI_PRESET.baseUrl
    : isOpenAICompatible(config.id) ? OPENAI_COMPATIBLE_PRESETS[config.id].baseUrl : undefined;
  const baseUrl = config.baseUrl?.trim() || preset;
  return baseUrl ? [baseUrl] : [];
}

function hostOf(endpoint: string): string | null {
  try {
    const url = new URL(endpoint);
    return `${url.protocol}//${url.hostname}`;
  } catch {
    return null;
  }
}

async function removeUnusedHostPermissions(deleted: ProviderConfig, remaining: ProviderConfig[]): Promise<void> {
  const needed = new Set(remaining.flatMap(connectionEndpoints).map(hostOf));
  needed.add('https://meet.google.com');
  const unused = connectionEndpoints(deleted).filter((endpoint) => {
    const host = hostOf(endpoint);
    return host !== null && !needed.has(host);
  });
  await removeHostPermissions(unused);
}

export async function deleteConnection(id: ProviderId): Promise<DeleteConnectionResult> {
  if (id === 'chatgpt') {
    return withChatGptSessionLock(async () => {
      const deleted = (await getSettings()).connections.chatgpt;
      const settings = await removeConnection('chatgpt');
      const revoke = await forgetChatGptAccounts(deleted);
      const revoked = await revoke();
      await clearChatGptUsage();
      await forgetChatGptAuthStatus();
      if (deleted) await removeUnusedHostPermissions(deleted, listConnections(settings));
      return { settings, revoked };
    });
  }
  const deleted = (await getSettings()).connections[id];
  const settings = await removeConnection(id);
  if (id === 'gemini') {
    await clearGeminiQuota();
  }
  if (deleted) await removeUnusedHostPermissions(deleted, listConnections(settings));
  return { settings, revoked: true };
}
