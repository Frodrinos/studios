// Content script on Google Meet: MeetingAdapter → UtteranceAssembler → AnswerOrchestrator (Port transport) → Overlay.
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { assistantGate } from '@/src/core/consent';
import type { AnswerEvent, AssistantStatus, CaptionsStatus, PublicSettings } from '@/src/core/contracts';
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
import { isMeetCallUrl } from '@/src/core/runtime-messages';
import { DEFAULT_SETTINGS, toPublicSettings } from '@/src/core/settings-pure';
import { createMeetAdapter } from '@/src/meet/adapter';
import { waitForCallSurface, type CallSurfaceReason } from '@/src/meet/call-surface';
import { createPipelineTrace, readDebugFlag } from '@/src/meet/debug-trace';
import type { ChatGptLimitWarning } from '@/src/providers/chatgpt-usage';
import { getOverlayStrings } from '@/src/ui/i18n/overlay';
import { mountOverlay } from '@/src/ui/overlay';
import { showUpdateNotice } from '@/src/ui/overlay/update-notice';
import { startPipelineSession, traceTransport, type PipelineSession } from './session';

export default defineContentScript({
  matches: ['https://meet.google.com/*'],
  cssInjectionMode: 'ui',
  async main(ctx) {
    const connect = (name: string) => browser.runtime.connect({ name }) as unknown as BridgePort;
    // Opt-in pipeline trace (`localStorage.suflyorDebug = '1'`, then reload). Caption text and names are
    // logged only in dev builds; the content script never receives settings secrets.
    const tracer = createPipelineTrace({ enabled: readDebugFlag() });
    const trace = tracer.log;
    trace('content script started');

    // The landing page and the lobby get nothing but a cheap check once a second: the caption observer,
    // the engine, the background connection and the overlay start when the page shows a call.
    const callReason = await untilCallSurface(ctx);
    if (!callReason || ctx.isInvalid) return;
    trace('call surface', callReason);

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
      if (earlyAnswers) earlyAnswers.push(event);
      answerListeners.emit(event);
    };

    const meetAdapter = createMeetAdapter();
    const transport = traceTransport(createPortTransport(connect), tracer);
    const startSession = () => startPipelineSession({
      adapter: meetAdapter,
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
    const syncSession = () => {
      const open = settingsReady && !tornDown && assistantGate(settings) === 'active';
      if (open && !session) {
        session = startSession();
        trace('session started');
      } else if (!open && session) {
        session.stop();
        session = null;
        captions = 'unknown';
        trace('session stopped', assistantGate(settings));
      }
    };
    const applySettings = (next: PublicSettings) => {
      const prevProviderId = settings.provider?.id;
      settings = next;
      settingsReady = true;
      trace('settings', {
        provider: next.provider ? `${next.provider.id}/${next.provider.model}` : null,
        gate: assistantGate(next),
        autoAnswer: next.autoAnswer,
        ignoreSelf: next.ignoreSelf,
        sensitivity: next.sensitivity,
        language: next.language,
        overlayHidden: next.overlay.hidden,
      });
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
    // WXT notices a dead extension context (update, reload, disable) only when something asks: ask
    // every few seconds, so the onInvalidated handler below runs.
    const watchdog = setInterval(() => {
      if (ctx.isInvalid) clearInterval(watchdog);
    }, 5_000);
    const teardown = () => {
      if (tornDown) return;
      tornDown = true;
      clearInterval(watchdog);
      browser.runtime.onMessage.removeListener(onRuntimeMessage);
      session?.stop();
      session = null;
      unwatchSettings();
      settingsStore.dispose();
      overlay?.remove();
    };
    // Register before the first await: a re-injected script must not leave this pipeline running.
    ctx.onInvalidated(() => {
      const wasRunning = !tornDown;
      teardown();
      // The background defers updates while a call is open, but Chrome can still apply one (or the
      // user reloads or disables the extension): say so instead of vanishing mid-call. A newer copy of
      // this script (same live extension) takes over by itself and needs no notice.
      if (wasRunning && browser.runtime?.id == null && isMeetCallUrl(location.href)) {
        showUpdateNotice(getOverlayStrings(settings.language), settings.overlay);
      }
    });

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
        getStatus,
        onStatus: statusListeners.subscribe,
        answerLatest: () => {
          trace('answer-latest (overlay)');
          session?.orchestrator.answerLatest();
        },
        retry: (answerId) => session?.orchestrator.retry(answerId),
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
            const result = (await browser.runtime.sendMessage(query)) as ShortcutBindings | null;
            return { toggleOverlay: result?.toggleOverlay ?? null, answerLatest: result?.answerLatest ?? null };
          } catch {
            return { toggleOverlay: null, answerLatest: null };
          }
        },
      },
      settingsStore,
    ).catch((error: unknown) => {
      console.error('[suflyor] overlay failed to mount', error);
      teardown();
      return null;
    });
    if (ctx.isInvalid || tornDown) {
      teardown();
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
        case 'suflyor/command':
          trace('command', msg.command);
          if (msg.command === 'answer-latest') session?.orchestrator.answerLatest();
          if (msg.command === 'toggle-overlay' && settingsReady) {
            void settingsStore.update({ overlay: { ...settings.overlay, hidden: !settings.overlay.hidden } });
          }
      }
    }
    browser.runtime.onMessage.addListener(onRuntimeMessage);

    // Dev builds expose the caption recorder in the content-script console (see src/meet/recorder.ts).
    if (import.meta.env.DEV) {
      const { startCaptionRecorder, downloadRecording } = await import('@/src/meet/recorder');
      Object.assign(globalThis, { suflyorRecorder: { startCaptionRecorder, downloadRecording } });
    }
  },
});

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
function untilCallSurface(ctx: ContentScriptContext): Promise<CallSurfaceReason | null> {
  return new Promise((resolve) => {
    const cancel = waitForCallSurface(resolve, {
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
