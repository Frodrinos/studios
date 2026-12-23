// Background service worker. It hosts the AI providers, so API keys never leave this context, and
// serves the meeting content scripts (Google Meet, and the Zoom web client once the user picks it).
import {
  SETTINGS_PORT, type GenerateRequest, type MeetingPlatform, type ModelInfo, type ProviderConfig, type StreamChunk,
} from '@/src/core/contracts';
import type {
  BackgroundToContentMessage,
  ChatGptRefreshResponse,
  ContentToBackgroundMessage,
  ExtensionAuthMessage,
  OpenSettingsResponse,
  ScreenCaptureResponse,
  ShortcutBindings,
} from '@/src/core/runtime-messages';
import { ANSWER_TEST_COMMAND, isMeetingPageUrl, isZoomUrl, MEETING_COMMANDS, MEETING_TABS } from '@/src/core/runtime-messages';
import { createScreenCapture, encodeScreenshot, redactScreenshot } from '@/src/core/screen-capture';
import {
  createTabSurfaceHider,
  hideFrameSurfacesScript,
  restoreFrameSurfacesScript,
  type SurfaceHideScripting,
} from '@/src/core/surface-hide';
import { capturePaintedTab } from '@/src/core/visible-tab';
import { connectionIdentity } from '@/src/core/consent';
import {
  activateContextSet,
  createContextActivationBridge,
  deactivateContextSet,
  getContextActivation,
  invalidationTouchesActiveSet,
  isConnectionConfirmedForContext,
  reconcileActivationOnSettingsChange,
  setContextEnabled,
  syncActivationWithStore,
  watchContextActivation,
} from '@/src/docs/activation';
import { createDocsOffscreenClient } from '@/src/docs/client';
import { createKeywordRequester } from '@/src/docs/keywords';
import { createDocsContextService } from '@/src/docs/service';
import { getDocsStore } from '@/src/docs/store';
import { chromeOcrClientDeps, createOcrClient, ocrLanguages } from '@/src/ocr/client';
import { serveSettingsPort } from '@/src/core/settings-bridge';
import { showUpdateNoticeInMeetingTabs } from '@/src/core/update-notice-tabs';
import { renderUpdateNotice } from '@/src/ui/overlay/update-notice';
import {
  applySettingsEdits, getSettings, migrateLegacySettings, restrictStorageToTrustedContexts, updateConnection,
  watchSettings,
} from '@/src/core/settings';
import { createUpdateDeferral } from '@/src/core/update-deferral';
import {
  createBackgroundAuthController,
  isTrustedExtensionSender,
  openSettingsPopup,
} from '@/src/providers/auth-controller';
import { migrateLegacyChatGptAuth } from '@/src/providers/chatgpt-accounts';
import { ensureFreshChatGptConfig } from '@/src/providers/chatgpt-auth';
import {
  clearChatGptTabUsage,
  getChatGptUsage,
  getLowLimitWarning,
  recordChatGptAnswer,
  recordChatGptRateLimit,
  type ChatGptLimitWarning,
} from '@/src/providers/chatgpt-usage';
import { chromeAiAcceptsImages } from '@/src/providers/chrome-ai';
import { asProviderFailure, ProviderFailure } from '@/src/providers/errors';
import { streamGeminiWithFallback, usesGeminiFallback } from '@/src/providers/gemini-fallback';
import { catalogAllowsImages, streamWithImageFallback } from '@/src/providers/images';
import { createProvider } from '@/src/providers/index';
import { recordDiagnosticsError, recordDiagnosticsFirstToken } from '@/src/providers/diagnostics';
import { createGeneratePortServer, gateError } from '@/src/providers/port-server';
import { encodeTestsScreenshot } from '@/src/tests/crop';
import type { TestsBackgroundMessage, TestsCardAction, TestsHideResponse, TestsPingResponse } from '@/src/tests/messages';
import { createTestsService } from '@/src/tests/service';
import { hasZoomAccess } from '@/src/zoom/access';
import { createZoomAccessGuard } from '@/src/zoom/access-guard';
import { chromeZoomRegistrationDeps, createZoomRegistrationSync } from '@/src/zoom/registration';

type Reply = (response: unknown) => void;

/** The only thing the screen question remembers: the user confirmed its one-time notice. */
const screenAcknowledged = storage.defineItem<boolean>('local:screenQuestionAcknowledged', { fallback: false });
/** The only thing the standalone Tests feature remembers: the user confirmed its one-time notice. */
const testsAcknowledged = storage.defineItem<boolean>('local:testsScreenshotAcknowledged', { fallback: false });

const NO_SHORTCUTS: ShortcutBindings = { toggleOverlay: null, answerLatest: null, screenQuestion: null };
const TESTS_CARD_ACTIONS = new Set<TestsCardAction['action']>([
  'close', 'notice-confirm', 'notice-cancel', 'retry', 'open-settings',
]);

export default defineBackground(() => {
  void restrictStorageToTrustedContexts()
    .then(() => Promise.all([migrateLegacySettings(), migrateLegacyChatGptAuth()]))
    .catch(() => console.warn('[Studios] Could not migrate saved credentials'));

  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'install') {
      void browser.tabs.create({ url: browser.runtime.getURL('/onboarding.html') });
    }
    if (reason === 'update') {
      void getSettings().then((settings) => showUpdateNoticeInMeetingTabs(settings, {
        queryTabs: (url) => browser.tabs.query({ url }),
        inject: (tabId, text, position) =>
          browser.scripting.executeScript({ target: { tabId }, func: renderUpdateNotice, args: [text, position] }),
      })).catch(() => {});
    }
  });

  const docsStore = getDocsStore();
  const docsService = createDocsContextService(docsStore, {
    requestKeywords: createKeywordRequester((config) => createProvider(config)),
  });
  const docsOffscreenClient = createDocsOffscreenClient();
  const contextBridge = createContextActivationBridge(getSettings, docsStore);
  void docsStore.sweepExpiredStagingJobs().catch(() => {});
  void syncActivationWithStore(docsStore).catch(() => {});

  const authController = createBackgroundAuthController();
  const reportAuthFailure = () => console.warn('[Studios] Could not update background sign-in state');

  // An import saves its files one by one: until it ends, the active set is newer than its activation record.
  const followImport = () => syncActivationWithStore(docsStore).catch(() => null);

  // Zoom access removed during a call stops the open Zoom tabs; see `permissions.onRemoved` below.
  const zoomAccess = createZoomAccessGuard({
    hasAccess: hasZoomAccess,
    tabIds: async () => (await browser.tabs.query({})).flatMap((tab) => (tab.id === undefined ? [] : [tab.id])),
    stopTab: (tabId) => {
      const message: BackgroundToContentMessage = { type: 'suflyor/zoom-access-removed' };
      void browser.tabs.sendMessage(tabId, message).catch(() => {});
    },
    abortAnswers: () => serveGenerate.abortPages(isZoomUrl),
  });

  // Refuses every generation unless the active connection has consent.
  const serveGenerate = createGeneratePortServer(() => getSettings(), {
    allowsPage: (sender) => zoomAccess.allows(sender),
    resolveContext: async (params) => {
      if (!params.expectedSnapshot) await followImport();
      return docsService.attachContext(params);
    },
    verifyContextSnapshot: (snapshot, settings) => docsService.isSnapshotCurrent(snapshot, settings),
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
    onGeminiCatalogRefresh: saveGeminiCatalog,
  });

  // The Zoom content script is registered only while Zoom is picked and Zoom access is granted.
  const syncZoomScript = createZoomRegistrationSync(chromeZoomRegistrationDeps(async () => (await getSettings()).platform));
  void syncZoomScript();
  browser.permissions.onAdded.addListener(() => void syncZoomScript());
  browser.permissions.onRemoved.addListener(() => {
    void zoomAccess.permissionsRemoved().catch(() => {});
    void syncZoomScript();
  });

  // Tabs that may run a meeting content script. Filtered by URL as well: a tab whose URL Studios may
  // not see (Zoom without access) never counts.
  const meetingTabs = async () =>
    (await browser.tabs.query({ url: MEETING_TABS })).filter((tab) => isMeetingPageUrl(tab.url));

  // An update applied mid-call would kill the assistant in that call: wait until no call is open.
  const updateDeferral = createUpdateDeferral({
    meetingTabUrls: async () => (await meetingTabs()).map((tab) => tab.url),
    extensionPageOpen: async () =>
      (await browser.runtime.getContexts({ contextTypes: ['POPUP', 'TAB'] })).length > 0,
    reload: () => browser.runtime.reload(),
    keepAlive: () => browser.runtime.getPlatformInfo(),
  });
  browser.runtime.onUpdateAvailable.addListener(() => updateDeferral.updateAvailable());

  // Shared on-device OCR client (offscreen document) for screen questions and standalone Tests.
  const ocrClient = createOcrClient(chromeOcrClientDeps());

  const acceptsImages = async (config: ProviderConfig) =>
    catalogAllowsImages(config) && (config.id !== 'chrome-ai' || (await chromeAiAcceptsImages()));

  const streamTestsAnswer = async function* (
    resolved: ProviderConfig,
    request: GenerateRequest,
    signal: AbortSignal,
  ): AsyncIterable<StreamChunk> {
    const config = await ensureFreshChatGptConfig(resolved, signal);
    if (signal.aborted) return;
    const open = (attempt: GenerateRequest) => (usesGeminiFallback(config)
      ? streamGeminiWithFallback(config, attempt, signal, {
          createProvider: (cfg, onGeminiRateLimit) => createProvider(cfg, { onGeminiRateLimit }),
          saveCatalog: (models, fetchedAt) => saveGeminiCatalog(models, fetchedAt, config),
        })
      : createProvider(config, {
          onRateLimit: (rateLimit) => {
            if (config.id === 'chatgpt') void recordChatGptRateLimit(rateLimit).catch(() => {});
          },
        }).stream({ ...attempt, model: config.model }, signal));

    const started = performance.now();
    let firstTokenRecorded = false;
    for await (const chunk of streamWithImageFallback(request, open)) {
      if (signal.aborted) return;
      if (chunk.type === 'text' && !firstTokenRecorded && chunk.text.trim()) {
        firstTokenRecorded = true;
        void recordDiagnosticsFirstToken(Math.max(0, Math.round(performance.now() - started))).catch(() => {});
      } else if (chunk.type === 'error') {
        void recordDiagnosticsError(chunk.error.code, chunk.error.reason).catch(() => {});
      } else if (chunk.type === 'done' && config.id === 'chatgpt') {
        void recordChatGptAnswer(0, chunk.usage).catch(() => {});
      }
      yield chunk;
    }
  };

  const sendToTestsCard = async <T = unknown>(tabId: number, message: TestsBackgroundMessage): Promise<T | undefined> =>
    browser.tabs.sendMessage(tabId, message, { frameId: 0 }).catch(() => undefined) as Promise<T | undefined>;

  const surfaceHideScripting: SurfaceHideScripting = {
    hide: async (tabId, ownTag, allowCallerRedact, token) =>
      (await browser.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: hideFrameSurfacesScript,
        args: [ownTag, allowCallerRedact, token],
      })) as Array<{ frameId?: number; result?: { hid: number; confirmed: boolean } }>,
    restore: async (tabId, token) => {
      await browser.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: restoreFrameSurfacesScript,
        args: [token],
      });
    },
  };
  const hideForTestsCapture = createTabSurfaceHider(surfaceHideScripting, 'suflyor-tests-card');
  const hideForScreenCapture = createTabSurfaceHider(surfaceHideScripting, 'suflyor-overlay');

  // Standalone Tests feature (Alt+Q on any web page, activeTab + scripting, memory-only).
  const testsService = createTestsService({
    settings: getSettings,
    acknowledged: () => testsAcknowledged.getValue(),
    acknowledge: () => testsAcknowledged.setValue(true),
    shortcut: async () => (await shortcutLookup())(ANSWER_TEST_COMMAND),
    acceptsImages,
    tab: (tabId) => browser.tabs.get(tabId).catch(() => undefined),
    ensureCard: async (tabId) => {
      await browser.scripting.executeScript({ target: { tabId }, files: ['/tests-card.js'] });
      return true;
    },
    pingCard: async (tabId) => (await sendToTestsCard<TestsPingResponse>(tabId, { type: 'suflyor/tests-ping' }))?.open === true,
    cardLoaded: async (tabId) => (await sendToTestsCard<TestsPingResponse>(tabId, { type: 'suflyor/tests-ping' })) !== undefined,
    hideCard: async (tabId) => {
      const res = await sendToTestsCard<TestsHideResponse>(tabId, { type: 'suflyor/tests-hide' });
      return res ?? { ok: false, confirmed: false };
    },
    hideOtherSurfaces: hideForTestsCapture,
    sendState: async (tabId, state, meta) => {
      await sendToTestsCard(tabId, { type: 'suflyor/tests-state', state, meta });
    },
    closeCard: async (tabId) => {
      await sendToTestsCard(tabId, { type: 'suflyor/tests-close' });
    },
    capture: (windowId, tabId) => capturePaintedTab(windowId, tabId, 'image/jpeg'),
    redact: redactScreenshot,
    encodeCrop: encodeTestsScreenshot,
    ocr: ocrClient,
    stream: streamTestsAnswer,
    context: {
      snapshot: async (settings) => {
        await followImport();
        return docsService.getSnapshot(settings);
      },
      isSnapshotCurrent: (snapshot, settings) => docsService.isSnapshotCurrent(snapshot, settings),
      attach: ({ request, primary, secondary, compact, config, settings, expectedSnapshot, signal }) =>
        docsService.attachContext({
          request,
          query: { path: 'tests', primary, ...(secondary ? { secondary } : {}), ...(compact ? { compact: true } : {}) },
          config,
          settings,
          expectedSnapshot,
          signal,
        }),
    },
    notifyMeetingTab: async (tabId) => {
      const message: BackgroundToContentMessage = { type: 'suflyor/tests-meeting-hint' };
      await browser.tabs.sendMessage(tabId, message).catch(() => {});
    },
    openSettings: () => openSettingsPopup().catch(() => false),
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });

  /** Stops every running answer that uses the documents and forgets the cached ones. */
  const stopContextAnswers = () => {
    serveGenerate.abortContextChanged();
    testsService.clearContextCache();
  };

  // Register wake-up listeners synchronously on each service worker start.
  browser.tabs.onUpdated.addListener((tabId, change, tab) => {
    void authController.tabUpdated(tabId, change.url ?? tab.pendingUrl ?? tab.url).catch(reportAuthFailure);
    if (change.status) void testsService.tabNavigated(tabId);
    if (change.url) updateDeferral.tabsChanged();
  });
  browser.tabs.onRemoved.addListener((tabId) => {
    void authController.tabRemoved(tabId).catch(reportAuthFailure);
    void clearChatGptTabUsage(tabId);
    testsService.tabRemoved(tabId);
    updateDeferral.tabsChanged();
  });

  // Meeting tabs reconnect their settings port lazily (see createRemoteSettingsStore): nudge them after a
  // change. Coalesced, so a burst of writes (slider ticks) sends one message per tab.
  let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
  let lastPlatform: MeetingPlatform | undefined;
  const nudgeMeetingTabs = async () => {
    const message: BackgroundToContentMessage = { type: 'suflyor/settings-changed' };
    for (const tab of await meetingTabs()) {
      if (tab.id !== undefined) void browser.tabs.sendMessage(tab.id, message).catch(() => {});
    }
  };
  watchSettings((settings) => {
    // Withdrawn consent or a removed connection stops that destination's running answers now, even if
    // another consented connection is active. Meeting tabs stop their caption observer once settings arrive.
    serveGenerate.abortRevoked(settings, gateError('consent-required'));
    testsService.onSettingsChanged(settings);
    void reconcileActivationOnSettingsChange(settings).catch(() => {});
    if (settings.platform !== lastPlatform) {
      lastPlatform = settings.platform;
      void syncZoomScript();
    }
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(() => void nudgeMeetingTabs().catch(() => {}), 300);
  });

  watchContextActivation(() => {
    stopContextAnswers();
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(() => void nudgeMeetingTabs().catch(() => {}), 150);
  });

  browser.runtime.onConnect.addListener((port) => {
    if (port.name === SETTINGS_PORT) {
      if (isZoomUrl(port.sender?.url)) serveSettingsPort(port, undefined, contextBridge, () => zoomAccess.allows(port.sender));
      else if (isMeetingPageUrl(port.sender?.url)) serveSettingsPort(port, undefined, contextBridge);
      else port.disconnect();
      return;
    }
    // Validates the port name and meeting sender and limits concurrent generations per tab.
    serveGenerate(port);
  });

  // Screenshots for the screen question; the image only passes through memory.
  const captureScreen = createScreenCapture({
    settings: getSettings,
    acknowledged: () => screenAcknowledged.getValue(),
    acceptsImages,
    tab: (tabId) => browser.tabs.get(tabId).catch(() => undefined),
    hideOtherSurfaces: hideForScreenCapture,
    capture: capturePaintedTab,
    redact: redactScreenshot,
    encode: encodeScreenshot,
    ocr: ocrClient,
    id: () => crypto.randomUUID(),
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });

  const triggerAnswerTest = async (tabId?: number) => {
    const tab = tabId !== undefined
      ? await browser.tabs.get(tabId).catch(() => undefined)
      : await activeTab();
    if (tab) await testsService.toggle(tab);
  };

  /** Messages from a meeting content script. Returns true when the reply comes later. */
  const onMeetingMessage = (
    msg: Partial<ContentToBackgroundMessage> | null, sender: Browser.runtime.MessageSender, reply: Reply,
  ): true | undefined => {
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
        void readShortcuts().then(reply, () => reply(NO_SHORTCUTS));
        return true;
      case 'suflyor/screen-capture':
        void (async () => {
          // The shortcut lets Chrome capture the tab even without site access.
          if (!(await zoomAccess.allows(sender))) return reply({ ok: false, reason: 'unavailable' } satisfies ScreenCaptureResponse);
          reply(await captureScreen.capture(sender, msg.probe === true, msg.region, msg.expectedDestination, msg.redactRect));
        })();
        return true;
      case 'suflyor/screen-result':
        if (typeof msg.captureId !== 'string') return;
        void captureScreen.result(sender, msg.captureId).then(reply);
        return true;
      case 'suflyor/screen-acknowledge':
        void screenAcknowledged.setValue(true).then(() => reply({ ok: true }), () => reply({ ok: false }));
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
      case 'suflyor/settings-edits':
        if (!Array.isArray(msg.edits)) return;
        void applySettingsEdits(msg.edits).then(() => reply({ ok: true }), () => reply({ ok: false }));
        return true;
      case 'suflyor/answer-test':
        void triggerAnswerTest(typeof msg.tabId === 'number' ? msg.tabId : undefined)
          .then(() => reply({ ok: true }), () => reply({ ok: false }));
        return true;
      case 'suflyor/docs-invalidate':
        void (async () => {
          const invalidatedSetId = typeof msg.setId === 'string' ? msg.setId : undefined;
          docsService.invalidate(invalidatedSetId);
          // Answers in flight are stopped only when their own set changed (or the scope is unknown).
          const activeBefore = await getContextActivation().catch(() => null);
          if (invalidationTouchesActiveSet(invalidatedSetId, activeBefore)) {
            stopContextAnswers();
          }
          const activation = await syncActivationWithStore(docsStore).catch(() => null);
          void nudgeMeetingTabs().catch(() => {});
          reply({ ok: true, activation });
        })();
        return true;
      case 'suflyor/docs-activate':
        if (typeof msg.setId !== 'string' || !msg.setId) return;
        void (async () => {
          const [settings, set, docs] = await Promise.all([
            getSettings(),
            docsStore.getSet(msg.setId!),
            docsStore.listDocuments(msg.setId!),
          ]);
          if (!set) {
            reply({ ok: false, reason: 'not-found' });
            return;
          }
          const result = await activateContextSet({
            set,
            docs,
            settings,
            getFreshSettings: getSettings,
            store: docsStore,
            ...(typeof msg.confirmConnectionIdentity === 'string'
              ? { confirmConnectionIdentity: msg.confirmConnectionIdentity }
              : {}),
          });
          if (result.ok) {
            docsService.invalidate();
            stopContextAnswers();
            void nudgeMeetingTabs().catch(() => {});
          }
          reply(result);
        })().catch(() => reply({ ok: false, reason: 'failed' }));
        return true;
      case 'suflyor/docs-deactivate':
        void (async () => {
          await deactivateContextSet();
          docsService.invalidate();
          stopContextAnswers();
          void nudgeMeetingTabs().catch(() => {});
          reply({ ok: true });
        })().catch(() => reply({ ok: false }));
        return true;
      case 'suflyor/docs-set-enabled':
        if (typeof msg.enabled !== 'boolean') return;
        void (async () => {
          const settings = await getSettings();
          const record = await setContextEnabled(msg.enabled!, settings, docsStore);
          stopContextAnswers();
          void nudgeMeetingTabs().catch(() => {});
          reply({ ok: true, activation: record });
        })().catch(() => reply({ ok: false }));
        return true;
      case 'suflyor/docs-get-activation':
        void (async () => {
          // Pure read: never triggers store sync or writes.
          const [settings, activation] = await Promise.all([getSettings(), getContextActivation()]);
          const confirmed = settings.provider
            ? await isConnectionConfirmedForContext(connectionIdentity(settings.provider))
            : false;
          reply({ ok: true, activation, confirmed });
        })().catch(() => reply({ ok: false, activation: null, confirmed: false }));
        return true;
      case 'suflyor/docs-ingest':
        if (typeof msg.jobId !== 'string' || typeof msg.setId !== 'string') return;
        void (async () => {
          const settings = await getSettings();
          const result = await docsOffscreenClient.ingest(msg.jobId!, ocrLanguages(settings.language))
            .finally(() => docsStore.deleteStagingJob(msg.jobId!).catch(() => {}));
          docsService.invalidate(msg.setId);
          const activeBefore = await getContextActivation().catch(() => null);
          if (invalidationTouchesActiveSet(msg.setId, activeBefore)) testsService.clearContextCache();
          await syncActivationWithStore(docsStore).catch(() => null);
          void nudgeMeetingTabs().catch(() => {});
          reply(result);
        })().catch((cause) =>
          reply({
            ok: false,
            jobId: msg.jobId,
            setId: msg.setId,
            added: [],
            skipped: [],
            error: cause instanceof Error ? cause.message : 'Document ingestion failed.',
          }),
        );
        return true;
      case 'suflyor/docs-ingest-cancel':
        if (typeof msg.jobId !== 'string') return;
        void docsOffscreenClient.cancel(msg.jobId).then(() => reply({ ok: true }), () => reply({ ok: false }));
        return true;
    }
  };

  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const maybeAction = message as Partial<TestsCardAction> | null;
    if (
      maybeAction?.type === 'suflyor/tests-action' &&
      typeof maybeAction.action === 'string' &&
      TESTS_CARD_ACTIONS.has(maybeAction.action as TestsCardAction['action']) &&
      sender.frameId === 0 &&
      sender.tab?.id !== undefined
    ) {
      void testsService.handleAction(sender.tab.id, maybeAction.action as TestsCardAction['action']).then(
        () => sendResponse({ ok: true }),
        () => sendResponse({ ok: false }),
      );
      return true;
    }
    if (isMeetingPageUrl(sender.url)) return onMeetingMessage(message as Partial<ContentToBackgroundMessage> | null, sender, sendResponse);
    if (isTrustedExtensionSender(sender)) return onExtensionMessage(message as Partial<ExtensionAuthMessage> | null, sendResponse);
  });

  void authController.recover().catch(reportAuthFailure);

  // Keyboard shortcuts are delivered to the background: Tests runs on any active tab, while meeting shortcuts
  // relay to the active meeting tab. A shortcut also grants activeTab for that tab.
  browser.commands.onCommand.addListener(async (name, commandTab) => {
    if (name === ANSWER_TEST_COMMAND) {
      const tab = commandTab ?? (await activeTab());
      if (tab) await testsService.toggle(tab);
      return;
    }
    const command = MEETING_COMMANDS.find((known) => known === name);
    if (!command) return;
    // Use the tab Chrome delivered the shortcut for, not whatever is active after the worker wakes.
    const tab = commandTab ?? (await activeTab());
    if (tab?.id === undefined || !isMeetingPageUrl(tab.url)) return;
    const message: BackgroundToContentMessage = { type: 'suflyor/command', command };
    await browser.tabs.sendMessage(tab.id, message).catch(() => {});
  });
});

/** Keeps a fresher model list, unless the connection was replaced while the list loaded. */
async function saveGeminiCatalog(models: ModelInfo[], fetchedAt: number, config: ProviderConfig): Promise<void> {
  await updateConnection('gemini', { cachedModels: { models, fetchedAt } }, (saved) =>
    saved.apiKey === config.apiKey && saved.baseUrl === config.baseUrl && saved.savedAt === config.savedAt &&
    (saved.cachedModels?.fetchedAt ?? 0) < fetchedAt);
}

async function activeTab(): Promise<Browser.tabs.Tab | undefined> {
  return (await browser.tabs.query({ active: true, currentWindow: true }))[0];
}

/** The low ChatGPT limit warning for the overlay, or null when ChatGPT is not the active connection. */
async function readLimitWarning(): Promise<ChatGptLimitWarning | null> {
  const settings = await getSettings();
  if (settings.provider?.id !== 'chatgpt') return null;
  return getLowLimitWarning((await getChatGptUsage()).rateLimit);
}

/** The user's current key for each command, or null when it has none. */
async function shortcutLookup(): Promise<(name: string) => string | null> {
  const commands = await browser.commands.getAll();
  return (name) => commands.find((command) => command.name === name)?.shortcut?.trim() || null;
}

async function readShortcuts(): Promise<ShortcutBindings> {
  const shortcut = await shortcutLookup();
  return {
    toggleOverlay: shortcut('toggle-overlay'),
    answerLatest: shortcut('answer-latest'),
    screenQuestion: shortcut('screen-question'),
  };
}

async function refreshChatGptCredentials(): Promise<ChatGptRefreshResponse> {
  try {
    const { connections } = await getSettings();
    if (!connections.chatgpt) throw new ProviderFailure('auth');
    await ensureFreshChatGptConfig(connections.chatgpt);
    return { ok: true };
  } catch (cause) {
    const { error } = asProviderFailure(cause);
    console.warn(`[Studios] ChatGPT credential refresh failed (${error.code})`);
    return { ok: false, error };
  }
}
