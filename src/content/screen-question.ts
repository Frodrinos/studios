/**
 * The screen question on the meeting page: the overlay button or the shortcut asks the background for a
 * screenshot of this tab (with the overlay hidden), waits while its text is read on the device, and hands the
 * image and/or text to the orchestrator. Before the first screenshot per install the overlay asks the user to
 * confirm that it goes to their AI service.
 *
 * The screenshot and its text only pass through memory: from the background's reply straight into one generation
 * request.
 */
import type { ProviderError, ProviderId, ScreenCapture } from '@/src/core/contracts';
import { PROVIDER_ERROR_MESSAGES } from '@/src/core/provider-error-messages';
import type {
  ContentToBackgroundMessage, ScreenCaptureResponse, ScreenResultResponse,
} from '@/src/core/runtime-messages';
import type { RegionFraction } from '@/src/ocr/preprocess';

/** What the overlay shows for a screen question besides the answer itself. */
export type ScreenNotice =
  /** The one-time confirmation: "A screenshot of this tab will be sent to <provider>". */
  | { type: 'confirm'; provider: ProviderId }
  /** Chrome refused the capture: press the shortcut (or click the toolbar icon) once in this tab. */
  | { type: 'shortcut' }
  /** The meeting tab was not the visible tab, or Chrome could not take the screenshot. */
  | { type: 'failed' }
  /** Standalone Tests (Alt+Q) was pressed on a meeting tab: point to Screen Question (Alt+S). */
  | { type: 'use-screen' }
  /** The screenshot is taken; its text is being read on the device. */
  | { type: 'reading' };

export interface HiddenOverlayHandle {
  /** Restores the overlay after capture. */
  show(): void;
  /** True when the overlay host and content currently have no layout box (0×0). */
  isHidden(): boolean;
  /** Last visible overlay rectangle as viewport fractions, for fail-closed redaction if hiding was uncertain. */
  rect?: RegionFraction;
  /** True when running inside a subframe (e.g. Zoom's iframe): redaction coordinates cannot map reliably to the tab. */
  subframe?: boolean;
}

/**
 * Hides the overlay shadow host and inner container for a screenshot. In a subframe (e.g. Zoom's offset
 * `iframe#webclient`), omits `rect` and sets `subframe: true` so unconfirmed hides fail closed instead of
 * redacting mismatched frame-local coordinates on the full-tab capture.
 */
export function hideOverlayHost(
  host: HTMLElement | undefined,
  container: HTMLElement | undefined,
  win: { self: unknown; top: unknown; innerWidth: number; innerHeight: number } = window,
): HiddenOverlayHandle {
  if (!container || !host) return { show: () => {}, isHidden: () => true };
  const subframe = win.self !== win.top;
  const boxEl = container.querySelector<HTMLElement>('[data-sf-overlay]') ?? container;
  const beforeRect = boxEl.getBoundingClientRect();
  const vw = win.innerWidth;
  const vh = win.innerHeight;
  const rect = !subframe && beforeRect.width > 0 && beforeRect.height > 0 && vw > 0 && vh > 0
    ? {
        x: Math.max(0, Math.min(1, beforeRect.left / vw)),
        y: Math.max(0, Math.min(1, beforeRect.top / vh)),
        width: Math.max(0, Math.min(1 - Math.max(0, beforeRect.left / vw), beforeRect.width / vw)),
        height: Math.max(0, Math.min(1 - Math.max(0, beforeRect.top / vh), beforeRect.height / vh)),
      }
    : undefined;
  const previous = container.style.display;
  host.dataset.sfHidden = 'true';
  container.style.display = 'none';
  try {
    if (host.matches(':popover-open')) host.hidePopover();
  } catch {
    // Ignore when popover API is unsupported.
  }
  // Force layout flush so the hidden state enters the very next paint frame.
  void host.offsetHeight;
  return {
    rect,
    subframe,
    isHidden() {
      const hostBox = host.getBoundingClientRect();
      const innerBox = boxEl.getBoundingClientRect();
      return hostBox.width === 0 && hostBox.height === 0 && innerBox.width === 0 && innerBox.height === 0;
    },
    show() {
      delete host.dataset.sfHidden;
      container.style.display = previous;
      try {
        if (host.isConnected && !host.matches(':popover-open')) host.showPopover();
      } catch {
        // Ignore when popover API is unsupported.
      }
    },
  };
}

export interface ScreenQuestionDeps {
  send(message: Extract<ContentToBackgroundMessage, {
    type: 'suflyor/screen-capture' | 'suflyor/screen-result' | 'suflyor/screen-acknowledge';
  }>): Promise<unknown>;
  /** The shared screen's part of the tab, where text is read (`sharedScreenRegion`). */
  region(): RegionFraction | undefined;
  /** The active connection, or null when no answer can run (no session). */
  provider(): ProviderId | null;
  /** Hides this frame's overlay for the screenshot; returns a restore function or a handle with layout check. */
  hideOverlay(): (() => void) | HiddenOverlayHandle;
  /** Resolves once the page has painted without the overlay; returns false when paint could not be confirmed. */
  afterPaint(isHidden?: () => boolean): Promise<boolean | void>;
  /** Starts the screen answer (`AnswerOrchestrator.answerScreen`). */
  ask(capture: ScreenCapture): void;
  /** Shows an error in the overlay as a failed answer. */
  fail(error: ProviderError): void;
  notice(notice: ScreenNotice | null): void;
}

export interface ScreenQuestion {
  /** The overlay button or the shortcut. */
  run(): Promise<void>;
  /** The user's answer to the one-time confirmation. */
  confirm(send: boolean): Promise<void>;
  /** Cancels any pending confirmation and clears the current notice (provider change or session stop). */
  invalidate(): void;
}

const noTextError: ProviderError = {
  code: 'bad-request', reason: 'screen-no-text', message: PROVIDER_ERROR_MESSAGES['screen-no-text'],
};

function asResponse<T extends { ok: boolean }>(value: unknown): T | null {
  const reply = value as Partial<T> | null | undefined;
  return reply && typeof reply.ok === 'boolean' ? (reply as T) : null;
}

export function createScreenQuestion(deps: ScreenQuestionDeps): ScreenQuestion {
  let busy = false;
  let pendingConfirm: { provider: ProviderId; destination?: string } | null = null;
  let generation = 0;

  const request = async (
    probe: boolean,
    region?: RegionFraction,
    expectedDestination?: string,
    redactRect?: RegionFraction,
  ) => {
    try {
      return asResponse<ScreenCaptureResponse>(await deps.send({
        type: 'suflyor/screen-capture',
        ...(probe ? { probe: true } : {}),
        ...(region ? { region } : {}),
        ...(redactRect ? { redactRect } : {}),
        ...(expectedDestination ? { expectedDestination } : {}),
      }));
    } catch {
      return null;
    }
  };

  const handleFailure = (reply: ScreenCaptureResponse | ScreenResultResponse | null) => {
    if (reply?.ok === false && reply.reason === 'no-text') deps.fail(noTextError);
    else if (reply?.ok === false && reply.reason === 'needs-shortcut') deps.notice({ type: 'shortcut' });
    // No connection or consent: the overlay already shows why nothing can run.
    else if (!(reply?.ok === false && reply.reason === 'unavailable')) deps.notice({ type: 'failed' });
  };

  const capture = async (expectedDestination?: string) => {
    const token = generation;
    const region = deps.region();
    const rawHide = deps.hideOverlay();
    const hidden: HiddenOverlayHandle = typeof rawHide === 'function'
      ? { show: rawHide, isHidden: () => true }
      : rawHide;
    let reply: ScreenCaptureResponse | null;
    try {
      const paintResult = await deps.afterPaint(hidden.isHidden);
      const confirmed = paintResult !== false && hidden.isHidden();
      // Fail closed: in a subframe (where coordinates do not map reliably to the tab) or when we have no
      // rect to redact, refuse to capture rather than risking a leaked or mis-placed redaction.
      if (!confirmed && (hidden.subframe || !hidden.rect)) {
        reply = { ok: false, reason: 'failed' };
      } else {
        reply = await request(false, region, expectedDestination, confirmed ? undefined : hidden.rect);
      }
    } finally {
      // Back as soon as Chrome has the screenshot: reading its text takes a moment more.
      hidden.show();
    }
    if (token !== generation) return;
    if (!reply?.ok || !reply.captureId) return handleFailure(reply);
    deps.notice({ type: 'reading' });
    let result: ScreenResultResponse | null;
    try {
      result = asResponse<ScreenResultResponse>(await deps.send({ type: 'suflyor/screen-result', captureId: reply.captureId }));
    } catch {
      result = null;
    }
    if (token !== generation) return;
    deps.notice(null);
    if (result?.ok) {
      const boundDestination = result.capture.destination ?? reply.destination ?? expectedDestination;
      deps.ask({ ...result.capture, ...(boundDestination ? { destination: boundDestination } : {}) });
    } else {
      handleFailure(result);
    }
  };

  const exclusive = async (task: () => Promise<void>) => {
    if (busy) return;
    busy = true;
    try {
      await task();
    } finally {
      busy = false;
    }
  };

  return {
    run: () => exclusive(async () => {
      const token = ++generation;
      const provider = deps.provider();
      if (!provider) return;
      pendingConfirm = null;
      deps.notice(null);
      const probe = await request(true);
      if (token !== generation) return;
      if (!probe?.ok) return handleFailure(probe);
      const currentProvider = deps.provider();
      if (!currentProvider || currentProvider !== provider) return;
      if (!probe.acknowledged) {
        pendingConfirm = { provider: currentProvider, destination: probe.destination };
        deps.notice({ type: 'confirm', provider: currentProvider });
        return;
      }
      await capture(probe.destination);
    }),
    confirm: (send) => exclusive(async () => {
      const token = generation;
      const pending = pendingConfirm;
      if (!pending) return;
      pendingConfirm = null;
      deps.notice(null);
      const currentProvider = deps.provider();
      if (!send || !currentProvider) return;
      // Recipient changed while the notice was open: never send to the new provider under the old confirmation.
      if (currentProvider !== pending.provider) {
        const reProbe = await request(true);
        if (token !== generation) return;
        if (reProbe?.ok && !reProbe.acknowledged && deps.provider() === currentProvider) {
          pendingConfirm = { provider: currentProvider, destination: reProbe.destination };
          deps.notice({ type: 'confirm', provider: currentProvider });
        }
        return;
      }
      // Verify the opaque destination identity still matches before acknowledging.
      const check = await request(true);
      if (token !== generation) return;
      if (!check?.ok) return handleFailure(check);
      if (pending.destination && check.destination && check.destination !== pending.destination) {
        const nextProvider = deps.provider();
        if (nextProvider && !check.acknowledged) {
          pendingConfirm = { provider: nextProvider, destination: check.destination };
          deps.notice({ type: 'confirm', provider: nextProvider });
        }
        return;
      }
      const saved = await deps.send({ type: 'suflyor/screen-acknowledge' }).catch(() => null) as { ok?: boolean } | null;
      if (token !== generation) return;
      if (saved?.ok !== true) return deps.notice({ type: 'failed' });
      await capture(check.destination ?? pending.destination);
    }),
    invalidate() {
      generation++;
      pendingConfirm = null;
      deps.notice(null);
    },
  };
}

/**
 * Two animation frames plus a layout-box check: confirms the frame without the overlay has been painted and
 * composited. Returns false if the timeout fires before painting completes or the host still has a layout box.
 * A busy or throttled page can take over a second for these frames; a miss falls back to redaction, which
 * also covers the slide under the overlay, so the window is generous.
 */
export function afterNextPaint(isHidden?: () => boolean, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    // rAF does not run in a background tab; the timeout keeps the flow from hanging there and fails closed.
    const timer = setTimeout(() => finish(false), timeoutMs);
    const settle = () => setTimeout(() => finish(!isHidden || isHidden()), 0);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!isHidden || isHidden()) return settle();
      // Give the compositor one extra frame if layout hasn't cleared yet.
      requestAnimationFrame(() => settle());
    }));
  });
}
