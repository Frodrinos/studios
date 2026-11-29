// Background service worker. It hosts the AI providers, so API keys never leave this context, and
// serves the Meet content script.
import { settingsGate } from '@/src/core/consent';
import { SETTINGS_PORT } from '@/src/core/contracts';
import type {
  BackgroundToContentMessage,
  ChatGptRefreshResponse,
  ContentToBackgroundMessage,
  ExtensionAuthMessage,
  OpenSettingsResponse,
  ShortcutBindings,
} from '@/src/core/runtime-messages';
import { isMeetUrl, MEET_TABS } from '@/src/core/runtime-messages';
import { serveSettingsPort } from '@/src/core/settings-bridge';
import { getSettings, restrictStorageToTrustedContexts, updateConnection, watchSettings } from '@/src/core/settings';
import { createUpdateDeferral } from '@/src/core/update-deferral';
import {
  createBackgroundAuthController,
  isTrustedExtensionSender,
  openSettingsPopup,
} from '@/src/providers/auth-controller';
import { getAuthState } from '@/src/providers/chatgpt-accounts';
import { ensureFreshChatGptConfig } from '@/src/providers/chatgpt-auth';
import {
  clearChatGptTabUsage,
  getChatGptUsage,
  getLowLimitWarning,
  recordChatGptAnswer,
  recordChatGptRateLimit,
  type ChatGptLimitWarning,
} from '@/src/providers/chatgpt-usage';
import { asProviderFailure, ProviderFailure } from '@/src/providers/errors';
import { recordDiagnosticsError, recordDiagnosticsFirstToken } from '@/src/providers/diagnostics';
import { createGeneratePortServer, gateError } from '@/src/providers/port-server';

type Reply = (response: unknown) => void;

export default defineBackground(() => {
  // Reading these records migrates installations that still have plaintext credentials.
  void restrictStorageToTrustedContexts()
    .then(() => Promise.all([getSettings(), getAuthState()]))
    .catch(() => console.warn('[suflyor] Could not migrate saved credentials'));

  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'install') {
      void browser.tabs.create({ url: browser.runtime.getURL('/onboarding.html') });
    }
  });

  const authController = createBackgroundAuthController();
  const reportAuthFailure = () => console.warn('[suflyor] Could not update background sign-in state');

  // Refuses every generation unless the active connection has consent.
  const serveGenerate = createGeneratePortServer(() => getSettings(), {
    onProviderError: recordDiagnosticsError,
    onFirstToken: recordDiagnosticsFirstToken,
    onAnswerComplete: async ({ providerId, tabId, usage }) => {
      if (providerId !== 'chatgpt') return;
      await recordChatGptAnswer(tabId, usage);
    },
    onRateLimit: async ({ providerId, tabId, rateLimit }) => {
      if (providerId !== 'chatgpt') return;
      await recordChatGptRateLimit(rateLimit);
      const message: BackgroundToContentMessage = { type: 'suflyor/limit-warning', warning: getLowLimitWarning(rateLimit) };
      await browser.tabs.sendMessage(tabId, message).catch(() => {});
    },
    onGeminiCatalogRefresh: async (models, fetchedAt, config) => {
      await updateConnection('gemini', { cachedModels: { models, fetchedAt } }, (saved) =>
        saved.apiKey === config.apiKey && saved.baseUrl === config.baseUrl && saved.savedAt === config.savedAt &&
        (saved.cachedModels?.fetchedAt ?? 0) < fetchedAt);
    },
  });

  // An update applied mid-call would kill the assistant in that call: wait until no call is open.
  const updateDeferral = createUpdateDeferral({
    meetTabUrls: async () => (await browser.tabs.query({ url: MEET_TABS })).map((tab) => tab.url),
    reload: () => browser.runtime.reload(),
    keepAlive: () => browser.runtime.getPlatformInfo(),
  });
  browser.runtime.onUpdateAvailable.addListener(() => updateDeferral.updateAvailable());

  // Register wake-up listeners synchronously on each service worker start.
  browser.tabs.onUpdated.addListener((tabId, change, tab) => {
    void authController.tabUpdated(tabId, change.url ?? tab.pendingUrl ?? tab.url).catch(reportAuthFailure);
    if (change.url) updateDeferral.tabsChanged();
  });
  browser.tabs.onRemoved.addListener((tabId) => {
    void authController.tabRemoved(tabId).catch(reportAuthFailure);
    void clearChatGptTabUsage(tabId);
    updateDeferral.tabsChanged();
  });

  // Meet tabs reconnect their settings port lazily (see createRemoteSettingsStore): nudge them after a
  // change. Coalesced, so a burst of writes (slider ticks) sends one message per tab.
  let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
  const nudgeMeetTabs = async () => {
    const message: BackgroundToContentMessage = { type: 'suflyor/settings-changed' };
    for (const tab of await browser.tabs.query({ url: MEET_TABS })) {
      if (tab.id !== undefined) void browser.tabs.sendMessage(tab.id, message).catch(() => {});
    }
  };
  watchSettings((settings) => {
    // Withdrawn consent or a removed connection stops running answers now, not only the next one.
    // Meet tabs stop their caption observer themselves as soon as the new settings reach them.
    if (settingsGate(settings) !== 'active') serveGenerate.abortAll(gateError('consent-required'));
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(() => void nudgeMeetTabs().catch(() => {}), 300);
  });

  browser.runtime.onConnect.addListener((port) => {
    if (port.name === SETTINGS_PORT) {
      if (isMeetUrl(port.sender?.url)) serveSettingsPort(port);
      else port.disconnect();
      return;
    }
    // Validates the port name and Meet sender and limits concurrent generations per tab.
    serveGenerate(port);
  });

  /** Messages from the Meet content script. Returns true when the reply comes later. */
  const onMeetMessage = (msg: Partial<ContentToBackgroundMessage> | null, reply: Reply): true | undefined => {
    switch (msg?.type) {
      case 'suflyor/open-settings':
        void openSettingsPopup().then(
          (opened) => reply({ opened } satisfies OpenSettingsResponse),
          () => reply({ opened: false } satisfies OpenSettingsResponse),
        );
        return true;
      case 'suflyor/get-limit-warning':
        void readLimitWarning().then(reply, () => reply(null));
        return true;
      case 'suflyor/get-shortcuts':
        void readShortcuts().then(reply, () => reply({ toggleOverlay: null, answerLatest: null } satisfies ShortcutBindings));
        return true;
    }
  };

  /** Messages from extension pages (popup, onboarding). Returns true when the reply comes later. */
  const onExtensionMessage = (msg: Partial<ExtensionAuthMessage> | null, reply: Reply): true | undefined => {
    switch (msg?.type) {
      case 'suflyor/auth-start':
        if (msg.provider === 'chatgpt' || msg.provider === 'openrouter') {
          void authController.start(msg.provider, { newAccount: msg.newAccount }).catch(reportAuthFailure);
          reply({ started: true });
        }
        return;
      case 'suflyor/chatgpt-refresh':
        void refreshChatGptCredentials().then(reply);
        return true;
      case 'suflyor/auth-clear-status':
        void authController.clear().then(() => reply({ ok: true }), () => {
          reportAuthFailure();
          reply({ ok: false });
        });
        return true;
    }
  };

  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (isMeetUrl(sender.url)) return onMeetMessage(message as Partial<ContentToBackgroundMessage> | null, sendResponse);
    if (isTrustedExtensionSender(sender)) return onExtensionMessage(message as Partial<ExtensionAuthMessage> | null, sendResponse);
  });

  void authController.recover().catch(reportAuthFailure);

  // Keyboard shortcuts are delivered to the background; relay them to the active Meet tab.
  browser.commands.onCommand.addListener(async (command, commandTab) => {
    if (command !== 'toggle-overlay' && command !== 'answer-latest') return;
    // Use the tab Chrome delivered the shortcut for, not whatever is active after the worker wakes.
    const tab = commandTab ?? (await browser.tabs.query({ active: true, currentWindow: true }))[0];
    if (tab?.id === undefined || !isMeetUrl(tab.url)) return;
    const message: BackgroundToContentMessage = { type: 'suflyor/command', command };
    await browser.tabs.sendMessage(tab.id, message).catch(() => {});
  });
});

/** The low ChatGPT limit warning for the overlay, or null when ChatGPT is not the active connection. */
async function readLimitWarning(): Promise<ChatGptLimitWarning | null> {
  const settings = await getSettings();
  if (settings.provider?.id !== 'chatgpt') return null;
  return getLowLimitWarning((await getChatGptUsage()).rateLimit);
}

async function readShortcuts(): Promise<ShortcutBindings> {
  const commands = await browser.commands.getAll();
  const shortcut = (name: string) => commands.find((command) => command.name === name)?.shortcut?.trim() || null;
  return { toggleOverlay: shortcut('toggle-overlay'), answerLatest: shortcut('answer-latest') };
}

async function refreshChatGptCredentials(): Promise<ChatGptRefreshResponse> {
  try {
    const { connections } = await getSettings();
    if (!connections.chatgpt) throw new ProviderFailure('auth');
    await ensureFreshChatGptConfig(connections.chatgpt);
    return { ok: true };
  } catch (cause) {
    const { error } = asProviderFailure(cause);
    console.warn(`[suflyor] ChatGPT credential refresh failed (${error.code})`);
    return { ok: false, error };
  }
}
