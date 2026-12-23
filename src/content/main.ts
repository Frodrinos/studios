// Meeting content script (Google Meet, Zoom web client):
// MeetingAdapter → UtteranceAssembler → AnswerOrchestrator (Port transport) → Overlay.
import { browser } from '#imports';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { assistantGate } from '@/src/core/consent';
import type {
  AnswerEvent, AssistantStatus, CaptionsStatus, MeetingAdapter, MeetingPlatform, PublicSettings,
} from '@/src/core/contracts';
import { SETTINGS_PORT } from '@/src/core/contracts';
import { createPortTransport } from '@/src/core/port-transport';
import { createRemoteSettingsStore, type BridgePort } from '@/src/core/remote-settings-store';
import type {
  BackgroundToContentMessage,
  ContentToBackgroundMessage,
  OpenSettingsResponse,
  ShortcutBindings,
  StatusQueryMessage,
} from '@/src/core/runtime-messages';
import { DEFAULT_SETTINGS, toPublicSettings } from '@/src/core/settings-pure';
import type { CallSurfaceReason, CallSurfaceWaitOptions } from '@/src/meet/call-surface';
import { createPipelineTrace, readDebugFlag } from '@/src/meet/debug-trace';
import type { ChatGptLimitWarning } from '@/src/providers/chatgpt-usage';
import { getOverlayStrings } from '@/src/ui/i18n/overlay';
import { mountOverlay } from '@/src/ui/overlay';
import { showUpdateNotice } from '@/src/ui/overlay/update-notice';
import { watchCall } from './call-watch';
import { afterNextPaint, createScreenQuestion, hideOverlayHost, type ScreenNotice } from './screen-question';
import { sharedScreenRegion } from './screen-region';
import { startPipelineSession, traceTransport, type PipelineSession } from './session';

/** What differs between meeting sites: the caption adapter and how a call is recognized. */
export interface ContentPlatform {
  id: MeetingPlatform;
  createAdapter(): MeetingAdapter;
  /** Calls `onCall` once the page shows a call. Returns a cancel function. */
  waitForCall(
    onCall: (reason: CallSurfaceReason) => void,
    options: Pick<CallSurfaceWaitOptions, 'setInterval' | 'clearInterval'>,
  ): () => void;
  isCallUrl(url: string): boolean;
  /** Which call the address belongs to, or null when it names none. */
  callId(url: string): string | null;
  /** A structural picture of the caption DOM for the debug trace (see `describeZoomCaptionDom`). */
  describeCaptionDom?(verbatim: boolean): unknown;
}

/** How often the debug trace looks at the caption DOM; it logs only when the picture changed. */
const DOM_TRACE_INTERVAL_MS = 5000;

export async function runMeetingContentScript(ctx: ContentScriptContext, platform: ContentPlatform): Promise<void> {
  const connect = (name: string) => browser.runtime.connect({ name }) as unknown as BridgePort;
  // Opt-in pipeline trace (`localStorage.suflyorDebug = '1'`, then reload). Caption text and names are
  // logged only in dev builds; the content script never receives settings secrets.
  const tracer = createPipelineTrace({ enabled: readDebugFlag() });
  const trace = tracer.log;
  trace('content script started');

  // The landing page and the lobby get nothing but a cheap check once a second: the caption observer,
  // the engine, the background connection and the overlay start when the page shows a call.
  const callReason = await untilCallSurface(ctx, platform);
  if (!callReason || ctx.isInvalid) return;
  trace('call surface', callReason);
  if (tracer.enabled && platform.describeCaptionDom) {
    let last = '';
    const traceDom = () => {
      const picture = platform.describeCaptionDom?.(import.meta.env.DEV);
      const key = JSON.stringify(picture);
      if (key !== last) trace('caption dom', picture);
      last = key;
    };
    traceDom();
    ctx.setInterval(traceDom, DOM_TRACE_INTERVAL_MS);
  }

  // Settings come from the background without the API key (storage.local is not readable here).
  const settingsStore = createRemoteSettingsStore(() => connect(SETTINGS_PORT));
  let settings: PublicSettings = toPublicSettings(DEFAULT_SETTINGS);
  let captions: CaptionsStatus = 'unknown';
  let limitWarning: ChatGptLimitWarning | null = null;
  let hasHeardUtterance = false;
  let tornDown = false;

  const statusListeners = createListeners<AssistantStatus>();
  const limitWarningListeners = createListeners<ChatGptLimitWarning | null>();
  const utteranceListeners = createListeners<boolean>();
  const answerListeners = createListeners<AnswerEvent>();
  const screenNoticeListeners = createListeners<ScreenNotice | null>();
  const newCallListeners = createListeners<void>();
  let screenNotice: ScreenNotice | null = null;
  // Screen answers are not kept for retry (that would keep the image): Retry takes a new screenshot.
  // Track each answer's retry kind explicitly and clear stale entries when a session stops so a caption
  // retry can never collide with an earlier session's screen answer ID.
  const retryKinds = new Map<string, 'screen' | 'caption'>();
  let screenErrors = 0;
  const publishLimitWarning = (next: ChatGptLimitWarning | null) => {
    limitWarning = next;
    limitWarningListeners.emit(next);
  };
  const getStatus = (): AssistantStatus => ({
    captions,
    provider: settings.provider ? { id: settings.provider.id, model: settings.provider.model } : null,
    autoAnswer: settings.autoAnswer,
  });
  const publishStatus = () => statusListeners.emit(getStatus());

  // Answers fan out to the overlay. Events that arrive before it subscribes (CSS loading, first
  // render) are replayed in order.
  let earlyAnswers: AnswerEvent[] | null = [];
  const publishAnswer = (event: AnswerEvent) => {
    if (event.type !== 'delta') trace('answer', tracer.answer(event));
    if (event.type === 'start') retryKinds.set(event.answerId, event.screen ? 'screen' : 'caption');
    if (earlyAnswers) earlyAnswers.push(event);
    answerListeners.emit(event);
  };

  const adapter = platform.createAdapter();
  const transport = traceTransport(createPortTransport(connect), tracer);
  const startSession = () => startPipelineSession({
    adapter,
    transport,
    getSettings: () => settings,
    tracer,
    onAnswer: publishAnswer,
    onUtterance(utterance) {
      if (hasHeardUtterance || !utterance.text.trim()) return;
      hasHeardUtterance = true;
      utteranceListeners.emit(true);
    },
    onCaptions(status) {
      if (status === captions) return;
      captions = status;
      publishStatus();
    },
  });

  // Captions are read only while the gate is open (see `AssistantGate`): settings have arrived and
  // the active connection has the user's current consent. Until then no caption observer, engine or
  // request exists. Closing the gate stops the observer and every
  // answer and drops the transcript; opening it again starts a fresh session.
  let settingsReady = false;
  let session: PipelineSession | null = null;
  // Studios works on the platform the user picked: on the other one this script mounts nothing, and a
  // switch away during a call removes the overlay (switching back takes a page reload).
  const onPlatform = () => settings.platform === platform.id;
  let platformReady: (() => void) | null = null;
  const untilPlatform = new Promise<void>((resolve) => {
    platformReady = resolve;
  });
  const endSession = () => {
    session?.stop();
    session = null;
    captions = 'unknown';
    retryKinds.clear();
    invalidateScreen?.();
  };
  const syncSession = () => {
    const open = settingsReady && !tornDown && onPlatform() && assistantGate(settings) === 'active';
    if (open && !session) {
      session = startSession();
      trace('session started');
    } else if (!open && session) {
      endSession();
      trace('session stopped', assistantGate(settings));
    }
  };
  const applySettings = (next: PublicSettings) => {
    const prevProviderId = settings.provider?.id;
    const prevModel = settings.provider?.model;
    settings = next;
    settingsReady = true;
    if (prevProviderId !== next.provider?.id || prevModel !== next.provider?.model) {
      invalidateScreen?.();
    }
    trace('settings', {
      provider: next.provider ? `${next.provider.id}/${next.provider.model}` : null,
      gate: assistantGate(next),
      autoAnswer: next.autoAnswer,
      ignoreSelf: next.ignoreSelf,
      sensitivity: next.sensitivity,
      language: next.language,
      overlayHidden: next.overlay.hidden,
      platform: next.platform,
    });
    if (onPlatform()) platformReady?.();
    else if (overlay) teardown();
    syncSession();
    if (next.provider?.id !== 'chatgpt') {
      if (limitWarning !== null) publishLimitWarning(null);
    } else if (prevProviderId !== 'chatgpt') {
      const query: ContentToBackgroundMessage = { type: 'suflyor/get-limit-warning' };
      void browser.runtime
        .sendMessage(query)
        .then((warning: unknown) => {
          if (settings.provider?.id === 'chatgpt') {
            publishLimitWarning((warning as ChatGptLimitWarning | null) ?? null);
          }
        })
        .catch(() => {});
    }
    publishStatus();
  };

  const unwatchSettings = settingsStore.watch(applySettings);
  void settingsStore.get().then(applySettings);

  let overlay: Awaited<ReturnType<typeof mountOverlay>> | null = null;
  let invalidateScreen: (() => void) | null = null;

  const revealOverlay = () => {
    if (settings.overlay.hidden) void settingsStore.update({ overlay: { hidden: false } });
  };
  const publishScreenNotice = (next: ScreenNotice | null) => {
    screenNotice = next;
    // Bring back an overlay hidden with Alt+H so screen progress, hints and notices are never silent.
    if (next) revealOverlay();
    screenNoticeListeners.emit(next);
  };

  const screen = createScreenQuestion({
    send: (message) => browser.runtime.sendMessage(message),
    provider: () => (session ? settings.provider?.id ?? null : null),
    hideOverlay() {
      return hideOverlayHost(overlay?.shadowHost, overlay?.uiContainer, window);
    },
    region: () => sharedScreenRegion(),
    afterPaint: (isHidden) => afterNextPaint(isHidden),
    ask(capture) {
      // Counts only: the image and the text read from it never reach the trace.
      trace('screen question', `image ${capture.image ? 1 : 0}, options ${capture.text?.options.length ?? 0}, text ${capture.text ? 1 : 0}`);
      revealOverlay();
      session?.orchestrator.answerScreen(capture);
    },
    fail(error) {
      // Like any manual request, the screen question replaces the answer on screen, here with its error.
      revealOverlay();
      session?.orchestrator.cancel();
      publishAnswer({ type: 'error', answerId: `screen-error-${++screenErrors}`, error });
    },
    notice: publishScreenNotice,
  });
  invalidateScreen = () => screen.invalidate();
  // WXT notices a dead extension context (update, reload, disable) only when something asks: ask
  // every few seconds, so the onInvalidated handler below runs.
  const watchdog = setInterval(() => {
    if (ctx.isInvalid) clearInterval(watchdog);
  }, 5_000);
  const teardown = () => {
    if (tornDown) return;
    tornDown = true;
    clearInterval(watchdog);
    // Chrome can remove runtime before the invalidation callback runs on extension reload.
    browser.runtime?.onMessage.removeListener(onRuntimeMessage);
    browser.runtime?.onMessage.removeListener(onAccessRemoved);
    session?.stop();
    session = null;
    unwatchSettings();
    settingsStore.dispose();
    overlay?.remove();
  };
  // Listens from the first settings request on, before the overlay exists: the background may refuse that one.
  function onAccessRemoved(message: unknown) {
    if (platform.id !== 'zoom' || (message as Partial<BackgroundToContentMessage> | null)?.type !== 'suflyor/zoom-access-removed') return;
    trace('zoom access removed');
    teardown();
  }
  browser.runtime.onMessage.addListener(onAccessRemoved);
  // Register before the first await: a re-injected script must not leave this pipeline running.
  ctx.onInvalidated(() => {
    const wasRunning = !tornDown;
    teardown();
    // The background defers updates while a call is open, but Chrome can still apply one (or the
    // user reloads or disables the extension): say so instead of vanishing mid-call. A newer copy of
    // this script (same live extension) takes over by itself and needs no notice.
    if (wasRunning && onPlatform() && browser.runtime?.id == null && platform.isCallUrl(location.href)) {
      showUpdateNotice(getOverlayStrings(settings.language, platform.id), settings.overlay);
    }
  });

  // One page can go from call to call. Nothing said, asked or answered in one may reach the next.
  watchCall(platform.callId, () => {
    if (tornDown) return;
    trace('new call');
    endSession();
    adapter.endCall();
    hasHeardUtterance = false;
    utteranceListeners.emit(false);
    if (earlyAnswers) earlyAnswers = [];
    newCallListeners.emit();
    syncSession();
  }, ctx.signal);

  await untilPlatform;
  if (ctx.isInvalid || tornDown) return;
  trace('platform', platform.id);

  overlay = await mountOverlay(
    ctx,
    {
      onAnswer(listener) {
        const unsubscribe = answerListeners.subscribe(listener);
        if (earlyAnswers) {
          const replay = earlyAnswers;
          earlyAnswers = null;
          for (const event of replay) listener(event);
        }
        return unsubscribe;
      },
      onNewCall: newCallListeners.subscribe,
      getStatus,
      onStatus: statusListeners.subscribe,
      answerLatest: () => {
        trace('answer-latest (overlay)');
        session?.orchestrator.answerLatest();
      },
      retry(answerId) {
        if (retryKinds.get(answerId) === 'screen') void screen.run();
        else session?.orchestrator.retry(answerId);
      },
      screenQuestion: () => {
        trace('screen-question (overlay)');
        void screen.run();
      },
      confirmScreenQuestion: (send) => void screen.confirm(send),
      getScreenNotice: () => screenNotice,
      onScreenNotice: screenNoticeListeners.subscribe,
      cancel: () => session?.orchestrator.cancel(),
      async openSettings() {
        const message: ContentToBackgroundMessage = { type: 'suflyor/open-settings' };
        try {
          const reply = (await browser.runtime.sendMessage(message)) as Partial<OpenSettingsResponse> | undefined;
          return reply?.opened === true;
        } catch {
          return false;
        }
      },
      getLimitWarning: () => limitWarning,
      onLimitWarning: limitWarningListeners.subscribe,
      hasUtterance: () => hasHeardUtterance,
      onHasUtterance: utteranceListeners.subscribe,
      async getShortcuts(): Promise<ShortcutBindings> {
        const query: ContentToBackgroundMessage = { type: 'suflyor/get-shortcuts' };
        try {
          const result = (await browser.runtime.sendMessage(query)) as Partial<ShortcutBindings> | null;
          return {
            toggleOverlay: result?.toggleOverlay ?? null,
            answerLatest: result?.answerLatest ?? null,
            screenQuestion: result?.screenQuestion ?? null,
          };
        } catch {
          return { toggleOverlay: null, answerLatest: null, screenQuestion: null };
        }
      },
    },
    settingsStore,
    platform.id,
  ).catch((error: unknown) => {
    console.error('[Studios] overlay failed to mount', error);
    teardown();
    return null;
  });
  if (ctx.isInvalid || tornDown) {
    teardown();
    // Stopped while it was mounting: `teardown` had no overlay to remove yet.
    overlay?.remove();
    return;
  }

  // Keyboard commands and limit warnings relayed by the background, and status queries from the popup.
  function onRuntimeMessage(message: unknown, _sender: unknown, sendResponse: (response: unknown) => void) {
    const msg = message as Partial<BackgroundToContentMessage | StatusQueryMessage> | null;
    switch (msg?.type) {
      case 'suflyor/status':
        sendResponse(getStatus());
        return;
      case 'suflyor/settings-changed':
        settingsStore.refresh();
        return;
      case 'suflyor/limit-warning':
        publishLimitWarning(settings.provider?.id === 'chatgpt' ? (msg.warning ?? null) : null);
        return;
      case 'suflyor/tests-meeting-hint':
        if (screenNotice?.type !== 'confirm' && screenNotice?.type !== 'reading') {
          publishScreenNotice({ type: 'use-screen' });
        }
        return;
      case 'suflyor/command':
        trace('command', msg.command);
        if (msg.command === 'answer-latest') session?.orchestrator.answerLatest();
        if (msg.command === 'screen-question') void screen.run();
        if (msg.command === 'toggle-overlay' && settingsReady) {
          void settingsStore.update({ overlay: { hidden: !settings.overlay.hidden } });
        }
    }
  }
  browser.runtime.onMessage.addListener(onRuntimeMessage);

  // Dev builds expose the caption recorder in the content-script console (see src/meet/recorder.ts).
  if (import.meta.env.DEV) {
    const { startCaptionRecorder, downloadRecording } = await import('@/src/meet/recorder');
    Object.assign(globalThis, { suflyorRecorder: { startCaptionRecorder, downloadRecording } });
  }
}

function createListeners<T>() {
  const listeners = new Set<(value: T) => void>();
  return {
    emit(value: T) {
      for (const listener of listeners) listener(value);
    },
    subscribe(listener: (value: T) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Resolves once the page shows a call, or with null when the extension context dies first. */
function untilCallSurface(ctx: ContentScriptContext, platform: ContentPlatform): Promise<CallSurfaceReason | null> {
  return new Promise((resolve) => {
    const cancel = platform.waitForCall(resolve, {
      // `ctx.setInterval` checks the context on every tick, so a dead one ends the wait.
      setInterval: (handler, ms) => ctx.setInterval(handler, ms),
      clearInterval: (id) => clearInterval(id as number),
    });
    ctx.onInvalidated(() => {
      cancel();
      resolve(null);
    });
  });
}
