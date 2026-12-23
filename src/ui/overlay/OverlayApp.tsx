import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { assistantGate } from '@/src/core/consent';
import type { MeetingPlatform, OverlaySettings, PublicSettings, Settings } from '@/src/core/contracts';
import type { ShortcutBindings } from '@/src/core/runtime-messages';
import { DEFAULT_SETTINGS, normalizePublicSettings, toPublicSettings } from '@/src/core/settings-pure';
import { redactSecrets } from '@/src/docs/safety';
import type { ChatGptLimitWarning } from '@/src/providers/chatgpt-usage';
import { AnswerModeControl } from '@/src/ui/components/AnswerModeControl';
import { CHATGPT_MANAGE_USAGE_URL, ChatGptLimitsButton } from '@/src/ui/components/ChatGptLimitsButton';
import { CatMascot, PawDots, type CatMood } from '@/src/ui/components/CatMascot';
import { FontSizeStepper, transparencyPercentToOpacity } from '@/src/ui/components/DisplayControls';
import {
  CameraIcon,
  CameraOffIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  FileTextIcon,
  InfoIcon,
  ResizeGripIcon,
  SparkIcon,
  StopIcon,
} from '@/src/ui/components/icons';
import {
  Collapsible,
  IconButton,
  STATUS_TONE_COLOR,
  StatusIndicator,
  type StatusTone,
} from '@/src/ui/components/primitives';
import { isChatGptPlanLimit } from '@/src/ui/i18n/errors';
import { formatProviderError, getOverlayStrings as getStrings } from '@/src/ui/i18n/overlay';
import { getProviderDisplayName } from '@/src/ui/provider-names';
import type { ScreenNotice } from '@/src/content/screen-question';
import type { OverlaySettingsStore } from '@/src/ui/settings-store';
import { AnswerMarkdown, extractReconstructedQuestion } from './markdown';
import { formatModelDisplayName, windowNotice } from './model-labels';
import {
  OVERLAY_MAX_FONT_SIZE,
  OVERLAY_MAX_OPACITY,
  OVERLAY_MIN_FONT_SIZE,
  OVERLAY_MIN_OPACITY,
  OVERLAY_VIEWPORT_MARGIN,
  clampOverlayRect,
  createInitialState,
  deriveViewMode,
  getDisplayedAnswer,
  historyPosition,
  isErrorActionSettings,
  overlayReducer,
} from './state';
import type { OverlayController, OverlayViewMode } from './types';

const COLLAPSED_STORAGE_KEY = 'suflyorOverlayCollapsed';
const DEFAULT_SHORTCUTS: ShortcutBindings = {
  toggleOverlay: 'Alt+H',
  answerLatest: 'Alt+A',
  screenQuestion: 'Alt+S',
};
const MAX_TRANSPARENCY = Math.round((1 - OVERLAY_MIN_OPACITY) * 100);

// Meet's localStorage throws when the user blocks site data; the collapsed state is only a convenience.
function readCollapsedState(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeCollapsedState(collapsed: boolean): void {
  try {
    if (collapsed) localStorage.setItem(COLLAPSED_STORAGE_KEY, '1');
    else localStorage.removeItem(COLLAPSED_STORAGE_KEY);
  } catch {
    // See readCollapsedState.
  }
}

function getViewport(): { width: number; height: number } {
  return { width: window.innerWidth, height: window.innerHeight };
}

/** Prevents toolbar and drag interactions from stealing keyboard focus from Meet chat. */
function keepHostFocus(event: ReactMouseEvent) {
  if ((event.target as HTMLElement | null)?.closest('input')) return;
  event.preventDefault();
}

function getDeepActiveElement(root: Node | null): HTMLElement | null {
  let active: Element | null =
    root instanceof ShadowRoot && root.activeElement
      ? root.activeElement
      : document.activeElement;
  while (active instanceof HTMLElement && active.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active instanceof HTMLElement ? active : null;
}

const SETTINGS_HINT_MS = 8000;
const SHUTTER_FEEDBACK_MS = 280;

export interface OverlayAppProps {
  controller: OverlayController;
  settingsStore: OverlaySettingsStore;
  /** The meeting site the overlay runs on: it picks the "turn on captions" wording. */
  platform?: MeetingPlatform;
}

export function OverlayApp({ controller, settingsStore, platform = 'meet' }: OverlayAppProps) {
  const [state, dispatch] = useReducer(overlayReducer, undefined, () =>
    createInitialState(controller.getStatus()),
  );
  const [settings, setSettings] = useState<PublicSettings>(() => {
    const vp = getViewport();
    return {
      ...toPublicSettings(DEFAULT_SETTINGS),
      overlay: clampOverlayRect(DEFAULT_SETTINGS.overlay, vp.width, vp.height),
    };
  });
  const [collapsed, setCollapsed] = useState<boolean>(() =>
    controller.getScreenNotice() ? false : readCollapsedState(),
  );
  const [showDisplayMenu, setShowDisplayMenu] = useState(false);
  const [draftOpacity, setDraftOpacity] = useState<number | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [justAnswered, setJustAnswered] = useState(false);
  const [shutterActive, setShutterActive] = useState(false);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  const [expandedRawCaptionKey, setExpandedRawCaptionKey] = useState<string | null>(null);
  const [utteranceState, setUtteranceState] = useState<{
    controller: OverlayController;
    heard: boolean;
  }>(() => ({ controller, heard: controller.hasUtterance() }));
  const [shortcutsState, setShortcutsState] = useState<{
    controller: OverlayController;
    bindings: ShortcutBindings;
  }>(() => ({ controller, bindings: DEFAULT_SHORTCUTS }));
  const [limitWarning, setLimitWarning] = useState<ChatGptLimitWarning | null>(() => controller.getLimitWarning());
  // Chrome refused to open the toolbar popup: ask the user to click the extension icon.
  const [settingsHint, setSettingsHint] = useState(false);
  const [screenNoticeState, setScreenNoticeState] = useState<{
    controller: OverlayController;
    notice: ScreenNotice | null;
  }>(() => ({ controller, notice: controller.getScreenNotice() }));
  const screenNotice =
    screenNoticeState.controller === controller ? screenNoticeState.notice : controller.getScreenNotice();

  const hasUtterance = utteranceState.controller === controller ? utteranceState.heard : controller.hasUtterance();
  const shortcuts = shortcutsState.controller === controller ? shortcutsState.bindings : DEFAULT_SHORTCUTS;

  const mountedRef = useRef(true);
  const settingsRef = useRef(settings);
  const draftOpacityRef = useRef<number | null>(draftOpacity);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const displayMenuRef = useRef<HTMLDivElement | null>(null);
  const displayToggleRef = useRef<HTMLSpanElement | null>(null);
  const opacityInputRef = useRef<HTMLInputElement | null>(null);
  const screenBtnRef = useRef<HTMLButtonElement | null>(null);
  const confirmDialogRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const lastAnswerIdRef = useRef<string | null>(null);
  const lastDraftIdRef = useRef<string | null>(null);
  const lastScreenDraftIdRef = useRef<string | null>(null);
  const pleasedTimerRef = useRef<number | null>(null);
  const shutterTimerRef = useRef<number | null>(null);
  const pointerCleanupRef = useRef<(() => void) | null>(null);
  const suppressPillClickRef = useRef(false);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    draftOpacityRef.current = draftOpacity;
  }, [draftOpacity]);

  const openSettings = () => {
    setSettingsHint(false);
    void controller.openSettings().catch(() => false).then((ok) => {
      if (!ok && mountedRef.current) setSettingsHint(true);
    });
  };

  useEffect(() => {
    if (!settingsHint) return;
    const timer = window.setTimeout(() => setSettingsHint(false), SETTINGS_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [settingsHint]);

  // The capture hints fade like the settings hint; the confirmation waits for the user, the reading status for
  // the text.
  useEffect(() => {
    if (!screenNotice || screenNotice.type === 'confirm' || screenNotice.type === 'reading') return;
    const timer = window.setTimeout(() => setScreenNoticeState({ controller, notice: null }), SETTINGS_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [screenNotice, controller]);

  const confirmOpen = screenNotice?.type === 'confirm';
  useEffect(() => {
    if (!confirmOpen) return;
    const cancelBtn = cancelBtnRef.current;
    const dialog = confirmDialogRef.current;
    const rootNode = cancelBtn?.getRootNode() ?? null;
    const currentFocus = getDeepActiveElement(rootNode);
    const prev =
      currentFocus &&
      currentFocus !== document.body &&
      currentFocus !== document.documentElement &&
      !dialog?.contains(currentFocus)
        ? currentFocus
        : null;
    cancelBtn?.focus({ preventScroll: true });

    let focusRestored = false;
    const restoreFocus = () => {
      if (focusRestored) return;
      focusRestored = true;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      } else if (prev) {
        screenBtnRef.current?.focus({ preventScroll: true });
      } else {
        const active = getDeepActiveElement(rootNode);
        if (active && (active === cancelBtn || dialog?.contains(active))) {
          active.blur();
        }
      }
    };

    const onKeyDown = (event: Event) => {
      if (!(event instanceof KeyboardEvent) || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      controller.confirmScreenQuestion(false);
      restoreFocus();
    };

    const shadowRoot = rootNode instanceof ShadowRoot ? rootNode : null;
    shadowRoot?.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      shadowRoot?.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keydown', onKeyDown);
      restoreFocus();
    };
  }, [confirmOpen, controller]);

  const retryFailed = () => {
    if (state.failedAnswerId) controller.retry(state.failedAnswerId);
    else controller.answerLatest();
  };

  useEffect(() => {
    dispatch({ type: 'status', status: controller.getStatus() });
    const unsubAnswer = controller.onAnswer((event) => {
      dispatch({ type: 'answer', event });
      const isScreenReveal =
        (event.type === 'start' && event.screen === true) ||
        (event.type === 'error' &&
          (event.answerId.startsWith('screen-error-') ||
            event.error.reason === 'screen-no-text' ||
            event.error.reason === 'vision-unsupported'));
      if (isScreenReveal) {
        setCollapsed(false);
        writeCollapsedState(false);
      }
    });
    const unsubNewCall = controller.onNewCall(() => dispatch({ type: 'new-call' }));
    const unsubStatus = controller.onStatus((status) => dispatch({ type: 'status', status }));
    const unsubLimit = controller.onLimitWarning((warning) => setLimitWarning(warning));
    const unsubUtterance = controller.onHasUtterance((heard) => setUtteranceState({ controller, heard }));
    const unsubScreen = controller.onScreenNotice((notice) => {
      setScreenNoticeState({ controller, notice });
      // The confirmation and hints must be visible: open the overlay from its collapsed pill.
      if (notice) {
        setCollapsed(false);
        writeCollapsedState(false);
      }
    });
    return () => {
      unsubAnswer();
      unsubNewCall();
      unsubStatus();
      unsubLimit();
      unsubUtterance();
      unsubScreen();
    };
  }, [controller]);

  // The user can rebind shortcuts in chrome://extensions/shortcuts during the call.
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void controller
        .getShortcuts()
        .then((bindings) => {
          if (active) setShortcutsState({ controller, bindings });
        })
        .catch(() => {});
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, [controller]);

  useEffect(() => {
    let mounted = true;
    const applySettings = (incoming: Settings | PublicSettings) => {
      if (!mounted) return;
      const normalized = normalizePublicSettings(incoming);
      const vp = getViewport();
      setSettings({
        ...normalized,
        overlay: clampOverlayRect(normalized.overlay, vp.width, vp.height),
      });
    };

    void settingsStore.get().then(applySettings);
    const unsub = settingsStore.watch(applySettings);
    return () => {
      mounted = false;
      unsub();
    };
  }, [settingsStore]);

  useEffect(() => {
    const onResize = () => {
      const vp = getViewport();
      setSettings((prev) => {
        const clamped = clampOverlayRect(prev.overlay, vp.width, vp.height);
        if (
          clamped.x === prev.overlay.x &&
          clamped.y === prev.overlay.y &&
          clamped.width === prev.overlay.width &&
          clamped.height === prev.overlay.height
        ) {
          return prev;
        }
        return { ...prev, overlay: clamped };
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pointerCleanupRef.current?.();
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (pleasedTimerRef.current !== null) window.clearTimeout(pleasedTimerRef.current);
      if (shutterTimerRef.current !== null) window.clearTimeout(shutterTimerRef.current);
    };
  }, []);

  // Saves only the changed fields: the store merges them into the stored overlay, so a popup edit of
  // another field that this page has not received yet is kept.
  const persistOverlay = useCallback(
    (patch: Partial<OverlaySettings>) => {
      const vp = getViewport();
      const clamped = clampOverlayRect({ ...settingsRef.current.overlay, ...patch }, vp.width, vp.height);
      setSettings((prev) => ({ ...prev, overlay: clamped }));
      const keys = Object.keys(patch) as Array<keyof OverlaySettings>;
      const changed = Object.fromEntries(keys.map((key) => [key, clamped[key]])) as Partial<OverlaySettings>;
      void settingsStore.update({ overlay: changed });
    },
    [settingsStore],
  );

  // Close the "Aa" menu on Escape or a pointerdown outside it.
  useEffect(() => {
    if (!showDisplayMenu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowDisplayMenu(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      // event.target is retargeted to the shadow host; the composed path keeps the inner nodes.
      const path = event.composedPath();
      if (
        (displayMenuRef.current && path.includes(displayMenuRef.current)) ||
        (displayToggleRef.current && path.includes(displayToggleRef.current))
      ) {
        return;
      }
      setShowDisplayMenu(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [showDisplayMenu]);

  // A new answer closes the "Aa" menu and scrolls to the top.
  const draftId = state.draft?.id ?? null;
  useEffect(() => {
    if (!draftId || draftId === lastDraftIdRef.current) return;
    lastDraftIdRef.current = draftId;
    setShowDisplayMenu(false);
    setHasMoreBelow(false);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [draftId]);

  // One-shot shutter feedback plays only after capture returns and the screen answer starts.
  const screenDraftId = state.draft?.screen ? state.draft.id : null;
  useEffect(() => {
    if (!screenDraftId || screenDraftId === lastScreenDraftIdRef.current) return;
    lastScreenDraftIdRef.current = screenDraftId;
    setShutterActive(true);
    if (shutterTimerRef.current !== null) window.clearTimeout(shutterTimerRef.current);
    shutterTimerRef.current = window.setTimeout(() => {
      setShutterActive(false);
      shutterTimerRef.current = null;
    }, SHUTTER_FEEDBACK_MS);
  }, [screenDraftId]);

  // A finished answer scrolls to the top and makes the header mascot look pleased for a moment.
  const latestHistoryId = state.history[0]?.id ?? null;
  useEffect(() => {
    if (!latestHistoryId || latestHistoryId === lastAnswerIdRef.current) return;
    lastAnswerIdRef.current = latestHistoryId;
    if (scrollRef.current && state.historyIndex === null) {
      scrollRef.current.scrollTop = 0;
    }
    setHasMoreBelow(false);
    setJustAnswered(true);
    if (pleasedTimerRef.current !== null) window.clearTimeout(pleasedTimerRef.current);
    pleasedTimerRef.current = window.setTimeout(() => {
      setJustAnswered(false);
      pleasedTimerRef.current = null;
    }, 2800);
  }, [latestHistoryId, state.historyIndex]);

  const displayed = getDisplayedAnswer(state);
  const displayedId = displayed?.id ?? null;
  const displayedText = displayed?.text ?? '';
  const displayViewKey = `${displayedId ?? 'none'}:${state.historyIndex ?? 'live'}`;
  const copied = copiedKey === displayViewKey;
  const showRawCaption = expandedRawCaptionKey === displayViewKey;
  // Waiting for consent, nothing is read: the gate takes the idle body, answers stay readable.
  const gate = assistantGate(settings);
  const gated = gate === 'consent-required' ? gate : null;
  const derivedViewMode = deriveViewMode(state);
  const viewMode: OverlayViewMode =
    gated && (derivedViewMode === 'listening' || derivedViewMode === 'captions-off') ? gated : derivedViewMode;
  const isStreaming = viewMode === 'streaming';
  const isActive = viewMode === 'thinking' || isStreaming;

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setHasMoreBelow(distanceFromBottom > 24);
  }, []);

  // Streaming never scrolls on its own, so the first line stays in view; the jump pill offers the rest.
  useEffect(() => {
    if (isStreaming) handleScroll();
  }, [displayedText, isStreaming, handleScroll]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && state.historyIndex !== null) {
      el.scrollTop = 0;
      setHasMoreBelow(false);
    }
  }, [state.historyIndex]);

  const jumpToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    setHasMoreBelow(false);
  }, []);

  // React's onChange fires on every step; the native change event fires once the slider is released.
  const commitOpacity = useCallback(
    (explicitValue?: number) => {
      const value = explicitValue ?? draftOpacityRef.current;
      setDraftOpacity(null);
      if (value === null || value === undefined) return;
      if (value !== settingsRef.current.overlay.opacity) {
        persistOverlay({ opacity: value });
      }
    },
    [persistOverlay],
  );

  useEffect(() => {
    const input = opacityInputRef.current;
    if (!input || !showDisplayMenu) return;
    const onNativeChange = () => {
      commitOpacity(transparencyPercentToOpacity(Number(input.value), OVERLAY_MIN_OPACITY, OVERLAY_MAX_OPACITY));
    };
    input.addEventListener('change', onNativeChange);
    return () => input.removeEventListener('change', onNativeChange);
  }, [showDisplayMenu, commitOpacity]);

  const bindPointerGesture = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      onMove: (moveEvent: PointerEvent) => void,
      onFinish: (reason: 'up' | 'cancel' | 'blur' | 'unmount') => void,
    ) => {
      pointerCleanupRef.current?.();
      const target = event.currentTarget;
      const pointerId = event.pointerId;
      try {
        target.setPointerCapture(pointerId);
      } catch {
        // The pointer may already be released.
      }

      let finished = false;
      const teardown = (reason: 'up' | 'cancel' | 'blur' | 'unmount') => {
        if (finished) return;
        finished = true;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('blur', onBlur);
        try {
          if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
        } catch {
          // The element may already be gone.
        }
        if (pointerCleanupRef.current === cleanupOnUnmount) {
          pointerCleanupRef.current = null;
        }
        onFinish(reason);
      };

      const onUp = () => teardown('up');
      const onCancel = () => teardown('cancel');
      const onBlur = () => teardown('blur');
      const cleanupOnUnmount = () => teardown('unmount');

      pointerCleanupRef.current = cleanupOnUnmount;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('blur', onBlur);
    },
    [],
  );

  const startDrag = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      if ((event.target as HTMLElement | null)?.closest('button, input, a, [role="radiogroup"], [data-sf-no-drag]')) {
        return;
      }
      event.preventDefault();

      const startX = event.clientX;
      const startY = event.clientY;
      const origin = settingsRef.current.overlay;
      let latest = origin;

      bindPointerGesture(
        event,
        (moveEvent) => {
          const vp = getViewport();
          latest = clampOverlayRect(
            { ...origin, x: origin.x + (moveEvent.clientX - startX), y: origin.y + (moveEvent.clientY - startY) },
            vp.width,
            vp.height,
          );
          setSettings((prev) => ({ ...prev, overlay: latest }));
        },
        (reason) => {
          if (reason !== 'unmount' && (latest.x !== origin.x || latest.y !== origin.y)) {
            persistOverlay({ x: latest.x, y: latest.y });
          }
        },
      );
    },
    [bindPointerGesture, persistOverlay],
  );

  const startResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();

      const startX = event.clientX;
      const startY = event.clientY;
      const origin = settingsRef.current.overlay;
      let latest = origin;

      bindPointerGesture(
        event,
        (moveEvent) => {
          const vp = getViewport();
          latest = clampOverlayRect(
            {
              ...origin,
              width: origin.width + (moveEvent.clientX - startX),
              height: origin.height + (moveEvent.clientY - startY),
            },
            vp.width,
            vp.height,
          );
          setSettings((prev) => ({ ...prev, overlay: latest }));
        },
        (reason) => {
          if (reason !== 'unmount' && (latest.width !== origin.width || latest.height !== origin.height)) {
            persistOverlay({ x: latest.x, y: latest.y, width: latest.width, height: latest.height });
          }
        },
      );
    },
    [bindPointerGesture, persistOverlay],
  );

  const setCollapsedPersisted = useCallback((next: boolean) => {
    setCollapsed(next);
    writeCollapsedState(next);
    if (next) setShowDisplayMenu(false);
  }, []);

  // Dragging the collapsed pill moves the overlay; a click without a drag restores it.
  const startPillDrag = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      const startX = event.clientX;
      const startY = event.clientY;
      const origin = settingsRef.current.overlay;
      let latest = origin;
      let moved = false;

      bindPointerGesture(
        event,
        (moveEvent) => {
          const dx = moveEvent.clientX - startX;
          const dy = moveEvent.clientY - startY;
          if (!moved && Math.hypot(dx, dy) < 4) return;
          moved = true;
          const vp = getViewport();
          latest = clampOverlayRect({ ...origin, x: origin.x + dx, y: origin.y + dy }, vp.width, vp.height);
          setSettings((prev) => ({ ...prev, overlay: latest }));
        },
        (reason) => {
          if (reason === 'unmount') return;
          if (moved) {
            suppressPillClickRef.current = true;
            if (latest.x !== origin.x || latest.y !== origin.y) persistOverlay({ x: latest.x, y: latest.y });
          }
        },
      );
    },
    [bindPointerGesture, persistOverlay],
  );

  const handleCopy = () => {
    const text = displayedText.trim();
    if (!text) return;
    const targetKey = displayViewKey;
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        if (!mountedRef.current) return;
        setCopiedKey(targetKey);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          setCopiedKey((current) => (current === targetKey ? null : current));
          copyTimerRef.current = null;
        }, 1500);
      })
      .catch(() => {
        if (mountedRef.current) setCopiedKey((current) => (current === targetKey ? null : current));
      });
  };

  const handleCollapse = useCallback(() => {
    setCollapsedPersisted(true);
  }, [setCollapsedPersisted]);

  const handleFontSizeChange = useCallback(
    (fontSize: number) => {
      persistOverlay({ fontSize });
    },
    [persistOverlay],
  );

  if (settings.overlay.hidden) return null;

  const strings = getStrings(settings.language, platform);
  const { overlay } = settings;
  const effectiveOpacity = draftOpacity ?? overlay.opacity;
  const transparencyPercent = Math.round((1 - effectiveOpacity) * 100);
  const statusMeta = getStatusIndicator(gated ?? viewMode, state.status, strings);
  const gateAction = { label: strings.actions.openConsent, run: openSettings };
  const mascotMood: CatMood =
    viewMode === 'error'
      ? 'worried'
      : viewMode === 'thinking' || viewMode === 'streaming'
        ? 'thinking'
        : gated ||
            viewMode === 'no-provider' ||
            viewMode === 'captions-off' ||
            state.status.provider === null ||
            state.status.captions === 'off'
          ? 'sleeping'
          : justAnswered && viewMode === 'answered'
            ? 'pleased'
            : 'listening';

  if (collapsed) {
    const vp = getViewport();
    const anchorRight = overlay.x + overlay.width / 2 > vp.width / 2;
    const rightOffset = Math.max(OVERLAY_VIEWPORT_MARGIN, vp.width - (overlay.x + overlay.width));
    const pillPositionStyle: CSSProperties = anchorRight
      ? { position: 'fixed', right: `${rightOffset}px`, top: `${overlay.y}px` }
      : { position: 'fixed', left: `${overlay.x}px`, top: `${overlay.y}px` };

    return (
      <div
        data-sf-overlay="true"
        data-sf-collapsed="true"
        data-sf-state={viewMode}
        data-sf-motion={settings.animations ? undefined : 'off'}
        style={{
          ...pillPositionStyle,
          opacity: effectiveOpacity,
          color: 'var(--sf-text)',
        }}
        className="pointer-events-auto font-sans select-none"
      >
        <button
          type="button"
          aria-label={`${strings.brand} — ${strings.actions.show}`}
          title={strings.actions.visibilityTooltip(shortcuts.toggleOverlay, collapsed)}
          onPointerDown={startPillDrag}
          onMouseDown={keepHostFocus}
          onClick={() => {
            if (suppressPillClickRef.current) {
              suppressPillClickRef.current = false;
              return;
            }
            setCollapsedPersisted(false);
          }}
          style={{
            backgroundColor: 'var(--sf-bg)',
            borderColor: isActive ? 'var(--sf-border-hover)' : 'var(--sf-border)',
            boxShadow: 'var(--sf-shadow)',
            color: 'var(--sf-text-strong)',
          }}
          className="sf-overlay-shell sf-btn-tactile flex h-[34px] cursor-pointer items-center gap-2 rounded-full border px-2.5 pr-3 text-[12px] font-medium backdrop-blur-md"
        >
          <span
            aria-hidden="true"
            data-sf-pill-dot="true"
            style={{ backgroundColor: STATUS_TONE_COLOR[statusMeta.tone] }}
            className={`h-2 w-2 shrink-0 rounded-full ${statusMeta.pulse ? 'sf-pulse' : ''}`}
          />
          <CatMascot mood={mascotMood} variant="badge" size={18} />
          <span className="whitespace-nowrap">{strings.actions.show}</span>
        </button>
      </div>
    );
  }

  const historyTotal = state.history.length;
  const { position: answerPosition, total: answerTotal } = historyPosition(state);
  const canStepOlder = answerPosition < answerTotal;
  const canStepNewer = answerPosition > 1;
  const isBrowsingHistory = state.historyIndex !== null;

  const showInlineReadinessBanner =
    (viewMode === 'answered' || viewMode === 'withdrawn') &&
    (state.status.provider === null || state.status.captions === 'off');
  const activeLimitWarning =
    state.status.provider?.id === 'chatgpt' ? limitWarning : null;
  const activeLimitResetText =
    activeLimitWarning?.resetInMs !== undefined && activeLimitWarning.resetInMs > 0
      ? strings.usage.formatDuration(activeLimitWarning.resetInMs)
      : undefined;

  const rawHeaderModel =
    viewMode === 'no-provider'
      ? undefined
      : displayed?.model ?? state.status.provider?.model;
  const headerOriginProvider =
    displayed?.provider && displayed.provider !== state.status.provider?.id
      ? getProviderDisplayName(displayed.provider)
      : undefined;
  const headerModelText = rawHeaderModel
    ? displayed?.model && displayed.fallback
      ? `${formatModelDisplayName(rawHeaderModel)} · ${displayed.fallback === 'window' ? windowNotice[settings.language] : strings.status.fallbackModel}`
      : formatModelDisplayName(rawHeaderModel)
    : undefined;
  const headerModelLabel =
    headerOriginProvider && headerModelText
      ? `${headerOriginProvider} · ${headerModelText}`
      : headerModelText ?? headerOriginProvider;

  const reconstructedQuestion =
    displayed && viewMode !== 'withdrawn' ? extractReconstructedQuestion(displayed.text) : null;
  const rawQuoteTitle = displayed?.question
    ? displayed.speaker
      ? `${displayed.speaker}: ${displayed.question}`
      : displayed.question
    : undefined;

  const answerDisabledReason: 'gated' | 'no-provider' | 'captions-off' | 'no-utterance' | null =
    gated
      ? 'gated'
      : state.status.provider === null
        ? 'no-provider'
        : state.status.captions === 'off'
          ? 'captions-off'
          : !hasUtterance && historyTotal === 0
            ? 'no-utterance'
            : null;
  const answerDisabledHint =
    answerDisabledReason === 'gated'
      ? statusMeta.label
      : answerDisabledReason === 'captions-off'
        ? strings.empty.captionsOffHint
        : answerDisabledReason === 'no-utterance'
          ? strings.empty.noUtteranceHint
          : answerDisabledReason === 'no-provider'
            ? strings.status.noProvider
            : undefined;
  // A screen question needs no captions, only a consented connection.
  const screenDisabled = answerDisabledReason === 'gated' || answerDisabledReason === 'no-provider';
  const answerButtonTitle =
    answerDisabledHint ??
    (shortcuts.answerLatest
      ? `${strings.actions.answerLatest} (${shortcuts.answerLatest})`
      : strings.actions.answerLatest);
  const manualListeningText = shortcuts.answerLatest
    ? strings.empty.listeningManualWithShortcut(shortcuts.answerLatest)
    : strings.empty.listeningManualNoShortcut;

  const isCompactWidth = overlay.width < 320;
  const effectiveHeight = confirmOpen
    ? Math.max(overlay.height, isCompactWidth ? 262 : 232)
    : overlay.height;
  const shellPositionStyle: CSSProperties = {
    position: 'fixed',
    left: `${overlay.x}px`,
    top: `${overlay.y}px`,
    width: `${overlay.width}px`,
    height: `${effectiveHeight}px`,
  };
  const reading = screenNotice?.type === 'reading';
  const headerStatusLabel = reading
    ? strings.status.reading
    : shutterActive && viewMode === 'thinking' ? strings.status.capturing : statusMeta.label;
  const screenBtnBusy = shutterActive || reading;
  const screenBtnLabel = reading
    ? strings.status.reading
    : shutterActive ? strings.screen.capturing : strings.screen.button;
  const screenBtnActive = shutterActive || confirmOpen;
  const screenBtnDisabled = screenDisabled || isActive || reading;

  return (
    <section
      aria-label={strings.brand}
      data-sf-overlay="true"
      data-sf-state={viewMode}
      data-sf-active={isActive ? 'true' : undefined}
      data-sf-capturing={shutterActive ? 'true' : undefined}
      data-sf-motion={settings.animations ? undefined : 'off'}
      style={{
        ...shellPositionStyle,
        opacity: effectiveOpacity,
        backgroundColor: 'var(--sf-bg)',
        color: 'var(--sf-text)',
      }}
      className="sf-overlay-shell pointer-events-auto flex flex-col overflow-hidden rounded-[14px] border font-sans backdrop-blur-md select-none"
    >
      <div aria-hidden="true" className="sf-shutter-veil" />
      <div
        aria-hidden="true"
        className="sf-overlay-accent pointer-events-none h-[1.5px] w-full shrink-0"
      />
      <header
        data-drag-handle="true"
        onPointerDown={startDrag}
        onMouseDown={keepHostFocus}
        style={{ borderColor: 'var(--sf-border-subtle)' }}
        className={`flex h-[38px] shrink-0 cursor-grab items-center justify-between border-b active:cursor-grabbing ${
          isCompactWidth ? 'gap-1.5 pl-2.5 pr-2' : 'gap-2 pl-3 pr-2.5'
        }`}
      >
        <StatusIndicator
          icon={
            <CatMascot
              mood={mascotMood}
              variant="badge"
              size={20}
              interactive
              glanceKey={state.draft?.id ?? null}
              label={strings.mascot.petAction}
              onMouseDown={keepHostFocus}
            />
          }
          label={headerStatusLabel}
          detail={headerModelLabel}
          tone={statusMeta.tone}
          pulse={statusMeta.pulse}
        />

        <div className={`flex shrink-0 items-center ${isCompactWidth ? 'gap-0.5' : 'gap-1'}`}>
          {!isCompactWidth && (
            <>
              <AnswerModeControl
                compact
                settings={settings}
                supported={settings.thinkSupported}
                onMouseDown={keepHostFocus}
                onChange={(answerMode) => void settingsStore.update({ answerMode })}
              />
              <span
                aria-hidden="true"
                style={{ backgroundColor: 'var(--sf-border-subtle)' }}
                className="mx-0.5 h-[14px] w-px shrink-0"
              />
              {activeLimitWarning && (
                <a
                  href={CHATGPT_MANAGE_USAGE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-sf-low-limit="true"
                  title={strings.usage.lowLimitTooltip(activeLimitWarning.remainingPercent, activeLimitResetText)}
                  onMouseDown={keepHostFocus}
                  style={{
                    backgroundColor: 'var(--sf-warn-soft)',
                    color: 'var(--sf-warn)',
                  }}
                  className="mr-0.5 inline-flex h-[22px] items-center rounded-full px-2 text-[11px] font-semibold tabular-nums transition-opacity hover:opacity-85"
                >
                  {strings.usage.lowLimitBadge(activeLimitWarning.remainingPercent)}
                </a>
              )}
            </>
          )}
          {displayed?.text && (
            <IconButton
              label={copied ? strings.actions.copied : strings.actions.copy}
              active={copied}
              onMouseDown={keepHostFocus}
              onClick={handleCopy}
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
            </IconButton>
          )}
          <span ref={displayToggleRef} className="inline-flex">
            <IconButton
              label={strings.actions.displaySettings}
              active={showDisplayMenu}
              onMouseDown={keepHostFocus}
              onClick={() => setShowDisplayMenu((v) => !v)}
            >
              <span className="text-[11px] font-semibold tracking-tight">Aa</span>
            </IconButton>
          </span>
          <IconButton
            label={strings.actions.collapse}
            title={strings.actions.visibilityTooltip(shortcuts.toggleOverlay, collapsed)}
            onMouseDown={keepHostFocus}
            onClick={handleCollapse}
          >
            <CloseIcon />
          </IconButton>
        </div>
      </header>

      {/* Compact sub-header strip below 320 px so the header keeps room for status text ("Распознаю текст…") and Close never clips. */}
      {isCompactWidth && (
        <div
          data-sf-compact-strip="true"
          onMouseDown={keepHostFocus}
          style={{ borderColor: 'var(--sf-border-subtle)' }}
          className="flex h-[30px] shrink-0 items-center justify-between gap-2 border-b px-2.5"
        >
          <AnswerModeControl
            compact
            narrow
            settings={settings}
            supported={settings.thinkSupported}
            onMouseDown={keepHostFocus}
            onChange={(answerMode) => void settingsStore.update({ answerMode })}
          />
          {activeLimitWarning && (
            <a
              href={CHATGPT_MANAGE_USAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-sf-low-limit="true"
              title={strings.usage.lowLimitTooltip(activeLimitWarning.remainingPercent, activeLimitResetText)}
              onMouseDown={keepHostFocus}
              style={{
                backgroundColor: 'var(--sf-warn-soft)',
                color: 'var(--sf-warn)',
              }}
              className="inline-flex h-[20px] shrink-0 items-center rounded-full px-2 text-[11px] font-semibold tabular-nums transition-opacity hover:opacity-85"
            >
              {strings.usage.lowLimitBadge(activeLimitWarning.remainingPercent)}
            </a>
          )}
        </div>
      )}

      {/* Active context documents strip — rendered ONLY when a set is active for this session. */}
      {settings.activeContext && (
        <div
          data-sf-context-strip="true"
          data-sf-context-state={
            settings.activeContext.needsConfirm
              ? 'needs-confirm'
              : settings.activeContext.enabled
                ? 'active'
                : 'paused'
          }
          onMouseDown={keepHostFocus}
          style={{
            backgroundColor: settings.activeContext.enabled ? 'var(--sf-bg-subtle)' : 'var(--sf-warn-soft)',
            borderColor: 'var(--sf-border-subtle)',
          }}
          className="flex h-[26px] shrink-0 items-center justify-between gap-2 border-b px-2.5 text-[11px]"
        >
          <span
            title={`${settings.activeContext.name} · ${strings.context.docCount(settings.activeContext.docCount)}`}
            className="inline-flex min-w-0 items-center gap-1.5 text-[var(--sf-text-strong)]"
          >
            <FileTextIcon
              size={11}
              className="shrink-0"
            />
            <span className="min-w-0 truncate font-medium">{settings.activeContext.name}</span>
            <span className="shrink-0 tabular-nums text-[var(--sf-text-muted)]">
              · {isCompactWidth ? settings.activeContext.docCount : strings.context.docCount(settings.activeContext.docCount)}
            </span>
          </span>
          {settings.activeContext.needsConfirm ? (
            <button
              type="button"
              data-sf-context-strip-confirm="true"
              onMouseDown={keepHostFocus}
              onClick={openSettings}
              style={{ color: 'var(--sf-warn)' }}
              className="shrink-0 cursor-pointer text-[10.5px] font-semibold underline-offset-2 hover:underline"
            >
              {strings.context.confirmInSettings}
            </button>
          ) : (
            <button
              type="button"
              data-sf-context-strip-toggle="true"
              onMouseDown={keepHostFocus}
              onClick={() => {
                const nextEnabled = !settings.activeContext!.enabled;
                setSettings((prev) =>
                  prev.activeContext ? { ...prev, activeContext: { ...prev.activeContext, enabled: nextEnabled } } : prev,
                );
                void settingsStore.update({ contextEnabled: nextEnabled });
              }}
              style={{
                backgroundColor: 'var(--sf-surface)',
                borderColor: 'var(--sf-border)',
                color: settings.activeContext.enabled ? 'var(--sf-text-strong)' : 'var(--sf-warn)',
              }}
              className="h-[19px] shrink-0 cursor-pointer rounded-full border px-2 text-[10.5px] font-medium hover:border-[var(--sf-border-hover)]"
            >
              {settings.activeContext.enabled ? strings.context.pause : strings.context.resume}
            </button>
          )}
        </div>
      )}

      <Collapsible open={showDisplayMenu} className="shrink-0">
        <div
          ref={displayMenuRef}
          data-sf-display-menu="true"
          onMouseDown={keepHostFocus}
          style={{
            backgroundColor: 'var(--sf-bg-subtle)',
            borderColor: 'var(--sf-border-subtle)',
          }}
          className="flex shrink-0 flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 border-b px-3 py-1.5 text-[11px] text-[var(--sf-text-muted)]"
        >
          <label className="flex min-w-[140px] flex-1 items-center gap-2">
            <span className="shrink-0">{strings.display.opacity}</span>
            <input
              ref={opacityInputRef}
              type="range"
              aria-label={strings.display.opacity}
              aria-valuetext={`${transparencyPercent}%`}
              min={0}
              max={MAX_TRANSPARENCY}
              step={1}
              value={transparencyPercent}
              onChange={(e) => {
                setDraftOpacity(
                  transparencyPercentToOpacity(Number(e.target.value), OVERLAY_MIN_OPACITY, OVERLAY_MAX_OPACITY),
                );
              }}
              onPointerUp={() => commitOpacity()}
              onKeyUp={() => commitOpacity()}
              onBlur={() => commitOpacity()}
              style={{
                '--sf-range-frac': (transparencyPercent / MAX_TRANSPARENCY).toFixed(4),
              } as CSSProperties}
              className="sf-range sf-range-sm w-full min-w-[48px] flex-1"
            />
            <span
              data-sf-transparency-value="true"
              className="w-7 shrink-0 text-right tabular-nums text-[var(--sf-text-strong)]"
            >
              {transparencyPercent}%
            </span>
          </label>
          <FontSizeStepper
            label={strings.display.fontSize}
            value={overlay.fontSize}
            min={OVERLAY_MIN_FONT_SIZE}
            max={OVERLAY_MAX_FONT_SIZE}
            compact
            onMouseDown={keepHostFocus}
            onChange={handleFontSizeChange}
          />
        </div>
      </Collapsible>

      {/* Waiting for consent while an earlier answer stays on screen. */}
      {gated && viewMode !== gated && (
        <div
          data-sf-gate-strip={gated}
          style={{ backgroundColor: 'var(--sf-warn-soft)', borderColor: 'var(--sf-border-subtle)' }}
          className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1 text-[11px] text-[var(--sf-text-strong)]"
        >
          <span className="truncate">{strings.gate.consentTitle}</span>
          <button
            type="button"
            onMouseDown={keepHostFocus}
            onClick={gateAction.run}
            className="shrink-0 cursor-pointer font-medium text-[var(--sf-accent)] underline-offset-2 hover:underline"
          >
            {gateAction.label}
          </button>
        </div>
      )}

      {settingsHint && (
        <p
          role="status"
          data-sf-settings-hint="true"
          style={{ backgroundColor: 'var(--sf-accent-soft)', borderColor: 'var(--sf-border-subtle)' }}
          className="sf-enter shrink-0 border-b px-3 py-1.5 text-[11.5px] leading-snug text-[var(--sf-text-strong)]"
        >
          {strings.actions.openSettingsHint}
        </p>
      )}

      {(screenNotice?.type === 'shortcut' || screenNotice?.type === 'failed' || screenNotice?.type === 'use-screen') && (
        <p
          role="status"
          data-sf-screen-hint={screenNotice.type}
          style={{ backgroundColor: 'var(--sf-warn-soft)', borderColor: 'var(--sf-border-subtle)' }}
          className="sf-enter flex shrink-0 items-start gap-2 border-b px-3 py-1.5 text-[11.5px] leading-snug text-[var(--sf-text-strong)]"
        >
          <InfoIcon size={12} className="mt-0.5 shrink-0 text-[var(--sf-warn)]" />
          <span className="min-w-0 flex-1">
            {screenNotice.type === 'shortcut'
              ? strings.screen.shortcutHint(shortcuts.screenQuestion)
              : screenNotice.type === 'use-screen'
                ? strings.screen.useScreenOnCall(shortcuts.screenQuestion)
                : strings.screen.failed}
          </span>
        </p>
      )}

      {/* A finished answer stays readable after the provider or captions go away. */}
      {!gated && showInlineReadinessBanner && (
        <div
          style={{
            backgroundColor: 'var(--sf-warn-soft)',
            borderColor: 'var(--sf-border-subtle)',
          }}
          className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1 text-[11px] text-[var(--sf-text-strong)]"
        >
          <span className="truncate">
            {state.status.provider === null
              ? strings.empty.noProviderTitle
              : strings.empty.captionsOffKey
                ? `${strings.empty.captionsOffPrefix} ${strings.empty.captionsOffKey} ${strings.empty.captionsOffSuffix}`
                : strings.empty.captionsOffPrefix}
          </span>
          {state.status.provider === null && (
            <button
              type="button"
              onMouseDown={keepHostFocus}
              onClick={openSettings}
              style={{ color: 'var(--sf-accent)' }}
              className="shrink-0 font-medium underline-offset-2 hover:underline"
            >
              {strings.actions.openSettings}
            </button>
          )}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          style={{ fontSize: `${overlay.fontSize}px` }}
          className="sf-scroll min-h-0 flex-1 overflow-y-auto px-3.5 py-3 select-text"
        >
          {viewMode === gated && (
            <div data-sf-gate-card={gated} className="sf-enter flex h-full items-center gap-3.5 text-[13px]">
              <CatMascot mood="sleeping" size={58} />
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                <p className="font-semibold text-[var(--sf-text-strong)]">{strings.gate.consentTitle}</p>
                <p className="leading-relaxed text-[var(--sf-text-muted)]">{strings.gate.consentBody}</p>
                <button
                  type="button"
                  data-sf-gate-action={gated}
                  onMouseDown={keepHostFocus}
                  onClick={gateAction.run}
                  className="sf-btn-primary mt-1 inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium"
                >
                  <span>{gateAction.label}</span>
                </button>
              </div>
            </div>
          )}

          {viewMode === 'no-provider' && (
            <div className="sf-enter flex h-full items-center gap-3.5 text-[13px]">
              <CatMascot mood="sleeping" size={58} />
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                <p className="font-semibold text-[var(--sf-text-strong)]">
                  {strings.empty.noProviderTitle}
                </p>
                <p className="leading-relaxed text-[var(--sf-text-muted)]">
                  {strings.empty.noProviderBody}
                </p>
                <button
                  type="button"
                  onMouseDown={keepHostFocus}
                  onClick={openSettings}
                  className="sf-btn-primary mt-1 cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-medium"
                >
                  {strings.actions.openSettings}
                </button>
              </div>
            </div>
          )}

          {viewMode === 'captions-off' && (
            <div className="sf-enter flex h-full items-center gap-3.5 text-[13px]">
              <CatMascot mood="sleeping" size={58} />
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                <p className="font-semibold text-[var(--sf-text-strong)]">
                  {strings.empty.captionsOffTitle}
                </p>
                <p className="leading-relaxed text-[var(--sf-text-muted)]">
                  {strings.empty.captionsOffPrefix}
                  {strings.empty.captionsOffKey && (
                    <>
                      {' '}
                      <kbd
                        style={{
                          backgroundColor: 'var(--sf-bg-subtle)',
                          borderColor: 'var(--sf-border)',
                        }}
                        className="mx-0.5 inline-flex min-w-[22px] items-center justify-center rounded border px-1.5 py-0.5 font-mono text-[12px] font-semibold text-[var(--sf-text-strong)]"
                      >
                        {strings.empty.captionsOffKey}
                      </kbd>{' '}
                      {strings.empty.captionsOffSuffix}
                    </>
                  )}
                </p>
              </div>
            </div>
          )}

          {viewMode === 'listening' && (
            <div className="sf-enter flex h-full items-center gap-3.5 text-[13px]">
              <CatMascot mood="listening" size={58} />
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                <p className="font-semibold text-[var(--sf-text-strong)]">
                  {strings.mascot.emptyListeningTitle}
                </p>
                <p className="leading-relaxed text-[var(--sf-text-muted)]">
                  {state.status.autoAnswer ? strings.empty.listeningAuto : manualListeningText}
                </p>
              </div>
            </div>
          )}

          {viewMode === 'error' && state.error && (() => {
            const isChatGptLimitError =
              state.status.provider?.id === 'chatgpt' &&
              isChatGptPlanLimit(state.error);
            const isVisionError = state.error.reason === 'vision-unsupported';
            const errorMessage = formatProviderError(state.error, strings, {
              providerId: state.status.provider?.id,
              includeDetail: false,
            });
            return (
              <div
                role="alert"
                style={{
                  backgroundColor: 'var(--sf-danger-soft)',
                  borderColor: 'var(--sf-border-subtle)',
                }}
                className="flex flex-col items-start gap-2.5 rounded-xl border p-3.5 text-[13.5px]"
              >
                {isVisionError ? (
                  <div className="flex items-start gap-[9px]">
                    <span
                      aria-hidden="true"
                      style={{
                        backgroundColor: 'var(--sf-danger-soft)',
                        color: 'var(--sf-danger)',
                      }}
                      className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px]"
                    >
                      <CameraOffIcon size={14} />
                    </span>
                    <p className="leading-normal text-[var(--sf-text-strong)]">{errorMessage}</p>
                  </div>
                ) : (
                  <p className="leading-relaxed text-[var(--sf-text-strong)]">{errorMessage}</p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {isChatGptLimitError ? (
                    <>
                      <ChatGptLimitsButton
                        label={strings.usage.viewLimitsButton}
                        onMouseDown={keepHostFocus}
                      />
                      <button
                        type="button"
                        onMouseDown={keepHostFocus}
                        onClick={retryFailed}
                        style={{
                          borderColor: 'var(--sf-border)',
                          color: 'var(--sf-text-strong)',
                        }}
                        className="sf-btn-tactile h-8 cursor-pointer rounded-lg border px-3 text-[12px] font-medium hover:border-[var(--sf-border-hover)]"
                      >
                        {strings.actions.retry}
                      </button>
                    </>
                  ) : isErrorActionSettings(state.error) ? (
                    <button
                      type="button"
                      onMouseDown={keepHostFocus}
                      onClick={openSettings}
                      className="sf-btn-primary inline-flex h-[30px] cursor-pointer items-center rounded-lg px-3 text-[12.5px] font-medium"
                    >
                      {strings.actions.openSettings}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onMouseDown={keepHostFocus}
                      onClick={retryFailed}
                      className="sf-btn-primary inline-flex h-[30px] cursor-pointer items-center rounded-lg px-3 text-[12.5px] font-medium"
                    >
                      {strings.actions.retry}
                    </button>
                  )}
                </div>
                {state.error.detail && (
                  <details data-sf-error-detail="true" className="w-full text-[11px] text-[var(--sf-text-faint)]">
                    <summary
                      onMouseDown={keepHostFocus}
                      className="cursor-pointer select-none hover:text-[var(--sf-text-muted)]"
                    >
                      {strings.empty.errorDetails}
                    </summary>
                    <code
                      style={{ backgroundColor: 'var(--sf-bg-subtle)' }}
                      className="mt-1.5 block break-all rounded-md px-2 py-1 font-mono text-[11px] text-[var(--sf-text-muted)] select-text"
                    >
                      {redactSecrets(state.error.detail).text}
                    </code>
                  </details>
                )}
              </div>
            );
          })()}

          {viewMode === 'withdrawn' && displayed && (
            <div className="space-y-2">
              {displayed.question && (
                <QuestionQuote
                  speaker={displayed.speaker}
                  text={displayed.question}
                  dataAttr="data-sf-withdrawn-question"
                />
              )}
              <div className="text-[12px] text-[var(--sf-text-muted)]">
                {displayed.text.trim() ? (
                  <details key={displayed.id}>
                    <summary onMouseDown={keepHostFocus} className="cursor-pointer">
                      {strings.empty.withdrawn} · {strings.actions.showPartialAnswer}
                    </summary>
                    <div className="mt-2">
                      <AnswerMarkdown text={displayed.text} streaming={false} />
                    </div>
                  </details>
                ) : (
                  strings.empty.withdrawn
                )}
              </div>
            </div>
          )}

          {(viewMode === 'thinking' || viewMode === 'streaming' || viewMode === 'answered') &&
            displayed && (
              <div className="space-y-2.5">
                {(displayed.screen || (displayed.contextSourceCount !== undefined && displayed.contextSourceCount > 0)) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {displayed.screen && (
                      <span
                        data-sf-screen-answer="true"
                        style={{
                          backgroundColor: 'var(--sf-accent-soft)',
                          color: 'var(--sf-btn-accent-fg)',
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-[7px] py-[2px] text-[10.5px] font-semibold leading-[1.3] tracking-[0.01em]"
                      >
                        <CameraIcon size={11} />
                        <span>{strings.screen.marker}</span>
                      </span>
                    )}
                    {displayed.contextSourceCount !== undefined && displayed.contextSourceCount > 0 && (
                      <span
                        data-sf-context-sources="true"
                        style={{
                          backgroundColor: 'var(--sf-bg-subtle)',
                          borderColor: 'var(--sf-border)',
                          color: 'var(--sf-text-muted)',
                        }}
                        className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border px-[7px] py-[2px] text-[10.5px] font-medium leading-[1.3]"
                      >
                        <FileTextIcon size={10} className="shrink-0" />
                        <span className="truncate">{strings.context.sentChip(displayed.contextSourceCount)}</span>
                      </span>
                    )}
                  </div>
                )}

                {reconstructedQuestion !== null ? (
                  <div
                    data-sf-reconstructed="true"
                    title={rawQuoteTitle}
                    style={{ borderColor: 'var(--sf-border-subtle)' }}
                    className="space-y-1 border-l-2 pl-2.5 text-[12px] leading-snug text-[var(--sf-text-muted)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 flex-1">
                        {displayed.speaker && (
                          <span className="mr-1.5 font-medium text-[var(--sf-text-faint)]">
                            {displayed.speaker}:
                          </span>
                        )}
                        <span aria-hidden="true" className="mr-1 text-[var(--sf-text-faint)]">
                          ≈
                        </span>
                        <span>{reconstructedQuestion}</span>
                      </span>
                      {displayed.question && (
                        <button
                          type="button"
                          data-sf-raw-caption-toggle="true"
                          aria-expanded={showRawCaption}
                          onMouseDown={keepHostFocus}
                          onClick={() =>
                            setExpandedRawCaptionKey((current) =>
                              current === displayViewKey ? null : displayViewKey,
                            )
                          }
                          className="shrink-0 cursor-pointer text-[10.5px] text-[var(--sf-text-faint)] underline-offset-2 hover:text-[var(--sf-text-muted)] hover:underline"
                        >
                          {strings.empty.originalCaption}
                        </button>
                      )}
                    </div>
                    {showRawCaption && displayed.question && (
                      <p
                        data-sf-raw-caption="true"
                        className="text-[11px] text-[var(--sf-text-faint)] italic"
                      >
                        {displayed.question}
                      </p>
                    )}
                  </div>
                ) : (
                  displayed.question && (
                    <QuestionQuote speaker={displayed.speaker} text={displayed.question} />
                  )
                )}

                {displayed.interrupted && (
                  <div className="flex items-center">
                    <span
                      data-sf-interrupted="true"
                      style={{
                        backgroundColor: 'var(--sf-warn-soft)',
                        color: 'var(--sf-warn)',
                      }}
                      className="inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                    >
                      {strings.empty.interrupted}
                    </span>
                  </div>
                )}

                {viewMode === 'thinking' ? (
                  <div className="sf-enter flex items-center gap-2.5 py-2 text-[13px] text-[var(--sf-text-muted)]">
                    <PawDots />
                    <span>{strings.empty.thinking}</span>
                  </div>
                ) : (
                  <AnswerMarkdown
                    text={displayed.text}
                    streaming={isStreaming}
                    hideReconstructed={reconstructedQuestion !== null}
                  />
                )}
              </div>
            )}
        </div>

        {isStreaming && hasMoreBelow && (
          <button
            type="button"
            onMouseDown={keepHostFocus}
            onClick={jumpToBottom}
            style={{
              backgroundColor: 'var(--sf-bg-subtle)',
              borderColor: 'var(--sf-border)',
              color: 'var(--sf-text-strong)',
            }}
            className="absolute right-3 bottom-2 cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium shadow-sm backdrop-blur-sm"
          >
            ↓ {strings.actions.jumpToBottom}
          </button>
        )}

        {screenNotice?.type === 'confirm' && (
          <div
            ref={confirmDialogRef}
            role="alertdialog"
            aria-modal="false"
            aria-labelledby="sf-screen-confirm-title"
            data-sf-screen-confirm="true"
            onMouseDown={keepHostFocus}
            className="sf-screen-confirm flex flex-col gap-2.5 px-3 py-2.5"
          >
            <div className="flex items-center gap-[9px]">
              <span
                aria-hidden="true"
                style={{
                  backgroundColor: 'var(--sf-accent-soft)',
                  color: 'var(--sf-accent)',
                }}
                className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[7px]"
              >
                <CameraIcon size={14} />
              </span>
              <p
                id="sf-screen-confirm-title"
                className="m-0 min-w-0 flex-1 text-[12.5px] font-medium leading-[1.4] text-[var(--sf-text-strong)]"
              >
                {strings.screen.confirm(getProviderDisplayName(screenNotice.provider))}
              </p>
            </div>
            <div className="flex items-center justify-end gap-[7px]">
              <button
                ref={cancelBtnRef}
                type="button"
                onMouseDown={keepHostFocus}
                onClick={() => controller.confirmScreenQuestion(false)}
                className="sf-btn-secondary inline-flex h-[26px] cursor-pointer items-center justify-center rounded-[7px] px-[11px] text-[12px] font-medium"
              >
                {strings.screen.cancel}
              </button>
              <button
                type="button"
                onMouseDown={keepHostFocus}
                onClick={() => controller.confirmScreenQuestion(true)}
                className="sf-btn-primary inline-flex h-[26px] cursor-pointer items-center justify-center rounded-[7px] px-[11px] text-[12px] font-medium"
              >
                {strings.screen.send}
              </button>
            </div>
          </div>
        )}
      </div>

      <footer
        onMouseDown={keepHostFocus}
        style={{ borderColor: 'var(--sf-border-subtle)' }}
        className="relative flex h-[38px] shrink-0 items-center justify-between gap-2 border-t px-3 pr-6"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {isActive ? (
            <button
              type="button"
              onMouseDown={keepHostFocus}
              onClick={() => controller.cancel()}
              style={{
                backgroundColor: 'var(--sf-danger-soft)',
                color: 'var(--sf-danger)',
              }}
              className="sf-btn-tactile inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium hover:opacity-90"
            >
              <StopIcon />
              <span>{strings.actions.stop}</span>
            </button>
          ) : (
            <span title={answerButtonTitle} className="inline-flex shrink-0">
              <button
                type="button"
                disabled={answerDisabledReason !== null}
                onMouseDown={keepHostFocus}
                onClick={() => controller.answerLatest()}
                className="sf-btn-accent inline-flex h-[26px] cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SparkIcon />
                <span>{strings.actions.answerLatest}</span>
              </button>
            </span>
          )}
          <span
            title={screenDisabled ? statusMeta.label : strings.screen.buttonTooltip(shortcuts.screenQuestion)}
            className="inline-flex shrink-0"
          >
            <button
              ref={screenBtnRef}
              type="button"
              data-sf-screen-button="true"
              data-sf-active={screenBtnActive ? 'true' : undefined}
              aria-label={screenBtnLabel}
              aria-keyshortcuts={shortcuts.screenQuestion ?? undefined}
              aria-busy={screenBtnBusy || undefined}
              disabled={screenBtnDisabled}
              onMouseDown={keepHostFocus}
              onClick={() => controller.screenQuestion()}
              className={`sf-btn-secondary inline-flex h-[26px] cursor-pointer items-center justify-center rounded-lg text-[12px] font-medium whitespace-nowrap ${
                isCompactWidth ? 'w-[26px] px-0' : 'gap-1.5 px-2.5'
              }`}
            >
              <CameraIcon size={13} className="sf-screen-btn-icon shrink-0" />
              <span className={isCompactWidth ? 'sr-only' : undefined}>
                {screenBtnLabel}
              </span>
            </button>
          </span>
          {!isActive && (answerDisabledReason === 'captions-off' || answerDisabledReason === 'no-utterance') && (
            <span
              data-sf-answer-hint="true"
              className="min-w-0 truncate text-[11px] text-[var(--sf-text-faint)]"
            >
              {answerDisabledHint}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--sf-text-muted)] empty:hidden">
          {isBrowsingHistory && isActive && (
            <button
              type="button"
              onMouseDown={keepHostFocus}
              onClick={() => dispatch({ type: 'history-live' })}
              style={{ color: 'var(--sf-accent)' }}
              className="mr-1 cursor-pointer font-medium hover:underline"
            >
              {strings.actions.backToLive}
            </button>
          )}
          {answerTotal > 1 && (
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label={strings.actions.prevAnswer}
                disabled={!canStepOlder}
                onMouseDown={keepHostFocus}
                onClick={() => dispatch({ type: 'history-step', delta: 1 })}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md hover:bg-[var(--sf-bg-subtle)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                ‹
              </button>
              <span data-sf-history="true" className="min-w-[30px] text-center tabular-nums">
                {answerPosition}/{answerTotal}
              </span>
              <button
                type="button"
                aria-label={strings.actions.nextAnswer}
                disabled={!canStepNewer}
                onMouseDown={keepHostFocus}
                onClick={() => dispatch({ type: 'history-step', delta: -1 })}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md hover:bg-[var(--sf-bg-subtle)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                ›
              </button>
            </div>
          )}
        </div>

        <div
          data-resize-handle="true"
          onPointerDown={startResize}
          onMouseDown={keepHostFocus}
          aria-hidden="true"
          className="absolute right-0.5 bottom-0.5 flex h-5 w-5 cursor-nwse-resize items-end justify-end p-1 text-[var(--sf-text-faint)] opacity-60 hover:opacity-100"
        >
          <ResizeGripIcon />
        </div>
      </footer>
    </section>
  );
}

function QuestionQuote({
  speaker,
  text,
  dataAttr,
}: {
  speaker: string;
  text: string;
  dataAttr?: 'data-sf-withdrawn-question';
}) {
  return (
    <div
      {...(dataAttr ? { [dataAttr]: 'true' } : {})}
      style={{ borderColor: 'var(--sf-border-subtle)' }}
      className="border-l-2 pl-2.5 text-[12px] leading-snug text-[var(--sf-text-muted)]"
    >
      {speaker && <span className="mr-1.5 font-medium text-[var(--sf-text-faint)]">{speaker}:</span>}
      <span>{text}</span>
    </div>
  );
}

function getStatusIndicator(
  viewMode: OverlayViewMode,
  status: { provider: { id: string; model: string } | null; captions: string },
  strings: ReturnType<typeof getStrings>,
): { label: string; tone: StatusTone; pulse: boolean } {
  if (viewMode === 'thinking') {
    return { label: strings.status.thinking, tone: 'accent', pulse: true };
  }
  if (viewMode === 'streaming') {
    return { label: strings.status.streaming, tone: 'accent', pulse: true };
  }
  if (viewMode === 'error') {
    return { label: strings.status.error, tone: 'danger', pulse: false };
  }
  if (viewMode === 'consent-required') {
    return { label: strings.status.consentRequired, tone: 'warn', pulse: false };
  }
  if (viewMode === 'no-provider' || status.provider === null) {
    return { label: strings.status.noProvider, tone: 'warn', pulse: false };
  }
  if (viewMode === 'captions-off' || status.captions === 'off') {
    return { label: strings.status.captionsOff, tone: 'warn', pulse: false };
  }
  return { label: strings.status.listening, tone: 'ok', pulse: false };
}
