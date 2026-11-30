import { browser } from '#imports';
import { settingsGate } from '@/src/core/consent';
import { getSettings } from '@/src/core/settings';
import { CHATGPT_RUNTIME_ORIGINS } from '@/src/providers/chatgpt-auth';
import { connectionEndpoints } from '@/src/providers/connections';
import { readProviderDiagnostics } from '@/src/providers/diagnostics';
import { hasHostPermissions } from '@/src/providers/permissions';
import { getProviderPreset } from '@/src/ui/provider-adapter';

/** Where people write about a problem (Settings → Report a problem). */
export const SUPPORT_EMAIL = 'kerquismanagment@gmail.com';
/** GitHub Issues of the public repository. The link is not shown while this is empty. */
export const SUPPORT_ISSUES_URL: string = 'https://github.com/Frodrinos/studios/issues';

/** Only called by the popup, when "Copy report data" is pressed. */
export async function buildDiagnosticsReport(): Promise<string> {
  const [settings, { os }, providerDiagnostics] = await Promise.all([
    getSettings(),
    browser.runtime.getPlatformInfo(),
    readProviderDiagnostics(),
  ]);
  const { provider } = settings;
  const preset = provider ? getProviderPreset(provider.id) : null;
  // API catalogs and manually entered models can contain private identifiers.
  const model = preset?.fallbackModels.find(({ id }) => id === provider?.model)?.id ?? null;
  let hostPermission = 'not-applicable';
  if (provider && provider.id !== 'chrome-ai') {
    const endpoints = provider.id === 'chatgpt' ? CHATGPT_RUNTIME_ORIGINS : connectionEndpoints(provider);
    hostPermission = endpoints.length > 0 && await hasHostPermissions(endpoints) ? 'granted' : 'missing';
  }

  const chromeVersion = /\b(?:Headless)?Chrome\/(\d{1,4})\./.exec(navigator.userAgent)?.[1];
  return JSON.stringify({
    extensionVersion: browser.runtime.getManifest().version,
    chromeMajor: chromeVersion ? Number(chromeVersion) : null,
    osFamily: os,
    uiLanguage: settings.language,
    answerLanguageMode: settings.answerLanguage,
    providerFamily: provider?.id ?? null,
    modelId: model,
    assistantGate: settingsGate(settings),
    hostPermission,
    lastProviderError: providerDiagnostics.lastProviderError,
    lastFirstTokenMs: providerDiagnostics.lastFirstTokenMs,
  }, null, 2);
}
