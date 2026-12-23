import { browser, storage, type WxtStorageItem } from '#imports';
import { connectionIdentity, settingsGate } from '@/src/core/consent';
import type { AssistantStatus, CaptionsStatus, MeetingPlatform, Settings } from '@/src/core/contracts';
import { platformOfUrl, type StatusQueryMessage } from '@/src/core/runtime-messages';
import type { PopupView } from '@/src/providers/auth-controller';
import type { ChatGptUsageSnapshot } from '@/src/providers/chatgpt-usage';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChatGptLimitsButton } from '@/src/ui/components/ChatGptLimitsButton';
import { CatMascot, type CatMood } from '@/src/ui/components/CatMascot';
import { ConsentCard } from '@/src/ui/components/ConsentCard';
import { SaveStatusToast } from '@/src/ui/components/SaveStatusToast';
import { StatusDecorativeFooter } from '@/src/ui/components/StatusDecorativeFooter';
import { TopicChip } from '@/src/ui/components/TopicChip';
import { CheckIcon, ExternalLinkIcon, FileTextIcon, SettingsIcon, SparkIcon } from '@/src/ui/components/icons';
import type { ContextActivationRecord, ContextSetRecord } from '@/src/docs/types';
import { getDocsStrings } from '@/src/ui/i18n/docs';
import { defaultDocsUiBridge, formatConfirmMessage, type DocsUiBridge } from '@/src/ui/settings/docs-bridge';
import {
  Collapsible,
  FIELD_STYLE,
  ProviderModelLabel,
  SegmentedControl,
  StatusIndicator,
  Toggle,
  prefersReducedMotion,
  useDocumentMotion,
  useIdleMotionPause,
  type StatusTone,
} from '@/src/ui/components/primitives';
import { formatUsageSummary, getStrings } from '@/src/ui/i18n';
import { formatModelDisplayName } from '@/src/ui/overlay/model-labels';
import type { ProviderUiAdapter } from '@/src/ui/provider-adapter';
import { getProviderDisplayName } from '@/src/ui/provider-names';
import {
  defaultConnectionStore,
  defaultSettingsStore,
  getDefaultSettings,
  normalizeSettings,
  type ConnectionStoreAdapter,
  type SettingsStoreAdapter,
} from '@/src/ui/settings-store';
import {
  defaultUsageStore,
  emptyUsageSnapshot,
  getChatGptLimitDisplay,
  type UsageStoreAdapter,
} from '@/src/ui/usage-store';

const loadSettingsView = () =>
  import('@/src/ui/settings/SettingsView').then((mod) => ({ default: mod.SettingsView }));
const LazySettingsView = lazy(loadSettingsView);

// Reveal both choices once when the disclosure appears, without stealing focus on later status polls.
function revealContextConfirmation(card: HTMLDivElement | null) {
  card?.scrollIntoView({ block: 'nearest' });
}

export interface PopupTabStatus {
  /** The active tab is a Meet or Zoom web client page (see `platform`). */
  onMeet: boolean;
  /** The site of that page. Omitted: Google Meet. */
  platform?: MeetingPlatform;
  captions: CaptionsStatus;
  tabId?: number;
}

interface PopupViewStoreAdapter {
  get(): Promise<PopupView>;
  set(view: PopupView): Promise<void>;
  watch(listener: (view: PopupView) => void): () => void;
}

let popupViewStorageItem: WxtStorageItem<PopupView, Record<string, unknown>> | null = null;

function popupViewItem(): WxtStorageItem<PopupView, Record<string, unknown>> {
  popupViewStorageItem ??= storage.defineItem<PopupView>('local:popupView', {
    fallback: 'status',
    version: 1,
  });
  return popupViewStorageItem;
}

const defaultPopupViewStore: PopupViewStoreAdapter = {
  async get() {
    const value = await popupViewItem().getValue();
    return value === 'settings' ? 'settings' : 'status';
  },
  async set(view) {
    await popupViewItem().setValue(view);
  },
  watch(listener) {
    return popupViewItem().watch((value) => listener(value === 'settings' ? 'settings' : 'status'));
  },
};

/** The view the popup was last left on. Read before the first render so the popup opens straight into it. */
export function loadStoredPopupView(): Promise<PopupView> {
  return defaultPopupViewStore.get().catch((): PopupView => 'status');
}

export const CHROME_SHORTCUTS_URL = 'chrome://extensions/shortcuts';
export const GOOGLE_MEET_URL = 'https://meet.google.com';
export const ZOOM_WEB_CLIENT_URL = 'https://app.zoom.us/wc';
/** Where "Open Google Meet" / "Open Zoom" leads. */
export const MEETING_HOME_URLS: Record<MeetingPlatform, string> = { meet: GOOGLE_MEET_URL, zoom: ZOOM_WEB_CLIENT_URL };
const TAB_STATUS_POLL_MS = 1500;
const LIMIT_TICK_MS = 30_000;

interface PopupEnvAdapter {
  getTabStatus(): Promise<PopupTabStatus>;
  getToggleOverlayShortcut?: () => Promise<string | null>;
  openShortcutsPage?: () => Promise<void> | void;
  openOnboarding?: () => Promise<void> | void;
}

async function queryToggleOverlayShortcut(): Promise<string | null> {
  try {
    const commands = await browser.commands.getAll();
    const command = commands.find((item) => item.name === 'toggle-overlay');
    return command?.shortcut?.trim() ?? '';
  } catch {
    return null;
  }
}

async function openChromeShortcutsPage(): Promise<void> {
  await browser.tabs.create({ url: CHROME_SHORTCUTS_URL });
}

async function openOnboardingPage(): Promise<void> {
  const url = browser.runtime.getURL('/onboarding.html');
  const [tab] = await browser.tabs.query({ url });
  if (tab?.id !== undefined) {
    await browser.tabs.update(tab.id, { active: true });
    return;
  }
  await browser.tabs.create({ url });
}

const defaultPopupEnv: PopupEnvAdapter = {
  async getTabStatus() {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    const platform = platformOfUrl(tab?.url);
    if (tab?.id === undefined || !platform) return { onMeet: false, captions: 'unknown' };
    const query: StatusQueryMessage = { type: 'suflyor/status' };
    // No content script answers on a tab opened before the extension was installed or updated (or
    // before Zoom access was granted). In the Zoom web client only the frame with the call answers.
    const status = (await browser.tabs.sendMessage(tab.id, query).catch(() => null)) as AssistantStatus | null;
    return { onMeet: true, platform, captions: status?.captions ?? 'unknown', tabId: tab.id };
  },
  getToggleOverlayShortcut: queryToggleOverlayShortcut,
  openShortcutsPage: openChromeShortcutsPage,
  openOnboarding: openOnboardingPage,
};

export interface PopupAppProps {
  settingsStore?: SettingsStoreAdapter;
  connectionStore?: ConnectionStoreAdapter;
  usageStore?: UsageStoreAdapter;
  providerAdapter?: ProviderUiAdapter;
  docsBridge?: DocsUiBridge;
  viewStore?: PopupViewStoreAdapter;
  env?: PopupEnvAdapter;
  initialView?: PopupView;
}

export function PopupApp({
  settingsStore = defaultSettingsStore,
  connectionStore = defaultConnectionStore,
  usageStore = defaultUsageStore,
  providerAdapter,
  docsBridge = defaultDocsUiBridge,
  viewStore = defaultPopupViewStore,
  env = defaultPopupEnv,
  initialView = 'status',
}: PopupAppProps) {
  const [settings, setSettings] = useState<Settings>(() => getDefaultSettings());
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [usage, setUsage] = useState<ChatGptUsageSnapshot>(() => emptyUsageSnapshot());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [tabStatus, setTabStatus] = useState<PopupTabStatus>({ onMeet: false, captions: 'unknown' });
  const [toggleShortcut, setToggleShortcut] = useState<string | null>(null);
  const [view, setView] = useState<PopupView>(initialView);
  const [slideDirection, setSlideDirection] = useState<'left' | 'right' | null>(null);
  const [previewLanguage, setPreviewLanguage] = useState<Settings['language'] | null>(null);
  const [topicDraft, setTopicDraft] = useState<string | null>(null);
  const [editingTopic, setEditingTopic] = useState(false);
  const [savingTopic, setSavingTopic] = useState(false);
  const [consentBusy, setConsentBusy] = useState(false);
  const [openContextInSettings, setOpenContextInSettings] = useState(false);
  const [docSets, setDocSets] = useState<ContextSetRecord[]>([]);
  const [docActivation, setDocActivation] = useState<ContextActivationRecord | null>(null);
  const [pendingDocConfirmSetId, setPendingDocConfirmSetId] = useState<string | null>(null);
  const [docBusy, setDocBusy] = useState(false);
  const docActivationSeqRef = useRef(0);
  const [topicJustSaved, setTopicJustSaved] = useState(false);
  const [topicToastFading, setTopicToastFading] = useState(false);
  const topicInputRef = useRef<HTMLInputElement>(null);
  const savedFadeTimerRef = useRef<number | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const lastHeightRef = useRef<number | null>(null);
  const prevViewRef = useRef<PopupView>(initialView);
  const heightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (savedFadeTimerRef.current !== null) {
        window.clearTimeout(savedFadeTimerRef.current);
      }
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
      if (heightTimerRef.current !== null) {
        window.clearTimeout(heightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (editingTopic) {
      topicInputRef.current?.focus();
      topicInputRef.current?.select();
    }
  }, [editingTopic]);

  useDocumentMotion(settings.animations);
  useIdleMotionPause();

  useEffect(() => {
    let active = true;
    const apply = (raw: Settings) => {
      if (active) {
        const normalized = normalizeSettings(raw);
        setSettings(normalized);
        setSettingsLoaded(true);
        setPreviewLanguage(null);
      }
    };
    const applyUsage = (snapshot: ChatGptUsageSnapshot) => {
      if (active) {
        setUsage(snapshot);
        setNowMs(Date.now());
      }
    };
    void settingsStore.get().then(apply);
    const unsub = settingsStore.watch(apply);
    void usageStore.get().then(applyUsage);
    const unsubUsage = usageStore.watch(applyUsage);
    void viewStore.get().then((stored) => {
      if (active) {
        prevViewRef.current = stored;
        setSlideDirection(null);
        setView(stored);
      }
    });
    const unsubView = viewStore.watch((next) => {
      if (active) {
        if (next !== prevViewRef.current) {
          lastHeightRef.current = stageRef.current?.getBoundingClientRect().height ?? null;
          setSlideDirection(next === 'settings' ? 'right' : 'left');
        }
        setView(next);
      }
    });
    const fetchShortcut = env.getToggleOverlayShortcut ?? queryToggleOverlayShortcut;
    void fetchShortcut().then((shortcut) => {
      if (active) setToggleShortcut(shortcut);
    });
    return () => {
      active = false;
      unsub();
      unsubUsage();
      unsubView();
    };
  }, [settingsStore, usageStore, viewStore, env]);

  // Poll the Meet tab's captions state while Status is open.
  useEffect(() => {
    let active = true;
    let inFlight = false;
    const refresh = () => {
      if (!active || inFlight) return;
      inFlight = true;
      void env
        .getTabStatus()
        .then((next) => {
          if (!active) return;
          setTabStatus((prev) =>
            prev.onMeet === next.onMeet && prev.platform === next.platform && prev.captions === next.captions &&
            prev.tabId === next.tabId
              ? prev
              : next,
          );
        })
        .finally(() => {
          inFlight = false;
        });
    };

    refresh();
    if (view !== 'status') {
      return () => {
        active = false;
      };
    }

    const timer = window.setInterval(refresh, TAB_STATUS_POLL_MS);
    const onFocus = () => refresh();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [env, view]);

  // Re-render every 30s while a ChatGPT limit is shown, so it clears once the window resets.
  const hasChatGptLimit = settings.provider?.id === 'chatgpt' && Boolean(usage.rateLimit);
  useEffect(() => {
    if (!hasChatGptLimit) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, LIMIT_TICK_MS);
    return () => window.clearInterval(timer);
  }, [hasChatGptLimit]);

  // Animate the body height between Status and Settings.
  useLayoutEffect(() => {
    if (prevViewRef.current === view) return;
    prevViewRef.current = view;

    const stage = stageRef.current;
    const fromHeight = lastHeightRef.current;
    lastHeightRef.current = null;

    if (!stage || fromHeight === null || fromHeight <= 0 || prefersReducedMotion(stage)) {
      if (stage) {
        stage.style.transition = '';
        stage.style.height = '';
        stage.style.overflow = '';
      }
      return;
    }

    if (heightTimerRef.current !== null) {
      window.clearTimeout(heightTimerRef.current);
      heightTimerRef.current = null;
    }

    stage.style.transition = 'none';
    stage.style.height = 'auto';
    stage.style.overflow = '';
    const toHeight = stage.getBoundingClientRect().height;
    if (toHeight <= 0 || Math.abs(toHeight - fromHeight) < 1) {
      stage.style.transition = '';
      stage.style.height = '';
      return;
    }

    stage.style.height = `${fromHeight}px`;
    stage.style.overflow = 'hidden';
    // Reading offsetHeight commits the start height, so the transition has somewhere to start from.
    void stage.offsetHeight;
    stage.style.transition = 'height 240ms cubic-bezier(0.22, 1, 0.36, 1)';
    stage.style.height = `${toHeight}px`;

    const cleanup = () => {
      if (heightTimerRef.current !== null) {
        window.clearTimeout(heightTimerRef.current);
        heightTimerRef.current = null;
      }
      stage.removeEventListener('transitionend', onEnd);
      stage.style.transition = '';
      stage.style.height = '';
      stage.style.overflow = '';
    };
    const onEnd = (event: TransitionEvent) => {
      if (event.target === stage && event.propertyName === 'height') {
        cleanup();
      }
    };
    stage.addEventListener('transitionend', onEnd);
    heightTimerRef.current = window.setTimeout(cleanup, 300);

    return cleanup;
  }, [view]);

  const clearSavedNotice = () => {
    if (savedFadeTimerRef.current !== null) {
      window.clearTimeout(savedFadeTimerRef.current);
      savedFadeTimerRef.current = null;
    }
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }
    setTopicToastFading(false);
    setTopicJustSaved(false);
  };

  const triggerSavedNotice = () => {
    clearSavedNotice();
    setTopicJustSaved(true);
    if (!prefersReducedMotion(stageRef.current)) {
      savedFadeTimerRef.current = window.setTimeout(() => {
        setTopicToastFading(true);
        savedFadeTimerRef.current = null;
      }, 1760);
    }
    savedTimerRef.current = window.setTimeout(() => {
      setTopicJustSaved(false);
      setTopicToastFading(false);
      savedTimerRef.current = null;
    }, 2000);
  };

  // Refresh local context document sets and session activation when Status is shown.
  useEffect(() => {
    if (view !== 'status') return;
    let active = true;
    // Subscribe BEFORE fetching so a live watch event can never be clobbered by a slow initial read.
    const unwatch = docsBridge.watchActivation?.((next) => {
      if (!active) return;
      docActivationSeqRef.current += 1;
      setDocActivation(next);
    });
    const loadDocs = () => {
      const reqSeq = docActivationSeqRef.current;
      void docsBridge.listSets().then((loadedSets) => {
        if (active) setDocSets(loadedSets);
      });
      void docsBridge.getActivation().then((act) => {
        if (active && docActivationSeqRef.current === reqSeq) {
          setDocActivation(act.activation);
        }
      });
    };
    loadDocs();
    window.addEventListener('focus', loadDocs);
    return () => {
      active = false;
      window.removeEventListener('focus', loadDocs);
      unwatch?.();
    };
  }, [docsBridge, view, settings.provider?.id, settings.provider?.savedAt]);

  const switchView = (next: PopupView, expandContext = false) => {
    if (next !== view) {
      lastHeightRef.current = stageRef.current?.getBoundingClientRect().height ?? null;
      setSlideDirection(next === 'settings' ? 'right' : 'left');
    }
    setOpenContextInSettings(next === 'settings' && expandContext);
    setView(next);
    setTopicDraft(null);
    setEditingTopic(false);
    clearSavedNotice();
    void viewStore.set(next);
  };

  const handleStatusContextSelect = async (nextSetId: string) => {
    if (docBusy) return;
    setDocBusy(true);
    setPendingDocConfirmSetId(null);
    try {
      if (!nextSetId) {
        await docsBridge.deactivateSet();
        docActivationSeqRef.current += 1;
        setDocActivation(null);
        return;
      }
      const res = await docsBridge.activateSet(nextSetId);
      if (res.ok) {
        docActivationSeqRef.current += 1;
        setDocActivation(res.record);
      } else if (res.reason === 'needs-confirm') {
        setPendingDocConfirmSetId(nextSetId);
      }
    } finally {
      setDocBusy(false);
    }
  };

  const handleStatusContextConfirm = async (setId: string) => {
    if (docBusy || !settings.provider) return;
    setDocBusy(true);
    try {
      const res = await docsBridge.activateSet(setId, connectionIdentity(settings.provider));
      if (res.ok) {
        docActivationSeqRef.current += 1;
        setDocActivation(res.record);
        setPendingDocConfirmSetId(null);
      } else if (res.reason === 'needs-confirm') {
        setPendingDocConfirmSetId(setId);
      }
    } finally {
      setDocBusy(false);
    }
  };

  const handleStatusContextPauseToggle = async () => {
    if (!docActivation || docBusy) return;
    if (docActivation.needsConfirm) {
      setPendingDocConfirmSetId(docActivation.setId);
      return;
    }
    setDocBusy(true);
    try {
      const updated = await docsBridge.setEnabled(!docActivation.enabled);
      docActivationSeqRef.current += 1;
      setDocActivation(updated);
    } finally {
      setDocBusy(false);
    }
  };

  const savedTopic = settings.meetingTopic.trim();
  const showTopicChip = savedTopic.length > 0 && !editingTopic;
  const topicInputValue = topicDraft ?? savedTopic;
  const isTopicDirty = topicInputValue.trim() !== savedTopic;

  const handleSaveTopic = async () => {
    const trimmed = topicInputValue.trim();
    if (trimmed === savedTopic || savingTopic) return;
    setSavingTopic(true);
    try {
      const updated = await settingsStore.update({ meetingTopic: trimmed });
      setSettings(normalizeSettings(updated));
      setTopicDraft(null);
      setEditingTopic(false);
      triggerSavedNotice();
    } finally {
      setSavingTopic(false);
    }
  };

  const handleRevertTopic = () => {
    setTopicDraft(null);
    setEditingTopic(false);
  };

  const handleEditTopic = () => {
    clearSavedNotice();
    setTopicDraft(savedTopic);
    setEditingTopic(true);
  };

  const handleClearTopic = async () => {
    if (savingTopic) return;
    clearSavedNotice();
    setSavingTopic(true);
    try {
      const updated = await settingsStore.update({ meetingTopic: '' });
      setSettings(normalizeSettings(updated));
      setTopicDraft(null);
      setEditingTopic(false);
    } finally {
      setSavingTopic(false);
    }
  };

  const strings = getStrings(previewLanguage ?? settings.language, settings.platform);
  const docsStrings = getDocsStrings(previewLanguage ?? settings.language);
  // A tab of the other platform counts as no call tab: Studios stays idle there.
  const onCallTab = tabStatus.onMeet && (tabStatus.platform ?? 'meet') === settings.platform;
  const captionsMeta = getCaptionsMeta(tabStatus.captions, strings);
  const isChatGpt = settings.provider?.id === 'chatgpt';
  const providerName = settings.provider ? getProviderDisplayName(settings.provider.id) : null;
  const providerModelLabel = settings.provider
    ? formatModelDisplayName(settings.provider.model, settings.provider.cachedModels?.models)
    : null;

  const todayTokens = usage.today.inputTokens + usage.today.outputTokens;
  const todaySummary = formatUsageSummary(usage.today.answers, todayTokens, strings);
  const callTotals =
    onCallTab && tabStatus.tabId !== undefined ? usage.byTab[String(tabStatus.tabId)] : undefined;
  const callSummary =
    callTotals && callTotals.answers > 0
      ? formatUsageSummary(callTotals.answers, callTotals.inputTokens + callTotals.outputTokens, strings)
      : null;
  const limitDisplay = getChatGptLimitDisplay(usage.rateLimit, nowMs);

  const hasProvider = Boolean(settings.provider);
  const activeGate = settingsGate(settings);
  const needsConsent = settingsLoaded && activeGate === 'consent-required' && settings.provider !== null;
  const showFinishSetup = settingsLoaded && !settings.onboardingDone;
  const showConnectProvider = settingsLoaded && !showFinishSetup && !hasProvider;
  const popupMascotMood: CatMood =
    onCallTab && tabStatus.captions === 'on' && activeGate === 'active' ? 'listening' : 'sleeping';

  const handleAllowConsent = async () => {
    if (!settings.provider || consentBusy) return;
    setConsentBusy(true);
    try {
      const updated = normalizeSettings(await connectionStore.grantConsent(settings.provider.id));
      setSettings(updated);
    } finally {
      setConsentBusy(false);
    }
  };

  const popupMascotHeadline = !hasProvider
    ? strings.mascot.popupNeedProvider
    : needsConsent
      ? strings.consent.mascotWaiting
      : !onCallTab
      ? strings.mascot.popupIdle
      : tabStatus.captions === 'off'
        ? strings.mascot.popupNeedCaptions
        : tabStatus.captions === 'on'
          ? strings.mascot.popupReady
          : strings.mascot.popupIdle;

  return (
    <div
      data-sf-surface="true"
      data-sf-popup-view={view}
      data-sf-motion={settings.animations ? undefined : 'off'}
      style={{ color: 'var(--sf-text)' }}
      // Fixed pixel width (never vw): Chrome sizes toolbar action popups to content from a tiny initial viewport.
      className="sf-popup-backdrop flex max-h-[600px] w-[400px] flex-col font-sans"
    >
      <header
        style={{ borderColor: 'var(--sf-border-subtle)', backgroundColor: 'var(--sf-page-bg)' }}
        className="sticky top-0 z-20 flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-2.5"
      >
        <div className="flex min-w-0 items-center gap-2">
          <CatMascot
            mood={popupMascotMood}
            variant="badge"
            size={24}
            interactive
            label={strings.mascot.petAction}
          />
          <span className="sf-gradient-text text-[15px] font-bold tracking-[-0.02em]">
            {strings.brand}
          </span>
        </div>
        <div onPointerEnter={() => void loadSettingsView()} onFocus={() => void loadSettingsView()}>
          <SegmentedControl
            label={strings.popup.viewSwitchLabel}
            value={view}
            options={[
              { value: 'status', label: strings.popup.tabStatus },
              { value: 'settings', label: strings.popup.tabSettings },
            ]}
            onChange={switchView}
          />
        </div>
      </header>

      <div ref={stageRef} data-sf-popup-stage="true" className="flex min-h-0 min-w-0 flex-auto flex-col">
        <div
          key={view}
          data-sf-popup-panel={view}
          data-sf-slide={slideDirection ?? undefined}
          className={`flex min-h-0 min-w-0 flex-1 flex-col ${
            slideDirection === 'right'
              ? 'sf-view-slide-right'
              : slideDirection === 'left'
                ? 'sf-view-slide-left'
                : ''
          }`}
        >
          {view === 'status' ? (
            <>
              <div
                data-sf-status-scroll="true"
                className="sf-scroll sf-enter flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5"
              >
            <div
              style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' }}
              className="sf-hero-card flex shrink-0 flex-col gap-2.5 rounded-xl border p-3 text-[12.5px]"
            >
              <div className="flex items-center gap-3">
                <CatMascot
                  mood={popupMascotMood}
                  size={60}
                  interactive
                  label={strings.mascot.petAction}
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="text-[13px] font-semibold leading-snug text-[var(--sf-text-strong)]">
                    {popupMascotHeadline}
                  </p>
                  <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--sf-text-muted)]">
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: onCallTab ? 'var(--sf-ok)' : 'var(--sf-text-faint)' }}
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                    />
                    {onCallTab ? (
                      <span className="truncate">{strings.popup.onMeet}</span>
                    ) : (
                      <a
                        href={MEETING_HOME_URLS[settings.platform]}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-sf-open-meet="true"
                        style={{ color: 'var(--sf-accent)' }}
                        className="inline-flex min-w-0 items-center gap-1 font-medium underline-offset-2 hover:underline"
                      >
                        <span className="truncate">{strings.popup.notOnMeet}</span>
                        <ExternalLinkIcon />
                      </a>
                    )}
                  </div>
                </div>
              </div>
              <div
                style={{ borderColor: 'var(--sf-border-subtle)' }}
                className="flex flex-col gap-1.5 border-t pt-2"
              >
                {onCallTab && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--sf-text-muted)]">{strings.popup.captionsLabel}</span>
                    <StatusIndicator label={captionsMeta.label} tone={captionsMeta.tone} />
                  </div>
                )}
                <div className="flex items-baseline justify-between gap-2">
                  <span className="shrink-0 leading-snug text-[var(--sf-text-muted)]">
                    {strings.popup.providerLabel}
                  </span>
                  {providerName && providerModelLabel ? (
                    <ProviderModelLabel provider={providerName} model={providerModelLabel} />
                  ) : (
                    <StatusIndicator label={strings.popup.notConfigured} tone="warn" />
                  )}
                </div>
              </div>
              {showFinishSetup && (
                <button
                  type="button"
                  data-sf-finish-onboarding="true"
                  onClick={() => void (env.openOnboarding ?? openOnboardingPage)()}
                  className="sf-btn-primary flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-medium"
                >
                  <SparkIcon />
                  <span>{strings.popup.finishSetup}</span>
                </button>
              )}
              {showConnectProvider && (
                <button
                  type="button"
                  data-sf-connect-provider="true"
                  onClick={() => switchView('settings')}
                  className="sf-btn-accent flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-medium"
                >
                  <SettingsIcon />
                  <span>{strings.popup.connectProvider}</span>
                </button>
              )}
            </div>

            {needsConsent && settings.provider && (
              <ConsentCard
                variant="compact"
                config={settings.provider}
                strings={strings}
                busy={consentBusy}
                onAllow={() => void handleAllowConsent()}
              />
            )}

            {isChatGpt && (
              <div
                data-sf-chatgpt-usage="true"
                style={{
                  backgroundColor: 'var(--sf-surface)',
                  backgroundImage: 'var(--sf-surface-elevated)',
                  borderColor: 'var(--sf-border)',
                  boxShadow: 'var(--sf-card-shadow)',
                }}
                className="flex flex-col gap-2 rounded-xl border p-3 text-[12.5px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--sf-text-muted)]">{strings.usage.todayLabel}</span>
                  <span className="font-medium tabular-nums text-[var(--sf-text-strong)]">{todaySummary}</span>
                </div>
                {callSummary && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--sf-text-muted)]">{strings.usage.thisCallLabel}</span>
                    <span className="font-medium tabular-nums text-[var(--sf-text-strong)]">{callSummary}</span>
                  </div>
                )}
                {limitDisplay && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--sf-text-muted)]">{strings.usage.remainingLabel}</span>
                    <span
                      style={{ color: limitDisplay.lowWarning ? 'var(--sf-warn)' : 'var(--sf-text-strong)' }}
                      className="font-medium tabular-nums"
                    >
                      {limitDisplay.remainingPercent}%
                      {limitDisplay.resetRemainingMs > 0
                        ? ` · ${strings.usage.formatDuration(limitDisplay.resetRemainingMs)}`
                        : ''}
                    </span>
                  </div>
                )}
                <div className="pt-0.5">
                  <ChatGptLimitsButton label={strings.usage.viewLimitsButton} fullWidth />
                </div>
              </div>
            )}

            <div className="flex flex-col">
              <Toggle
                label={strings.popup.overlayVisibleLabel}
                checked={!settings.overlay.hidden}
                onChange={(visible) => {
                  setSettings((prev) => ({ ...prev, overlay: { ...prev.overlay, hidden: !visible } }));
                  void settingsStore.update({ overlay: { hidden: !visible } });
                }}
              />
              <Collapsible open={settings.overlay.hidden && toggleShortcut !== null} animate={settingsLoaded}>
                <div
                  data-sf-overlay-shortcut-note="true"
                  className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-1.5 text-[11px] leading-snug text-[var(--sf-text-muted)]"
                >
                  <span>{strings.popup.overlayHiddenPrefix} ·</span>
                  {toggleShortcut ? (
                    <kbd
                      style={{
                        backgroundColor: 'var(--sf-bg-subtle)',
                        borderColor: 'var(--sf-border)',
                      }}
                      className="rounded border px-1 py-px font-mono text-[10.5px] font-medium text-[var(--sf-text-strong)]"
                    >
                      {toggleShortcut}
                    </kbd>
                  ) : (
                    <>
                      <span>{strings.popup.shortcutUnassigned}</span>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => void (env.openShortcutsPage ?? openChromeShortcutsPage)()}
                        style={{ color: 'var(--sf-accent)' }}
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {strings.popup.shortcutConfigure}
                      </button>
                    </>
                  )}
                </div>
              </Collapsible>
            </div>

            <Toggle
              label={strings.popup.autoAnswerLabel}
              checked={settings.autoAnswer}
              onChange={(autoAnswer) => {
                setSettings((prev) => ({ ...prev, autoAnswer }));
                void settingsStore.update({ autoAnswer });
              }}
            />

            <div className="flex flex-col gap-1.5">
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={showTopicChip ? undefined : 'sf-popup-topic'}
                    className="text-[12px] font-medium text-[var(--sf-text-strong)]"
                  >
                    {strings.popup.topicLabel}
                  </label>
                  {topicJustSaved && (
                    <SaveStatusToast
                      tone="saved"
                      message={strings.popup.topicSaved}
                      fadingOut={topicToastFading}
                    />
                  )}
                </div>
                <p className="text-[11px] leading-snug text-[var(--sf-text-muted)]">
                  {strings.popup.topicHint}
                </p>
              </div>
              {showTopicChip ? (
                <TopicChip
                  topic={savedTopic}
                  editLabel={strings.popup.topicEdit}
                  clearLabel={strings.popup.topicClear}
                  disabled={savingTopic}
                  onEdit={handleEditTopic}
                  onClear={() => void handleClearTopic()}
                />
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    ref={topicInputRef}
                    id="sf-popup-topic"
                    type="text"
                    maxLength={200}
                    value={topicInputValue}
                    placeholder={strings.popup.topicPlaceholder}
                    onChange={(e) => setTopicDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSaveTopic();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        handleRevertTopic();
                      }
                    }}
                    style={FIELD_STYLE}
                    className="sf-field-focus h-8 min-w-0 flex-1 rounded-lg border px-2.5 text-[12.5px] text-[var(--sf-text-strong)] focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={strings.popup.topicSave}
                    title={strings.popup.topicSave}
                    disabled={!isTopicDirty || savingTopic}
                    onClick={() => void handleSaveTopic()}
                    style={
                      isTopicDirty && !savingTopic
                        ? undefined
                        : {
                            backgroundColor: 'var(--sf-bg-subtle)',
                            borderColor: 'var(--sf-border)',
                            color: 'var(--sf-text-faint)',
                          }
                    }
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors disabled:cursor-not-allowed ${
                      isTopicDirty && !savingTopic ? 'sf-btn-primary border-transparent cursor-pointer' : ''
                    }`}
                  >
                    <CheckIcon />
                  </button>
                </div>
              )}
            </div>

            {/* Context documents quick switcher */}
            <div data-sf-status-context="true" className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-[var(--sf-text-strong)]">
                    <FileTextIcon size={12} className="shrink-0 text-[var(--sf-text-muted)]" />
                    <span className="truncate">{docsStrings.sectionTitle}</span>
                  </span>
                  {docSets.length > 0 && (() => {
                    const needsConfirm = Boolean(pendingDocConfirmSetId || docActivation?.needsConfirm);
                    const isActive = Boolean(docActivation && !needsConfirm && docActivation.enabled);
                    const isPaused = Boolean(docActivation && !needsConfirm && !docActivation.enabled);
                    const state = needsConfirm
                      ? 'needs-confirm'
                      : isActive
                        ? 'active'
                        : isPaused
                          ? 'paused'
                          : 'off';
                    const dotColor = needsConfirm || isPaused
                      ? 'var(--sf-warn)'
                      : isActive
                        ? 'var(--sf-ok)'
                        : 'var(--sf-text-faint)';
                    const label = needsConfirm
                      ? docsStrings.statusNeedsConfirm
                      : isActive
                        ? docsStrings.statusActive
                        : isPaused
                          ? docsStrings.statusPaused
                          : docsStrings.offOption;
                    return (
                      <span
                        data-sf-status-context-state={state}
                        style={{
                          backgroundColor: 'var(--sf-bg-subtle)',
                          borderColor: needsConfirm ? 'var(--sf-warn)' : 'var(--sf-border-subtle)',
                          color: needsConfirm
                            ? 'var(--sf-warn)'
                            : isActive
                              ? 'var(--sf-text-strong)'
                              : 'var(--sf-text-muted)',
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10.5px] font-medium"
                      >
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: dotColor }}
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                        />
                        <span>{label}</span>
                      </span>
                    );
                  })()}
                </div>
                <button
                  type="button"
                  data-sf-status-context-manage="true"
                  onClick={() => switchView('settings', true)}
                  style={{ color: 'var(--sf-accent)' }}
                  className="shrink-0 cursor-pointer text-[11.5px] font-medium underline-offset-2 hover:underline"
                >
                  {docSets.length > 0 ? docsStrings.manageButton : docsStrings.addButton}
                </button>
              </div>
              {docSets.length === 0 ? (
                <div
                  style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border-subtle)' }}
                  className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-[12px] text-[var(--sf-text-muted)]"
                >
                  <span className="truncate">{docsStrings.noneLabel}</span>
                  <span className="shrink-0 text-[11px] text-[var(--sf-text-faint)]">{docsStrings.policyNote}</span>
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label={docsStrings.sectionTitle}
                      data-sf-status-context-select="true"
                      disabled={docBusy || activeGate !== 'active'}
                      value={pendingDocConfirmSetId ?? docActivation?.setId ?? ''}
                      onChange={(e) => void handleStatusContextSelect(e.target.value)}
                      style={FIELD_STYLE}
                      className="sf-field-focus h-8 min-w-0 flex-1 rounded-lg border px-2 text-[12px] font-medium text-[var(--sf-text-strong)] focus:outline-none disabled:opacity-60"
                    >
                      <option value="">{docsStrings.offOption}</option>
                      {docSets.map((set) => (
                        <option key={set.id} value={set.id}>
                          {set.name}
                        </option>
                      ))}
                    </select>
                    {docActivation && !docActivation.needsConfirm && !pendingDocConfirmSetId && (
                      <button
                        type="button"
                        data-sf-status-context-pause="true"
                        disabled={docBusy}
                        onClick={() => void handleStatusContextPauseToggle()}
                        style={{
                          backgroundColor: docActivation.enabled ? 'var(--sf-bg-subtle)' : 'var(--sf-surface)',
                          borderColor: docActivation.enabled ? 'var(--sf-border)' : 'var(--sf-accent)',
                          color: 'var(--sf-text-strong)',
                        }}
                        className="h-8 shrink-0 cursor-pointer rounded-lg border px-2.5 text-[11.5px] font-medium"
                      >
                        {docActivation.enabled ? docsStrings.pauseButton : docsStrings.resumeButton}
                      </button>
                    )}
                  </div>
                  {(pendingDocConfirmSetId || docActivation?.needsConfirm) && settings.provider && activeGate === 'active' && (
                    <div
                      ref={revealContextConfirmation}
                      data-sf-status-context-confirm="true"
                      style={{
                        backgroundColor: 'var(--sf-surface)',
                        borderColor: docActivation?.needsConfirm ? 'var(--sf-warn)' : 'var(--sf-accent)',
                      }}
                      className="flex flex-col gap-2 rounded-lg border p-2.5 text-[11.5px]"
                    >
                      {docActivation?.needsConfirm && (
                        <p className="font-medium leading-snug" style={{ color: 'var(--sf-warn)' }}>
                          {docsStrings.pausedSwitchedHint}
                        </p>
                      )}
                      <p className="leading-snug text-[var(--sf-text-strong)]">
                        {formatConfirmMessage(settings.provider, docsStrings)}
                      </p>
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          data-sf-status-context-confirm-cancel="true"
                          onClick={() => {
                            setPendingDocConfirmSetId(null);
                            if (docActivation?.needsConfirm) void handleStatusContextSelect('');
                          }}
                          style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
                          className="h-7 cursor-pointer rounded-md border px-2 text-[11px] text-[var(--sf-text-muted)]"
                        >
                          {docsStrings.keepOffButton}
                        </button>
                        <button
                          type="button"
                          data-sf-status-context-confirm-accept="true"
                          disabled={docBusy}
                          onClick={() =>
                            void handleStatusContextConfirm(pendingDocConfirmSetId ?? docActivation!.setId)
                          }
                          className="sf-btn-primary h-7 cursor-pointer rounded-md px-2.5 text-[11px] font-medium"
                        >
                          {docActivation?.needsConfirm ? docsStrings.confirmResumeButton : docsStrings.confirmButton}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

              <StatusDecorativeFooter awake={popupMascotMood === 'listening'} />
            </>
          ) : (
            <Suspense
              fallback={
                <div
                  data-sf-settings-loading="true"
                  className="flex min-h-[360px] flex-1 flex-col gap-3 p-3.5"
                  aria-busy="true"
                >
                  <div
                    style={{ backgroundColor: 'var(--sf-bg-subtle)' }}
                    className="sf-pulse h-24 rounded-xl"
                  />
                  <div
                    style={{ backgroundColor: 'var(--sf-bg-subtle)' }}
                    className="sf-pulse h-14 rounded-xl"
                  />
                  <div
                    style={{ backgroundColor: 'var(--sf-bg-subtle)' }}
                    className="sf-pulse h-12 rounded-xl"
                  />
                </div>
              }
            >
              <LazySettingsView
                initialSettings={settingsLoaded ? settings : undefined}
                initialUsage={settingsLoaded ? usage : undefined}
                settingsStore={settingsStore}
                connectionStore={connectionStore}
                usageStore={usageStore}
                providerAdapter={providerAdapter}
                docsBridge={docsBridge}
                initialContextOpen={openContextInSettings}
                onLanguageChange={(language) => setPreviewLanguage(language)}
                onAnimationsChange={(animations) => setSettings((prev) => ({ ...prev, animations }))}
              />
            </Suspense>
          )}
        </div>
      </div>
    </div>
  );
}

function getCaptionsMeta(captions: CaptionsStatus, strings: ReturnType<typeof getStrings>): { label: string; tone: StatusTone } {
  if (captions === 'on') return { label: strings.popup.captionsOn, tone: 'ok' };
  if (captions === 'off') return { label: strings.popup.captionsOff, tone: 'warn' };
  return { label: strings.popup.captionsUnknown, tone: 'muted' };
}
