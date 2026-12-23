import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { consentState } from '@/src/core/consent';
import type { ModelInfo, ProviderError, ProviderId, Settings, SettingsEdit, SettingsPatch } from '@/src/core/contracts';
import {
  CHATGPT_RUNTIME_ORIGINS,
  type ChatGptAccountInfo,
} from '@/src/providers/chatgpt-auth';
import type { ChatGptUsageSnapshot } from '@/src/providers/chatgpt-usage';
import type { GeminiQuotaSnapshot } from '@/src/providers/gemini-fallback';
import { asProviderFailure, HOST_PERMISSION_MISSING } from '@/src/providers/errors';
import { ChevronIcon } from '@/src/ui/components/icons';
import { CatMascot } from '@/src/ui/components/CatMascot';
import { ConsentCard } from '@/src/ui/components/ConsentCard';
import {
  FontSizeStepper,
  OpacitySlider,
  opacityToTransparencyPercent,
} from '@/src/ui/components/DisplayControls';
import { PlatformPicker, type PlatformAccessAdapter } from '@/src/ui/components/PlatformPicker';
import { SaveStatusToast } from '@/src/ui/components/SaveStatusToast';
import { TopicChip } from '@/src/ui/components/TopicChip';
import {
  Collapsible,
  FIELD_CLASS,
  FIELD_STYLE,
  SegmentedControl,
  Toggle,
  prefersReducedMotion,
} from '@/src/ui/components/primitives';
import { supportsThink } from '@/src/providers/latency-profile';
import { AnswerModeControl } from '@/src/ui/components/AnswerModeControl';
import { formatProviderError, getStrings } from '@/src/ui/i18n';
import { getDocsStrings } from '@/src/ui/i18n/docs';
import { ANSWER_MODE } from '@/src/ui/i18n/overlay';
import {
  OVERLAY_MAX_FONT_SIZE,
  OVERLAY_MAX_OPACITY,
  OVERLAY_MIN_FONT_SIZE,
  OVERLAY_MIN_OPACITY,
  clampNumber,
} from '@/src/ui/overlay/state';
import {
  defaultProviderAdapter,
  getProviderPreset,
  PROVIDER_CHECK_TIMEOUT_MS,
  resolveProviderBaseUrl,
  type ProviderUiAdapter,
} from '@/src/ui/provider-adapter';
import { mapChatGptAuthError, useProviderConnect } from '@/src/ui/use-provider-connect';
import {
  applySettingsPatch,
  defaultConnectionStore,
  defaultSettingsStore,
  onPageHidden,
  getDefaultSettings,
  listConnections,
  normalizeSettings,
  type ConnectionStoreAdapter,
  type SettingsStoreAdapter,
} from '@/src/ui/settings-store';
import {
  defaultUsageStore,
  emptyUsageSnapshot,
  type UsageStoreAdapter,
} from '@/src/ui/usage-store';
import {
  AddConnectionSection,
  type AddConnectionDraft,
} from './AddConnectionSection';
import { ConnectionCard, DeleteConnectionDialog } from './ConnectionCard';
import { ContextDocumentsSection, formatContextSummary } from './ContextDocumentsSection';
import { defaultDocsUiBridge, type DocsUiBridge } from './docs-bridge';
import { ReportProblem } from './ReportProblem';
import {
  defaultGeminiQuotaStore,
  emptyGeminiQuotaSnapshot,
  type GeminiQuotaStoreAdapter,
} from './gemini-quota-store';
import type { CheckState, SaveState } from './state';

export interface SettingsViewProps {
  initialSettings?: Settings;
  initialUsage?: ChatGptUsageSnapshot;
  settingsStore?: SettingsStoreAdapter;
  connectionStore?: ConnectionStoreAdapter;
  providerAdapter?: ProviderUiAdapter;
  usageStore?: UsageStoreAdapter;
  geminiQuotaStore?: GeminiQuotaStoreAdapter;
  platformAccess?: PlatformAccessAdapter;
  docsBridge?: DocsUiBridge;
  initialContextOpen?: boolean;
  onLanguageChange?: (language: Settings['language']) => void;
  onAnimationsChange?: (animations: boolean) => void;
}

function AccordionSection({
  title,
  sectionRef,
  summary,
  open,
  onToggle,
  children,
}: {
  title: string;
  sectionRef?: React.Ref<HTMLElement>;
  summary?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section
      ref={sectionRef}
      style={{
        backgroundColor: 'var(--sf-surface)',
        backgroundImage: 'var(--sf-surface-elevated)',
        borderColor: 'var(--sf-border-subtle)',
        boxShadow: 'var(--sf-card-shadow)',
      }}
      className="sf-enter min-w-0 shrink-0 overflow-hidden rounded-xl border"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        style={{ borderColor: open ? 'var(--sf-border-subtle)' : 'transparent' }}
        className="sf-accordion-trigger flex w-full cursor-pointer items-center justify-between gap-2 border-b px-3.5 py-2.5 text-left transition-[border-color,background-color] duration-200 hover:bg-[var(--sf-bg-subtle)]"
      >
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 text-[12px] font-semibold uppercase tracking-wide text-[var(--sf-text-muted)]">
            {title}
          </span>
          {summary && (
            <span
              aria-hidden={open || undefined}
              className={`sf-accordion-summary truncate text-[11.5px] text-[var(--sf-text-faint)] transition-opacity duration-200 ${
                open ? 'pointer-events-none opacity-0' : 'opacity-100'
              }`}
            >
              {summary}
            </span>
          )}
        </div>
        <span className="shrink-0 text-[var(--sf-text-muted)]">
          <ChevronIcon open={open} />
        </span>
      </button>
      <Collapsible open={open}>{children}</Collapsible>
    </section>
  );
}

const INITIAL_ADD_FORM: AddConnectionDraft = {
  providerId: 'gemini',
  apiKey: '',
  baseUrl: '',
};

const TOPIC_DEBOUNCE_MS = 450;
const OPACITY_DEBOUNCE_MS = 250;
const LIMIT_TICK_MS = 30_000;

/** A settings change made here, applied on top of whatever the store holds until its save lands. */
type PendingEdit = (settings: Settings) => Settings;

function withPendingEdits(settings: Settings, edits: ReadonlyMap<number, PendingEdit>): Settings {
  let result = settings;
  for (const edit of edits.values()) result = edit(result);
  return result;
}

export function SettingsView({
  initialSettings,
  initialUsage,
  settingsStore = defaultSettingsStore,
  connectionStore = defaultConnectionStore,
  providerAdapter = defaultProviderAdapter,
  usageStore = defaultUsageStore,
  geminiQuotaStore = defaultGeminiQuotaStore,
  platformAccess,
  docsBridge,
  initialContextOpen = false,
  onLanguageChange,
  onAnimationsChange,
}: SettingsViewProps) {
  const [baseSettings, setBaseSettings] = useState<Settings>(() =>
    initialSettings ? normalizeSettings(initialSettings) : getDefaultSettings(),
  );
  const [hydrated, setHydrated] = useState(Boolean(initialSettings));
  const [modelsByProvider, setModelsByProvider] = useState<Partial<Record<ProviderId, ModelInfo[]>>>({});
  const [loadingModelsByProvider, setLoadingModelsByProvider] = useState<Partial<Record<ProviderId, boolean>>>({});
  const [modelsErrorByProvider, setModelsErrorByProvider] = useState<Partial<Record<ProviderId, ProviderError | null>>>({});

  const [addOpen, setAddOpen] = useState(() =>
    initialSettings ? listConnections(normalizeSettings(initialSettings)).length === 0 : false,
  );
  const [addForm, setAddForm] = useState<AddConnectionDraft>(INITIAL_ADD_FORM);
  const [addCheckState, setAddCheckState] = useState<CheckState>({ kind: 'idle' });
  const [addPermissionDenied, setAddPermissionDenied] = useState(false);

  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveToastFading, setSaveToastFading] = useState(false);
  const [saveToastKey, setSaveToastKey] = useState(0);
  const [topicDraft, setTopicDraft] = useState<string | null>(null);
  const [opacityDraft, setOpacityDraft] = useState<number | null>(null);
  const [editingTopic, setEditingTopic] = useState(false);
  const contextSectionRef = useRef<HTMLElement>(null);
  const [contextOpen, setContextOpen] = useState(initialContextOpen);
  const [contextSummary, setContextSummary] = useState<string>('');
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);

  useEffect(() => {
    if (initialContextOpen) setContextOpen(true);
  }, [initialContextOpen]);

  // Add and Manage in Status open this section below the connection cards.
  useEffect(() => {
    if (initialContextOpen && hydrated) contextSectionRef.current?.scrollIntoView({ block: 'start' });
  }, [initialContextOpen, hydrated]);

  // Preload compact summary even while the Context documents accordion starts collapsed.
  useEffect(() => {
    let active = true;
    const bridge = docsBridge ?? defaultDocsUiBridge;
    const copy = getDocsStrings(baseSettings.language);
    void Promise.all([bridge.listSets(), bridge.getActivation()])
      .then(([loadedSets, { activation }]) => {
        if (active) setContextSummary(formatContextSummary(activation, loadedSets.length, copy));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [docsBridge, baseSettings.language, baseSettings.provider?.id, baseSettings.provider?.savedAt]);
  const topicInputRef = useRef<HTMLInputElement>(null);
  const saveFadeTimerRef = useRef<number | null>(null);
  const saveClearTimerRef = useRef<number | null>(null);
  const topicDebounceRef = useRef<number | null>(null);
  const pendingTopicRef = useRef<Extract<SettingsEdit, { field: 'meetingTopic' }> | null>(null);
  const opacityDebounceRef = useRef<number | null>(null);
  const pendingOpacityRef = useRef<Extract<SettingsEdit, { field: 'opacity' }> | null>(null);
  const mountedRef = useRef(true);
  const onAnimationsChangeRef = useRef(onAnimationsChange);
  useEffect(() => {
    onAnimationsChangeRef.current = onAnimationsChange;
  }, [onAnimationsChange]);

  const clearSaveToastTimers = useCallback(() => {
    if (saveFadeTimerRef.current !== null) {
      window.clearTimeout(saveFadeTimerRef.current);
      saveFadeTimerRef.current = null;
    }
    if (saveClearTimerRef.current !== null) {
      window.clearTimeout(saveClearTimerRef.current);
      saveClearTimerRef.current = null;
    }
  }, []);

  const showSavedToast = useCallback(() => {
    if (!mountedRef.current) return;
    clearSaveToastTimers();
    setSaveToastFading(false);
    setSaveState('saved');
    setSaveToastKey((k) => k + 1);

    if (prefersReducedMotion()) {
      saveClearTimerRef.current = window.setTimeout(() => {
        setSaveState('idle');
        saveClearTimerRef.current = null;
      }, 2000);
    } else {
      saveFadeTimerRef.current = window.setTimeout(() => {
        setSaveToastFading(true);
        saveFadeTimerRef.current = null;
      }, 1800);
      saveClearTimerRef.current = window.setTimeout(() => {
        setSaveState('idle');
        setSaveToastFading(false);
        saveClearTimerRef.current = null;
      }, 2060);
    }
  }, [clearSaveToastTimers]);

  const showSaveErrorToast = useCallback(() => {
    if (!mountedRef.current) return;
    clearSaveToastTimers();
    setSaveState('error');
    setSaveToastFading(false);
    setSaveToastKey((k) => k + 1);
  }, [clearSaveToastTimers]);

  // Edits whose save has not landed yet. Every stored state shown (a save result or a storage change) gets
  // them laid on top, so the first of two quick changes cannot briefly undo the second.
  const pendingEditsRef = useRef(new Map<number, PendingEdit>());
  const nextEditIdRef = useRef(0);

  // Overlay patches carry only the fields that change; the store merges them atomically, so saves can
  // run at once and a Meet drag landing in between is never reverted.
  const persistPatch = useCallback(
    async (patch: SettingsPatch) => {
      const edit: PendingEdit = (settings) => applySettingsPatch(settings, patch);
      const editId = nextEditIdRef.current++;
      pendingEditsRef.current.set(editId, edit);
      setBaseSettings(edit);
      if (patch.language) onLanguageChange?.(patch.language);
      if (typeof patch.animations === 'boolean') onAnimationsChangeRef.current?.(patch.animations);
      let updated: Settings;
      try {
        updated = normalizeSettings(await settingsStore.update(patch));
      } catch {
        showSaveErrorToast();
        return;
      } finally {
        pendingEditsRef.current.delete(editId);
      }
      if (mountedRef.current) {
        const shown = withPendingEdits(updated, pendingEditsRef.current);
        setBaseSettings(shown);
        onAnimationsChangeRef.current?.(shown.animations);
        showSavedToast();
      }
    },
    [settingsStore, onLanguageChange, showSavedToast, showSaveErrorToast],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearSaveToastTimers();
      if (topicDebounceRef.current !== null) {
        window.clearTimeout(topicDebounceRef.current);
        topicDebounceRef.current = null;
        if (pendingTopicRef.current !== null) {
          const toSave = pendingTopicRef.current.to;
          pendingTopicRef.current = null;
          void settingsStore.update({ meetingTopic: toSave });
        }
      }
      if (opacityDebounceRef.current !== null) {
        window.clearTimeout(opacityDebounceRef.current);
        opacityDebounceRef.current = null;
        if (pendingOpacityRef.current !== null) {
          const opacity = pendingOpacityRef.current.to;
          pendingOpacityRef.current = null;
          void settingsStore.update({ overlay: { opacity } });
        }
      }
    };
  }, [clearSaveToastTimers, settingsStore]);

  // The page is closing (or hidden, which may be all a popup says): the debounced values cannot wait.
  useEffect(() => onPageHidden(() => {
    const edits = [pendingTopicRef.current, pendingOpacityRef.current].filter((edit) => edit !== null);
    if (edits.length === 0 || !settingsStore.flush) return;
    if (topicDebounceRef.current !== null) window.clearTimeout(topicDebounceRef.current);
    if (opacityDebounceRef.current !== null) window.clearTimeout(opacityDebounceRef.current);
    topicDebounceRef.current = opacityDebounceRef.current = null;
    pendingTopicRef.current = pendingOpacityRef.current = null;
    setOpacityDraft(null);
    settingsStore.flush(edits);
  }), [settingsStore]);

  useEffect(() => {
    if (editingTopic) {
      topicInputRef.current?.focus();
      topicInputRef.current?.select();
    }
  }, [editingTopic]);

  const [chatGptAccount, setChatGptAccount] = useState<ChatGptAccountInfo>({ seenWelcome: true });
  const [chatGptUsage, setChatGptUsage] = useState<ChatGptUsageSnapshot>(
    () => initialUsage ?? emptyUsageSnapshot(),
  );
  const [geminiQuota, setGeminiQuota] = useState<GeminiQuotaSnapshot>(() => emptyGeminiQuotaSnapshot());
  const [quotaNowMs, setQuotaNowMs] = useState<number>(() => Date.now());
  const [showChatGptWelcome, setShowChatGptWelcome] = useState(false);
  const [chatGptSigningOut, setChatGptSigningOut] = useState(false);
  const [chatGptNotice, setChatGptNotice] = useState<string | null>(null);

  const [pendingDeleteId, setPendingDeleteId] = useState<ProviderId | null>(null);
  const [deletingId, setDeletingId] = useState<ProviderId | null>(null);
  // The consent block shows for `consentTargetId`, else for the active connection unless consent was withdrawn here.
  const [consentTargetId, setConsentTargetId] = useState<ProviderId | null>(null);
  const [hiddenConsentIds, setHiddenConsentIds] = useState<ProviderId[]>([]);
  const [consentBusy, setConsentBusy] = useState(false);
  const consentHeadingRef = useRef<HTMLHeadingElement>(null);
  const askConsent = useCallback((id: ProviderId) => {
    setHiddenConsentIds((ids) => ids.filter((hidden) => hidden !== id));
    setConsentTargetId(id);
  }, []);

  const {
    chatGptSigningIn,
    chatGptErrorCode,
    oauthNotice,
    startChatGptSignIn,
    cancelChatGptSignIn,
    startOpenRouterSignIn,
    connectProvider,
    connectChromeAi,
    clearChatGptError,
    resetOAuthNotice,
  } = useProviderConnect({
    settingsStore,
    connectionStore,
    providerAdapter,
    onAuthPending: () => setAddOpen(true),
    onAuthError: () => setAddOpen(true),
    // React only to a sign-in that finishes while Settings is open. The stored "succeeded" status outlives
    // the sign-in, and on mount the load below already shows the saved connection and the welcome.
    onAuthSucceeded: ({ provider, fromWatch, settings: normalized }) => {
      if (!fromWatch) return;
      if (provider === 'chatgpt') {
        void providerAdapter.getChatGptAccountInfo().then((account) => {
          if (!mountedRef.current) return;
          setBaseSettings(normalized);
          setChatGptAccount(account);
          setAddOpen(listConnections(normalized).length === 0);
          setShowChatGptWelcome(Boolean(normalized.connections.chatgpt) && !account.seenWelcome);
          if (normalized.connections.chatgpt) askConsent('chatgpt');
        });
      } else {
        setBaseSettings(normalized);
        if (normalized.connections.openrouter) askConsent('openrouter');
      }
    },
  });

  const chatGptBusy: 'idle' | 'signing-in' | 'signing-out' = chatGptSigningOut
    ? 'signing-out'
    : chatGptSigningIn
      ? 'signing-in'
      : 'idle';

  useEffect(() => {
    let active = true;

    void Promise.all([
      settingsStore.get(),
      providerAdapter.getChatGptAccountInfo(),
      usageStore.get(),
      geminiQuotaStore.get(),
    ]).then(([loaded, account, usage, quota]) => {
      if (!active) return;
      const normalized = normalizeSettings(loaded);
      setBaseSettings(normalized);
      onAnimationsChangeRef.current?.(normalized.animations);
      setAddOpen((prev) => prev || listConnections(normalized).length === 0);
      setHydrated(true);
      setChatGptAccount(account);
      setChatGptUsage(usage);
      setGeminiQuota(quota);
      setQuotaNowMs(Date.now());
      setShowChatGptWelcome(Boolean(normalized.connections.chatgpt) && !account.seenWelcome);
    });

    const unsubSettings = settingsStore.watch((incoming) => {
      if (!active) return;
      const normalized = withPendingEdits(normalizeSettings(incoming), pendingEditsRef.current);
      setBaseSettings(normalized);
      onAnimationsChangeRef.current?.(normalized.animations);
    });
    const unsubUsage = usageStore.watch((snapshot) => {
      if (active) {
        setChatGptUsage(snapshot);
        setQuotaNowMs(Date.now());
      }
    });
    const unsubGeminiQuota = geminiQuotaStore.watch((snapshot) => {
      if (active) {
        setGeminiQuota(snapshot);
        setQuotaNowMs(Date.now());
      }
    });

    return () => {
      active = false;
      unsubSettings();
      unsubUsage();
      unsubGeminiQuota();
    };
  }, [settingsStore, providerAdapter, usageStore, geminiQuotaStore]);

  const strings = getStrings(baseSettings.language, baseSettings.platform);
  const docsStrings = getDocsStrings(baseSettings.language);
  const opts = strings.settings;
  const connCopy = opts.connections;
  const connections = listConnections(baseSettings);
  const activeProviderId = baseSettings.provider?.id ?? null;
  const needsConsent = (id: ProviderId) => consentState(baseSettings, id) !== 'granted';
  const activeConsentConfig =
    (consentTargetId && needsConsent(consentTargetId) ? baseSettings.connections[consentTargetId] : undefined) ??
    (baseSettings.provider && needsConsent(baseSettings.provider.id) && !hiddenConsentIds.includes(baseSettings.provider.id)
      ? baseSettings.provider
      : null);
  const consentScreenId = activeConsentConfig?.id ?? null;
  const hasChatGptConnection = Boolean(baseSettings.connections.chatgpt);
  const hasGeminiConnection = Boolean(baseSettings.connections.gemini);
  const hasActiveLimitTimers = (hasChatGptConnection && Boolean(chatGptUsage.rateLimit)) || hasGeminiConnection;
  const chatGptError = chatGptErrorCode ? mapChatGptAuthError(chatGptErrorCode, strings) : null;

  useEffect(() => {
    if (!hasActiveLimitTimers) return;
    const timer = window.setInterval(() => {
      setQuotaNowMs(Date.now());
    }, LIMIT_TICK_MS);
    return () => window.clearInterval(timer);
  }, [hasActiveLimitTimers]);

  // The consent block takes focus (and scrolls into view) when it appears, e.g. opened from the overlay.
  useEffect(() => {
    if (hydrated && consentScreenId) consentHeadingRef.current?.focus();
  }, [hydrated, consentScreenId]);

  const handleChatGptSignIn = async () => {
    setChatGptNotice(null);
    await startChatGptSignIn();
  };

  /** Signing out of ChatGPT and deleting a connection both remove its saved data. */
  const deleteConnectionData = async (id: ProviderId) => {
    setChatGptNotice(null);
    const { settings: updated, revoked } = await providerAdapter.deleteConnection(id);
    if (id === 'chatgpt') {
      await providerAdapter.clearBackgroundAuthState();
      setShowChatGptWelcome(false);
      setChatGptAccount({ seenWelcome: false });
      if (!revoked) setChatGptNotice(opts.chatgpt.signOutUnconfirmed);
    }
    const normalized = normalizeSettings(updated);
    setBaseSettings(normalized);
    setModelsErrorByProvider((prev) => ({ ...prev, [id]: null }));
    if (listConnections(normalized).length === 0) setAddOpen(true);
  };

  const handleChatGptSignOut = async () => {
    setChatGptSigningOut(true);
    clearChatGptError();
    try {
      await deleteConnectionData('chatgpt');
    } finally {
      setChatGptSigningOut(false);
    }
  };

  const handleDismissWelcome = () => {
    setShowChatGptWelcome(false);
    setChatGptAccount((prev) => ({ ...prev, seenWelcome: true }));
    void providerAdapter.markChatGptWelcomeSeen();
  };

  const handleActivateConnection = async (id: ProviderId) => {
    const updated = normalizeSettings(await connectionStore.activateConnection(id));
    setBaseSettings(updated);
    askConsent(id);
    showSavedToast();
  };

  const handleAllowConsent = async (id: ProviderId) => {
    if (consentBusy) return;
    setConsentBusy(true);
    try {
      setBaseSettings(normalizeSettings(await connectionStore.grantConsent(id)));
      setConsentTargetId(null);
      showSavedToast();
    } finally {
      setConsentBusy(false);
    }
  };

  /** Withdrawing does not re-prompt: the block stays hidden for this connection until asked again. */
  const dismissConsent = (id: ProviderId) => {
    setHiddenConsentIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
    setConsentTargetId(null);
  };

  const handleWithdrawConsent = async (id: ProviderId) => {
    if (consentBusy) return;
    setConsentBusy(true);
    try {
      setBaseSettings(normalizeSettings(await connectionStore.withdrawConsent(id)));
      dismissConsent(id);
      showSavedToast();
    } finally {
      setConsentBusy(false);
    }
  };

  const handleConnectionModelChange = async (id: ProviderId, model: string) => {
    const updated = normalizeSettings(await connectionStore.setConnectionModel(id, model));
    setBaseSettings(updated);
    showSavedToast();
  };

  const handleGeminiAutoFallbackChange = async (autoFallback: boolean) => {
    const updated = normalizeSettings(
      await connectionStore.updateConnection('gemini', { autoFallback }),
    );
    setBaseSettings(updated);
    showSavedToast();
  };

  const handleLoadConnectionModels = async (id: ProviderId) => {
    const config = baseSettings.connections[id];
    if (!config) return;
    const baseUrl = resolveProviderBaseUrl(config);
    if (!baseUrl) return;
    const permissionPromise =
      id === 'chatgpt'
        ? providerAdapter.ensureHostPermissions(CHATGPT_RUNTIME_ORIGINS)
        : providerAdapter.ensureHostPermission(baseUrl);

    setLoadingModelsByProvider((prev) => ({ ...prev, [id]: true }));
    setModelsErrorByProvider((prev) => ({ ...prev, [id]: null }));
    try {
      if (!(await permissionPromise)) {
        setModelsErrorByProvider((prev) => ({
          ...prev,
          [id]: { code: 'bad-request', reason: 'host-permission', message: HOST_PERMISSION_MISSING },
        }));
        return;
      }
      const activeConfig =
        id === 'chatgpt'
          ? await providerAdapter.ensureFreshChatGptConfig(config)
          : config;
      const list = await providerAdapter.createProvider(activeConfig)
        .listModels(AbortSignal.timeout(PROVIDER_CHECK_TIMEOUT_MS));
      if (list.length > 0) {
        setModelsByProvider((prev) => ({ ...prev, [id]: list }));
        const fallbackModel = !config.model.trim() ? list[0]!.id : undefined;
        if (id === 'gemini' || id === 'openrouter') {
          const cached = { models: list, fetchedAt: Date.now() };
          const updated = normalizeSettings(
            await connectionStore.updateConnection(id, {
              cachedModels: cached,
              ...(fallbackModel ? { model: fallbackModel } : {}),
            }),
          );
          setBaseSettings(updated);
        } else if (fallbackModel) {
          const updated = normalizeSettings(
            await connectionStore.setConnectionModel(id, fallbackModel),
          );
          setBaseSettings(updated);
        }
      }
    } catch (cause) {
      setModelsErrorByProvider((prev) => ({ ...prev, [id]: asProviderFailure(cause).error }));
    } finally {
      setLoadingModelsByProvider((prev) => ({ ...prev, [id]: false }));
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    setDeletingId(id);
    try {
      await deleteConnectionData(id);
      setPendingDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const handleAddProviderChange = (nextId: ProviderId) => {
    const preset = getProviderPreset(nextId);
    setAddForm({
      providerId: nextId,
      apiKey: '',
      baseUrl: preset.needsBaseUrl ? (preset.defaultBaseUrl ?? '') : '',
    });
    setAddCheckState({ kind: 'idle' });
    setAddPermissionDenied(false);
    resetOAuthNotice();
  };

  const handleChromeAiReady = async () => {
    const { settings: updated } = await connectChromeAi({
      activate: false,
      markOnboardingDone: true,
    });
    setBaseSettings(updated);
    askConsent('chrome-ai');
  };

  const handleAddFormChange = (patch: Partial<AddConnectionDraft>) => {
    setAddForm((prev) => ({ ...prev, ...patch }));
    setAddCheckState({ kind: 'idle' });
    setAddPermissionDenied(false);
  };

  const handleOpenRouterSignIn = async () => {
    if (addForm.providerId !== 'openrouter') {
      handleAddProviderChange('openrouter');
    }
    setAddPermissionDenied(false);
    const result = await startOpenRouterSignIn();
    if (result.permissionDenied) {
      setAddPermissionDenied(true);
    }
  };

  const handleCheckAndSaveConnection = async () => {
    const providerId = addForm.providerId === 'chatgpt' ? 'gemini' : addForm.providerId;
    const result = await connectProvider({
      providerId,
      apiKey: addForm.apiKey,
      baseUrl: addForm.baseUrl,
      activate: false,
      markOnboardingDone: true,
      onChecking: () => {
        setAddCheckState({ kind: 'checking' });
        setAddPermissionDenied(false);
      },
    });
    if (!result.ok) {
      if (result.reason === 'permission-denied') {
        setAddPermissionDenied(true);
        setAddCheckState({ kind: 'idle' });
      } else {
        setAddCheckState({ kind: 'error', error: result.error });
      }
      return;
    }
    if (result.models.length > 0) {
      setModelsByProvider((prev) => ({ ...prev, [result.config.id]: result.models }));
    }
    setBaseSettings(result.settings);
    setAddForm((prev) => ({ ...prev, apiKey: '' }));
    setAddCheckState({ kind: 'idle' });
    askConsent(result.config.id);
  };

  const cancelTopicDebounce = () => {
    if (topicDebounceRef.current !== null) {
      window.clearTimeout(topicDebounceRef.current);
      topicDebounceRef.current = null;
    }
    pendingTopicRef.current = null;
  };

  const handleTopicChange = (value: string) => {
    setTopicDraft(value);
    const trimmed = value.trim();
    pendingTopicRef.current = { field: 'meetingTopic', from: baseSettings.meetingTopic, to: trimmed };
    if (topicDebounceRef.current !== null) {
      window.clearTimeout(topicDebounceRef.current);
    }
    topicDebounceRef.current = window.setTimeout(() => {
      topicDebounceRef.current = null;
      const toSave = pendingTopicRef.current;
      pendingTopicRef.current = null;
      if (toSave === null) return;
      void persistPatch({ meetingTopic: toSave.to });
    }, TOPIC_DEBOUNCE_MS);
  };

  const flushTopicNow = () => {
    const raw = topicDraft;
    cancelTopicDebounce();
    setTopicDraft(null);
    setEditingTopic(false);
    if (raw === null) return;
    const trimmed = raw.trim();
    if (trimmed !== baseSettings.meetingTopic.trim()) {
      void persistPatch({ meetingTopic: trimmed });
    }
  };

  const handleOpacityChange = (raw: number) => {
    const opacity = Number(clampNumber(raw, OVERLAY_MIN_OPACITY, OVERLAY_MAX_OPACITY).toFixed(2));
    setOpacityDraft(opacity);
    pendingOpacityRef.current = { field: 'opacity', from: baseSettings.overlay.opacity, to: opacity };
    if (opacityDebounceRef.current !== null) {
      window.clearTimeout(opacityDebounceRef.current);
    }
    opacityDebounceRef.current = window.setTimeout(() => {
      opacityDebounceRef.current = null;
      const toSave = pendingOpacityRef.current;
      pendingOpacityRef.current = null;
      if (toSave === null) return;
      setOpacityDraft(null);
      void persistPatch({ overlay: { opacity: toSave.to } });
    }, OPACITY_DEBOUNCE_MS);
  };

  const savedTopic = baseSettings.meetingTopic.trim();
  const topicInputValue = topicDraft ?? baseSettings.meetingTopic;
  const showTopicChip = savedTopic.length > 0 && topicDraft === null && !editingTopic;
  const displayedOpacity =
    opacityDraft ?? clampNumber(baseSettings.overlay.opacity, OVERLAY_MIN_OPACITY, OVERLAY_MAX_OPACITY);
  const displayedFontSize = Math.round(
    clampNumber(baseSettings.overlay.fontSize, OVERLAY_MIN_FONT_SIZE, OVERLAY_MAX_FONT_SIZE),
  );

  const assistantBody = (
    <div className="flex min-w-0 flex-col gap-3 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-[var(--sf-text-strong)]">{opts.languageLabel}</span>
        <SegmentedControl
          label={opts.languageLabel}
          value={baseSettings.answerLanguage}
          equalWidth={false}
          options={[
            { value: 'auto', label: opts.matchQuestion },
            { value: 'ru', label: 'RU' },
            { value: 'uk', label: 'UK' },
            { value: 'en', label: 'EN' },
          ]}
          onChange={(answerLanguage) => void persistPatch({ answerLanguage })}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-[var(--sf-text-strong)]">{opts.styleLabel}</span>
        <SegmentedControl
          label={opts.styleLabel}
          value={baseSettings.style}
          options={[{ value: 'short', label: opts.styleShort }, { value: 'detailed', label: opts.styleDetailed }]}
          onChange={(style) => void persistPatch({ style })}
        />
      </div>
      <AnswerModeControl
        settings={baseSettings}
        supported={supportsThink(baseSettings.provider)}
        onChange={(answerMode) => void persistPatch({ answerMode })}
      />
      <Toggle
        label={opts.autoAnswerLabel}
        description={opts.autoAnswerDesc}
        checked={baseSettings.autoAnswer}
        onChange={(autoAnswer) => void persistPatch({ autoAnswer })}
      />
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium text-[var(--sf-text-strong)]">
            {opts.sensitivityLabel}
          </span>
          <SegmentedControl
            label={opts.sensitivityLabel}
            value={baseSettings.sensitivity}
            fullWidth
            options={[
              { value: 'balanced', label: opts.sensitivityBalanced },
              { value: 'max', label: opts.sensitivityMax },
            ]}
            onChange={(sensitivity) => void persistPatch({ sensitivity })}
          />
        </div>
        <p className="text-[11px] leading-snug text-[var(--sf-text-muted)]">
          {baseSettings.sensitivity === 'max' ? opts.sensitivityMaxDesc : opts.sensitivityBalancedDesc}
        </p>
      </div>
      <Toggle
        label={opts.ignoreSelfLabel}
        description={opts.ignoreSelfDesc}
        checked={baseSettings.ignoreSelf}
        onChange={(ignoreSelf) => void persistPatch({ ignoreSelf })}
      />
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-col gap-0.5">
          <label
            htmlFor={showTopicChip ? undefined : 'sf-topic'}
            className="text-[12px] font-medium text-[var(--sf-text-strong)]"
          >
            {opts.topicLabel}
          </label>
          <p className="text-[11px] leading-snug text-[var(--sf-text-muted)]">
            {opts.topicHint}
          </p>
        </div>
        {showTopicChip ? (
          <TopicChip
            topic={savedTopic}
            editLabel={strings.popup.topicEdit}
            clearLabel={strings.popup.topicClear}
            onEdit={() => {
              setTopicDraft(savedTopic);
              setEditingTopic(true);
            }}
            onClear={() => {
              cancelTopicDebounce();
              setTopicDraft(null);
              setEditingTopic(false);
              void persistPatch({ meetingTopic: '' });
            }}
          />
        ) : (
          <input
            ref={topicInputRef}
            id="sf-topic"
            type="text"
            maxLength={200}
            value={topicInputValue}
            placeholder={opts.topicPlaceholder}
            onChange={(e) => handleTopicChange(e.target.value)}
            onBlur={flushTopicNow}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                flushTopicNow();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelTopicDebounce();
                setTopicDraft(null);
                setEditingTopic(false);
              }
            }}
            style={FIELD_STYLE}
            className={FIELD_CLASS}
          />
        )}
      </div>
    </div>
  );

  const overlayBody = (
    <div className="flex min-w-0 flex-col gap-3.5 p-3.5 text-[13px]">
      <Toggle
        label={opts.overlayVisibleLabel}
        checked={!baseSettings.overlay.hidden}
        onChange={(visible) => void persistPatch({ overlay: { hidden: !visible } })}
      />
      <div className="flex flex-col gap-3.5 pt-0.5">
        <OpacitySlider
          label={strings.display.opacity}
          value={displayedOpacity}
          min={OVERLAY_MIN_OPACITY}
          max={OVERLAY_MAX_OPACITY}
          onChange={handleOpacityChange}
        />
        <FontSizeStepper
          label={strings.display.fontSize}
          value={displayedFontSize}
          min={OVERLAY_MIN_FONT_SIZE}
          max={OVERLAY_MAX_FONT_SIZE}
          onChange={(fontSize) =>
            void persistPatch({
              overlay: {
                fontSize: Math.round(clampNumber(fontSize, OVERLAY_MIN_FONT_SIZE, OVERLAY_MAX_FONT_SIZE)),
              },
            })
          }
        />
      </div>
      <div
        style={{ borderColor: 'var(--sf-border-subtle)' }}
        className="border-t pt-3"
      >
        <Toggle
          label={opts.animationsLabel}
          description={opts.animationsDesc}
          checked={baseSettings.animations}
          onChange={(animations) => void persistPatch({ animations })}
        />
      </div>
    </div>
  );

  const answerLanguageLabel =
    baseSettings.answerLanguage === 'auto' ? opts.matchQuestion : baseSettings.answerLanguage.toUpperCase();
  const sensitivityLabel = baseSettings.sensitivity === 'max' ? opts.sensitivityMax : opts.sensitivityBalanced;
  const thinkModeActive = supportsThink(baseSettings.provider) && baseSettings.answerMode === 'think';
  const modeSummaryPart = thinkModeActive
    ? ` · ${(ANSWER_MODE[baseSettings.language] ?? ANSWER_MODE.en).think}`
    : '';
  const assistantSummary = `${baseSettings.style === 'short' ? opts.styleShort : opts.styleDetailed}${modeSummaryPart} · ${answerLanguageLabel} · ${sensitivityLabel}`;
  const displayedTransparency = opacityToTransparencyPercent(
    displayedOpacity,
    OVERLAY_MIN_OPACITY,
    OVERLAY_MAX_OPACITY,
  );
  const overlaySummary = baseSettings.overlay.hidden
    ? `${opts.overlayHiddenSummary} · ${displayedTransparency}% · ${displayedFontSize}px`
    : `${displayedTransparency}% · ${displayedFontSize}px`;

  const sections = (
    <>
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-[12px] font-medium text-[var(--sf-text-muted)]">{opts.interfaceLanguage}</span>
        <SegmentedControl
          label={opts.interfaceLanguage}
          equalWidth
          value={baseSettings.language}
          options={[{ value: 'ru', label: 'RU' }, { value: 'uk', label: 'UK' }, { value: 'en', label: 'EN' }]}
          onChange={(language) => void persistPatch({ language })}
        />
      </div>
      <div className="px-0.5">
        <PlatformPicker
          platform={baseSettings.platform}
          strings={strings}
          access={platformAccess}
          onChange={(platform) => persistPatch({ platform })}
        />
      </div>

      <section
        aria-label={connCopy.sectionTitle}
        data-sf-connections-section="true"
        className="flex min-w-0 shrink-0 flex-col gap-2.5"
      >
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-[12px] font-semibold uppercase tracking-wide text-[var(--sf-text-muted)]">
            {connCopy.sectionTitle}
          </h2>
          {connections.length > 0 && (
            <span className="text-[11.5px] tabular-nums text-[var(--sf-text-faint)]">
              {connections.length}
            </span>
          )}
        </div>

        {activeConsentConfig && (
          <ConsentCard
            key={activeConsentConfig.id}
            config={activeConsentConfig}
            strings={strings}
            variant="compact"
            busy={consentBusy}
            headingRef={consentHeadingRef}
            onAllow={() => void handleAllowConsent(activeConsentConfig.id)}
          />
        )}

        {connections.length === 0 ? (
          <div
            data-sf-connections-empty="true"
            style={{
              backgroundColor: 'var(--sf-surface)',
              borderColor: 'var(--sf-border)',
            }}
            className="sf-hero-card sf-enter flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-5 text-center"
          >
            <CatMascot
              mood="sleeping"
              size={72}
              interactive
              label={strings.mascot.petAction}
            />
            <div className="flex max-w-[360px] flex-col gap-0.5">
              <p className="text-[13.5px] font-semibold text-[var(--sf-text-strong)]">
                {strings.mascot.emptyConnectionsTitle}
              </p>
              <p className="text-[12px] leading-relaxed text-[var(--sf-text-muted)]">
                {connCopy.emptyState}
              </p>
            </div>
          </div>
        ) : (
          <div role="radiogroup" aria-label={connCopy.sectionTitle} className="flex flex-col gap-2.5">
            {connections.map((config) => {
              const cardModels =
                modelsByProvider[config.id] ??
                (config.cachedModels?.models.length
                  ? config.cachedModels.models
                  : [...getProviderPreset(config.id).fallbackModels]);
              const cardError = modelsErrorByProvider[config.id]
                ? formatProviderError(modelsErrorByProvider[config.id]!, strings, {
                    providerId: config.id,
                  })
                : null;
              return (
                <ConnectionCard
                  key={config.id}
                  config={config}
                  active={activeProviderId === config.id}
                  accountLabel={config.id === 'chatgpt' ? chatGptAccount.email : undefined}
                  usage={config.id === 'chatgpt' ? chatGptUsage : undefined}
                  geminiQuota={config.id === 'gemini' ? geminiQuota : undefined}
                  nowMs={quotaNowMs}
                  showWelcome={config.id === 'chatgpt' ? showChatGptWelcome : false}
                  accountNeedsReconnect={config.id === 'chatgpt' && chatGptAccount.needsReconnect}
                  models={cardModels}
                  loadingModels={Boolean(loadingModelsByProvider[config.id])}
                  modelsError={cardError}
                  busy={deletingId === config.id || consentBusy}
                  signingOut={config.id === 'chatgpt' && chatGptBusy === 'signing-out'}
                  consent={consentState(baseSettings, config.id)}
                  strings={strings}
                  onActivate={() => void handleActivateConnection(config.id)}
                  onModelChange={(model) => void handleConnectionModelChange(config.id, model)}
                  onAutoFallbackChange={
                    config.id === 'gemini'
                      ? (enabled) => void handleGeminiAutoFallbackChange(enabled)
                      : undefined
                  }
                  onLoadModels={() => void handleLoadConnectionModels(config.id)}
                  onDismissWelcome={config.id === 'chatgpt' ? handleDismissWelcome : undefined}
                  onSignOut={config.id === 'chatgpt' ? () => void handleChatGptSignOut() : undefined}
                  onOpenConsent={() => askConsent(config.id)}
                  onWithdrawConsent={() => void handleWithdrawConsent(config.id)}
                  onRequestDelete={() => setPendingDeleteId(config.id)}
                />
              );
            })}
          </div>
        )}

        {hasChatGptConnection && chatGptNotice && (
          <p role="status" className="px-0.5 text-[12px]" style={{ color: 'var(--sf-warn)' }}>
            {chatGptNotice}
          </p>
        )}
      </section>

      <AddConnectionSection
        open={addOpen}
        animate={hydrated}
        onToggleOpen={() => setAddOpen((prev) => !prev)}
        showChatGptButton={!hasChatGptConnection}
        chatGptBusy={chatGptBusy}
        chatGptError={chatGptError}
        chatGptNotice={!hasChatGptConnection ? chatGptNotice : null}
        form={addForm}
        checkState={addCheckState}
        oauthNotice={oauthNotice}
        permissionDenied={addPermissionDenied}
        strings={strings}
        onChatGptSignIn={() => void handleChatGptSignIn()}
        onChatGptCancel={() => void cancelChatGptSignIn()}
        onProviderChange={handleAddProviderChange}
        onFormChange={handleAddFormChange}
        onOpenRouterSignIn={() => void handleOpenRouterSignIn()}
        onCheckAndSave={() => void handleCheckAndSaveConnection()}
        onChromeAiReady={handleChromeAiReady}
        isChromeAiConnected={Boolean(baseSettings.connections['chrome-ai'])}
      />

      <AccordionSection
        sectionRef={contextSectionRef}
        title={docsStrings.sectionTitle}
        summary={contextSummary || undefined}
        open={contextOpen}
        onToggle={() => setContextOpen((prev) => !prev)}
      >
        <ContextDocumentsSection
          settings={baseSettings}
          open={contextOpen}
          docsBridge={docsBridge}
          onToggleOpen={() => setContextOpen((prev) => !prev)}
          onSummaryChange={setContextSummary}
        />
      </AccordionSection>

      <AccordionSection
        title={opts.assistantSection}
        summary={assistantSummary}
        open={assistantOpen}
        onToggle={() => setAssistantOpen((prev) => !prev)}
      >
        {assistantBody}
      </AccordionSection>
      <AccordionSection
        title={opts.overlaySection}
        summary={overlaySummary}
        open={overlayOpen}
        onToggle={() => setOverlayOpen((prev) => !prev)}
      >
        {overlayBody}
      </AccordionSection>

      <ReportProblem strings={opts.diagnostics} />

      {pendingDeleteId && (
        <DeleteConnectionDialog
          providerId={pendingDeleteId}
          deleting={deletingId === pendingDeleteId}
          strings={strings}
          onCancel={() => setPendingDeleteId(null)}
          onConfirm={() => void handleConfirmDelete()}
        />
      )}
    </>
  );

  const saveToast =
    saveState === 'saved'
      ? { tone: 'saved' as const, message: strings.mascot.settingsSaved }
      : saveState === 'error'
        ? { tone: 'error' as const, message: opts.saveError }
        : null;

  const floatingToast = saveToast && (
    <div
      data-sf-floating-toast="true"
      className="pointer-events-none absolute inset-x-0 bottom-2.5 z-50 flex justify-center px-3"
    >
      <div
        style={{ backgroundColor: 'var(--sf-surface)', boxShadow: 'var(--sf-shadow)' }}
        className="rounded-full"
      >
        <SaveStatusToast
          key={saveToastKey}
          tone={saveToast.tone}
          message={saveToast.message}
          fadingOut={saveToast.tone === 'saved' && saveToastFading}
        />
      </div>
    </div>
  );

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        data-sf-settings-scroll="true"
        className="sf-scroll flex min-h-0 min-w-0 max-h-[540px] flex-1 flex-col gap-3 overflow-y-auto px-3.5 pt-3.5 pb-12"
      >
        {sections}
      </div>
      {floatingToast}
    </div>
  );
}
