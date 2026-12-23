import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from '#imports';
import { consentState } from '@/src/core/consent';
import type { AnswerLanguage, MeetingPlatform, ProviderConfig, Settings } from '@/src/core/contracts';
import { CatMascot, PawCelebration, type CatMood } from '@/src/ui/components/CatMascot';
import { ConsentCard } from '@/src/ui/components/ConsentCard';
import { PlatformPicker, type PlatformAccessAdapter } from '@/src/ui/components/PlatformPicker';
import { StatusDecorativeFooter } from '@/src/ui/components/StatusDecorativeFooter';
import { ExternalLinkIcon, SettingsIcon } from '@/src/ui/components/icons';
import { SegmentedControl, useDocumentMotion, useIdleMotionPause } from '@/src/ui/components/primitives';
import { openSettingsPopup } from '@/src/providers/auth-controller';
import { getStrings } from '@/src/ui/i18n';
import { defaultProviderAdapter, type ProviderUiAdapter } from '@/src/ui/provider-adapter';
import {
  defaultConnectionStore,
  defaultSettingsStore,
  getDefaultSettings,
  listConnections,
  normalizeSettings,
  type ConnectionStoreAdapter,
  type SettingsStoreAdapter,
} from '@/src/ui/settings-store';
import { ConnectAiStep, type ConnectStepStatus } from './ConnectAiStep';
import {
  ONBOARDING_STEPS,
  canGoBack,
  canGoNext,
  getNextStep,
  getPrevStep,
  getStepIndex,
  isFinalStep,
  type OnboardingStepId,
} from './steps';

/** "Open a test call": a new Meet call, or the Zoom web client home (start or join a meeting there). */
const TEST_CALL_URLS: Record<MeetingPlatform, string> = {
  meet: 'https://meet.new',
  zoom: 'https://app.zoom.us/wc',
};

export interface OnboardingShortcuts {
  answerLatest: string;
  toggleOverlay: string;
  screenQuestion: string;
  answerTest: string;
}

const DEFAULT_SHORTCUTS: OnboardingShortcuts = {
  answerLatest: 'Alt+A',
  toggleOverlay: 'Alt+H',
  screenQuestion: 'Alt+S',
  answerTest: 'Alt+Q',
};

async function queryOnboardingShortcuts(): Promise<OnboardingShortcuts> {
  try {
    const commands = await browser.commands.getAll();
    const binding = (name: string, fallback: string) => {
      const command = commands.find((item) => item.name === name);
      return command ? (command.shortcut?.trim() ?? '') : fallback;
    };
    return {
      answerLatest: binding('answer-latest', DEFAULT_SHORTCUTS.answerLatest),
      toggleOverlay: binding('toggle-overlay', DEFAULT_SHORTCUTS.toggleOverlay),
      screenQuestion: binding('screen-question', DEFAULT_SHORTCUTS.screenQuestion),
      answerTest: binding('answer-test', DEFAULT_SHORTCUTS.answerTest),
    };
  } catch {
    return DEFAULT_SHORTCUTS;
  }
}

export interface OnboardingEnvAdapter {
  openTestCall(platform: MeetingPlatform): Promise<void> | void;
  /** Opens the toolbar popup on Settings; false when Chrome refused (the page then asks to click the icon). */
  openSettings(): Promise<boolean>;
  getShortcuts?: () => Promise<OnboardingShortcuts>;
}

const defaultOnboardingEnv: OnboardingEnvAdapter = {
  async openTestCall(platform) {
    await browser.tabs.create({ url: TEST_CALL_URLS[platform] });
  },
  openSettings: openSettingsPopup,
};

export interface OnboardingAppProps {
  initialStep?: OnboardingStepId;
  settingsStore?: SettingsStoreAdapter;
  connectionStore?: ConnectionStoreAdapter;
  providerAdapter?: ProviderUiAdapter;
  env?: OnboardingEnvAdapter;
  platformAccess?: PlatformAccessAdapter;
}

function CaptionsToolbarMock({ langLabel }: { langLabel: string }) {
  return (
    <div
      aria-hidden="true"
      data-sf-meet-cc-mock="true"
      style={{
        backgroundColor: 'var(--sf-bg-subtle)',
        borderColor: 'var(--sf-border)',
      }}
      className="flex flex-col items-center gap-3 rounded-xl border px-4 py-4"
    >
      <div
        style={{
          backgroundColor: 'var(--sf-surface)',
          borderColor: 'var(--sf-border)',
          boxShadow: 'var(--sf-card-shadow)',
        }}
        className="flex items-center gap-2.5 rounded-full border px-3.5 py-2"
      >
        {/* Mic and camera */}
        <span
          style={{ backgroundColor: 'var(--sf-bg-subtle)', color: 'var(--sf-text-faint)' }}
          className="flex h-8 w-8 items-center justify-center rounded-full"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
            <rect x="6" y="2.2" width="4" height="7" rx="2" stroke="currentColor" strokeWidth="1.4" />
            <path d="M3.8 7.8a4.2 4.2 0 0 0 8.4 0M8 12v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </span>
        <span
          style={{ backgroundColor: 'var(--sf-bg-subtle)', color: 'var(--sf-text-faint)' }}
          className="flex h-8 w-8 items-center justify-center rounded-full"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
            <rect x="2.2" y="4.2" width="8.2" height="7.6" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
            <path d="M10.4 6.8 13.8 5v6l-3.4-1.8" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          </svg>
        </span>

        {/* The captions button, highlighted */}
        <span
          style={{
            backgroundImage: 'var(--sf-btn-gradient)',
            backgroundColor: 'var(--sf-btn-bg)',
            boxShadow: 'var(--sf-btn-shadow), 0 0 0 4px var(--sf-accent-soft)',
            color: '#ffffff',
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-bold tracking-wide"
        >
          <span className="rounded border border-white/60 px-1 py-px text-[10px] leading-none">CC</span>
        </span>

        {/* Hand and more */}
        <span
          style={{ backgroundColor: 'var(--sf-bg-subtle)', color: 'var(--sf-text-faint)' }}
          className="flex h-8 w-8 items-center justify-center rounded-full"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
            <circle cx="4.5" cy="8" r="1.2" />
            <circle cx="8" cy="8" r="1.2" />
            <circle cx="11.5" cy="8" r="1.2" />
          </svg>
        </span>
      </div>

      <span
        style={{
          backgroundColor: 'var(--sf-surface)',
          borderColor: 'var(--sf-border-subtle)',
          color: 'var(--sf-text-muted)',
        }}
        className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
      >
        <span style={{ backgroundColor: 'var(--sf-ok)' }} className="h-1.5 w-1.5 rounded-full" />
        <span>{langLabel}</span>
      </span>
    </div>
  );
}

function ShortcutKey({ name, shortcut }: { name: string; shortcut: string }) {
  return (
    <kbd
      data-sf-shortcut={name}
      style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' }}
      className="rounded border px-1.5 py-px font-mono text-[11px] font-semibold text-[var(--sf-text-strong)]"
    >
      {shortcut}
    </kbd>
  );
}

export function OnboardingApp({
  initialStep = 'welcome',
  settingsStore = defaultSettingsStore,
  connectionStore = defaultConnectionStore,
  providerAdapter = defaultProviderAdapter,
  env = defaultOnboardingEnv,
  platformAccess,
}: OnboardingAppProps) {
  const [settings, setSettings] = useState<Settings>(() => getDefaultSettings());
  const [step, setStep] = useState<OnboardingStepId>(initialStep);
  const [direction, setDirection] = useState<'forward' | 'back' | null>(null);
  const [connectStatus, setConnectStatus] = useState<ConnectStepStatus>({ checking: false, error: false });
  const [petBurstKey, setPetBurstKey] = useState(0);
  const [busyAction, setBusyAction] = useState(false);
  const [settingsHint, setSettingsHint] = useState(false);
  const [shortcuts, setShortcuts] = useState<OnboardingShortcuts>(DEFAULT_SHORTCUTS);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const didNavigateRef = useRef(false);

  useDocumentMotion(settings.animations);
  useIdleMotionPause();

  useEffect(() => {
    let active = true;
    const apply = (raw: Settings) => {
      if (active) setSettings(normalizeSettings(raw));
    };
    void settingsStore.get().then(apply);
    const unsub = settingsStore.watch(apply);
    const fetchShortcuts = env.getShortcuts ?? queryOnboardingShortcuts;
    void fetchShortcuts().then((resolved) => {
      if (active) setShortcuts(resolved);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [settingsStore, env]);

  const strings = getStrings(settings.language, settings.platform);
  const copy = strings.onboarding;
  const savedConnections = listConnections(settings);
  const hasConnection = Boolean(settings.provider) || savedConnections.length > 0;
  const consentConnection = settings.provider ?? savedConnections.at(-1) ?? null;
  const connectionConsent = consentConnection ? consentState(settings, consentConnection.id) : 'missing';
  const consentDecided = connectionConsent === 'granted';
  const stepIndex = getStepIndex(step);
  const totalSteps = ONBOARDING_STEPS.length;

  useEffect(() => {
    document.title = copy.pageTitle;
  }, [copy.pageTitle]);

  useEffect(() => {
    if (!didNavigateRef.current) return;
    headingRef.current?.focus();
  }, [step]);

  const markOnboardingDone = useCallback(async () => {
    const updated = normalizeSettings(await settingsStore.update({ onboardingDone: true }));
    setSettings(updated);
  }, [settingsStore]);

  const handleLanguageChange = (language: AnswerLanguage) => {
    setSettings((prev) => ({ ...prev, language }));
    void settingsStore.update({ language });
  };

  const handlePlatformChange = async (platform: MeetingPlatform) => {
    setSettings((prev) => ({ ...prev, platform }));
    setSettings(normalizeSettings(await settingsStore.update({ platform })));
  };

  const handleBack = () => {
    if (!canGoBack(step)) return;
    didNavigateRef.current = true;
    setDirection('back');
    setStep(getPrevStep(step));
  };

  const handleNext = () => {
    if (!canGoNext(step, hasConnection, consentDecided)) return;
    const next = getNextStep(step);
    didNavigateRef.current = true;
    setDirection('forward');
    setStep(next);
    if (isFinalStep(next)) {
      void markOnboardingDone();
    }
  };

  const handleAllowConsent = async () => {
    if (!consentConnection || busyAction) return;
    setBusyAction(true);
    try {
      let updated = normalizeSettings(await connectionStore.grantConsent(consentConnection.id));
      if (updated.provider?.id !== consentConnection.id) {
        updated = normalizeSettings(await connectionStore.activateConnection(consentConnection.id));
      }
      setSettings(updated);
      didNavigateRef.current = true;
      setDirection('forward');
      setStep(getNextStep('consent'));
    } finally {
      setBusyAction(false);
    }
  };

  const openSettings = async () => {
    setSettingsHint(false);
    setSettingsHint(!(await env.openSettings()));
  };

  const handleSkip = async () => {
    if (busyAction) return;
    setBusyAction(true);
    try {
      await markOnboardingDone();
      await openSettings();
    } finally {
      setBusyAction(false);
    }
  };

  const handleOpenTestCall = async () => {
    if (busyAction) return;
    setBusyAction(true);
    try {
      await markOnboardingDone();
      await env.openTestCall(settings.platform);
    } finally {
      setBusyAction(false);
    }
  };

  const handleGoToSettings = async () => {
    if (busyAction) return;
    setBusyAction(true);
    try {
      await markOnboardingDone();
      await openSettings();
    } finally {
      setBusyAction(false);
    }
  };

  const handleConnected = useCallback(
    (_provider: ProviderConfig) => {
      setPetBurstKey((prev) => prev + 1);
      void markOnboardingDone();
    },
    [markOnboardingDone],
  );

  const connectMood: CatMood = connectStatus.checking
    ? 'thinking'
    : connectStatus.error
      ? 'worried'
      : hasConnection
        ? 'pleased'
        : 'sleeping';

  const slideClass =
    direction === 'forward'
      ? 'sf-view-slide-right'
      : direction === 'back'
        ? 'sf-view-slide-left'
        : 'sf-enter';

  return (
    <main
      data-sf-surface="true"
      data-sf-onboarding="true"
      data-sf-step={step}
      data-sf-motion={settings.animations ? undefined : 'off'}
      style={{ color: 'var(--sf-text)' }}
      className="sf-page-backdrop flex min-h-screen flex-col items-center justify-center px-4 pt-8 pb-16 font-sans"
    >
      <div className="relative flex w-full max-w-[540px] flex-col gap-5">
        {/* Skip is hidden on the final step. */}
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex items-center gap-2">
            <CatMascot mood={hasConnection ? 'listening' : 'sleeping'} variant="badge" size={24} />
            <span className="sf-gradient-text text-[16px] font-bold tracking-[-0.02em]">
              {strings.brand}
            </span>
          </div>
          <div className="ml-auto flex items-center gap-2.5">
            <SegmentedControl
              label={strings.settings.interfaceLanguage}
              equalWidth
              value={settings.language}
              options={[
                { value: 'ru', label: 'RU' },
                { value: 'uk', label: 'UK' },
                { value: 'en', label: 'EN' },
              ]}
              onChange={handleLanguageChange}
            />
            {!isFinalStep(step) && (
              <button
                type="button"
                data-sf-onboarding-skip="true"
                disabled={busyAction}
                onClick={() => void handleSkip()}
                className="sf-btn-tactile cursor-pointer rounded-lg px-2.5 py-1 text-[12.5px] font-medium text-[var(--sf-text-muted)] hover:bg-[var(--sf-bg-subtle)] hover:text-[var(--sf-text-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sf-accent)] disabled:opacity-50"
              >
                {copy.skip}
              </button>
            )}
          </div>
        </header>

        {settingsHint && (
          <p
            role="status"
            data-sf-settings-hint="true"
            style={{ backgroundColor: 'var(--sf-accent-soft)', color: 'var(--sf-text-strong)' }}
            className="sf-enter rounded-lg px-3 py-2 text-[12.5px] leading-snug"
          >
            {strings.actions.openSettingsHint}
          </p>
        )}

        <nav aria-label={copy.stepOf(stepIndex + 1, totalSteps)} className="flex items-center gap-3">
          <ol className="flex flex-1 items-center gap-2" data-sf-onboarding-progress="true">
            {ONBOARDING_STEPS.map((id, idx) => {
              const active = idx === stepIndex;
              const completed = idx < stepIndex;
              return (
                <li
                  key={id}
                  aria-current={active ? 'step' : undefined}
                  style={{
                    backgroundImage: active || completed ? 'var(--sf-btn-gradient)' : 'none',
                    backgroundColor: active || completed ? 'var(--sf-btn-bg)' : 'var(--sf-border)',
                    opacity: completed ? 0.65 : 1,
                  }}
                  className="h-1.5 flex-1 rounded-full transition-[background-color,opacity] duration-200"
                />
              );
            })}
          </ol>
          <span className="shrink-0 text-[11.5px] font-medium tabular-nums text-[var(--sf-text-muted)]">
            {stepIndex + 1} / {totalSteps}
          </span>
        </nav>

        <section
          style={{
            backgroundColor: 'var(--sf-surface)',
            backgroundImage: 'var(--sf-surface-elevated)',
            borderColor: 'var(--sf-border)',
            boxShadow: 'var(--sf-card-shadow)',
          }}
          className="overflow-hidden rounded-2xl border p-6 sm:p-7"
        >
          <div key={step} className={slideClass}>
            {step === 'welcome' && (
              <div className="flex flex-col items-center gap-4 py-3 text-center">
                <div
                  style={{ borderColor: 'var(--sf-border-subtle)' }}
                  className="sf-hero-card flex h-28 w-28 items-center justify-center rounded-full border"
                >
                  <CatMascot
                    mood="listening"
                    size={90}
                    interactive
                    label={strings.mascot.petAction}
                  />
                </div>
                <div className="flex max-w-[420px] flex-col gap-2">
                  <h1
                    ref={headingRef}
                    tabIndex={-1}
                    className="sf-gradient-text text-[22px] font-bold tracking-[-0.02em] outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--sf-accent)]"
                  >
                    {copy.welcomeTitle}
                  </h1>
                  <p className="text-[14px] leading-relaxed text-[var(--sf-text-muted)]">
                    {copy.welcomeBody}
                  </p>
                </div>
                <div
                  style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border-subtle)' }}
                  className="w-full max-w-[420px] rounded-xl border px-3.5 py-3 text-left"
                >
                  <PlatformPicker
                    platform={settings.platform}
                    strings={strings}
                    access={platformAccess}
                    onChange={handlePlatformChange}
                  />
                </div>
              </div>
            )}

            {step === 'connect' && (
              <div className="flex flex-col gap-4">
                <div className="flex items-center gap-3.5">
                  <div className="relative shrink-0">
                    <CatMascot
                      mood={connectMood}
                      petKey={petBurstKey}
                      size={70}
                      interactive
                      label={strings.mascot.petAction}
                    />
                    <PawCelebration burstKey={petBurstKey} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h1
                      ref={headingRef}
                      tabIndex={-1}
                      className="text-[19px] font-bold tracking-[-0.02em] text-[var(--sf-text-strong)] outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--sf-accent)]"
                    >
                      {copy.connectTitle}
                    </h1>
                    <p className="mt-0.5 text-[12.5px] leading-snug text-[var(--sf-text-muted)]">
                      {copy.connectSubtitle}
                    </p>
                  </div>
                </div>

                <ConnectAiStep
                  activeProvider={settings.provider}
                  strings={strings}
                  settingsStore={settingsStore}
                  connectionStore={connectionStore}
                  providerAdapter={providerAdapter}
                  onSettingsChange={setSettings}
                  onConnected={handleConnected}
                  onStatusChange={setConnectStatus}
                />
              </div>
            )}

            {step === 'consent' && consentConnection && (
              <ConsentCard
                variant="page"
                config={consentConnection}
                strings={strings}
                busy={busyAction}
                headingRef={headingRef}
                onAllow={() => void handleAllowConsent()}
              />
            )}

            {step === 'captions' && (
              <div className="flex flex-col gap-5">
                <div className="flex items-center gap-3.5">
                  <CatMascot
                    mood="listening"
                    size={68}
                    interactive
                    label={strings.mascot.petAction}
                  />
                  <div className="min-w-0 flex-1">
                    <h1
                      ref={headingRef}
                      tabIndex={-1}
                      className="text-[19px] font-bold tracking-[-0.02em] text-[var(--sf-text-strong)] outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--sf-accent)]"
                    >
                      {copy.captionsTitle}
                    </h1>
                    <p className="mt-0.5 text-[12.5px] leading-snug text-[var(--sf-text-muted)]">
                      {copy.captionsSubtitle}
                    </p>
                  </div>
                </div>

                <CaptionsToolbarMock langLabel={copy.captionsMockLang} />

                <ul className="flex flex-col gap-2.5 text-[13px] leading-relaxed text-[var(--sf-text)]">
                  <li className="flex items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: 'var(--sf-accent-soft)', color: 'var(--sf-accent)' }}
                      className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
                    >
                      1
                    </span>
                    <span>
                      {copy.captionsButtonPrefix}{' '}
                      <strong className="font-semibold text-[var(--sf-text-strong)]">CC</strong>{' '}
                      {copy.captionsButtonMiddle}
                      {copy.captionsKey && (
                        <>
                          {' '}
                          <kbd
                            style={{
                              backgroundColor: 'var(--sf-bg-subtle)',
                              borderColor: 'var(--sf-border)',
                            }}
                            className="rounded border px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-[var(--sf-text-strong)]"
                          >
                            {copy.captionsKey}
                          </kbd>{' '}
                          {copy.captionsButtonSuffix}
                        </>
                      )}
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: 'var(--sf-accent-soft)', color: 'var(--sf-accent)' }}
                      className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
                    >
                      2
                    </span>
                    <span>{copy.captionsLanguageHint}</span>
                  </li>
                  {copy.captionsBrowserHint && (
                    <li className="flex items-start gap-2.5">
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: 'var(--sf-accent-soft)', color: 'var(--sf-accent)' }}
                        className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
                      >
                        3
                      </span>
                      <span>{copy.captionsBrowserHint}</span>
                    </li>
                  )}
                </ul>
              </div>
            )}

            {step === 'done' && (
              <div className="flex flex-col items-center gap-4 py-2 text-center">
                <div
                  style={{ borderColor: 'var(--sf-border-subtle)' }}
                  className="sf-hero-card flex h-24 w-24 items-center justify-center rounded-full border"
                >
                  <CatMascot
                    mood="pleased"
                    size={78}
                    interactive
                    label={strings.mascot.petAction}
                  />
                </div>
                <div className="flex max-w-[420px] flex-col gap-1.5">
                  <h1
                    ref={headingRef}
                    tabIndex={-1}
                    className="sf-gradient-text text-[22px] font-bold tracking-[-0.02em] outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--sf-accent)]"
                  >
                    {copy.doneTitle}
                  </h1>
                  <p className="text-[14px] leading-relaxed text-[var(--sf-text-muted)]">
                    {copy.doneBody}
                  </p>
                </div>
                <ul
                  data-sf-onboarding-howto="true"
                  style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border-subtle)' }}
                  className="flex w-full max-w-[420px] flex-col gap-2 rounded-xl border px-4 py-3 text-left text-[12.5px] leading-snug text-[var(--sf-text)]"
                >
                  {[
                    {
                      color: 'var(--sf-ok)',
                      content: copy.doneHowtoOverlay,
                    },
                    {
                      color: 'var(--sf-accent)',
                      content: shortcuts.answerLatest ? (
                        <>
                          <ShortcutKey name="answer-latest" shortcut={shortcuts.answerLatest} /> — {copy.doneHowtoAnswer}
                        </>
                      ) : (
                        copy.doneHowtoAnswerUnassigned
                      ),
                    },
                    {
                      color: 'var(--sf-accent)',
                      content: shortcuts.toggleOverlay ? (
                        <>
                          <ShortcutKey name="toggle-overlay" shortcut={shortcuts.toggleOverlay} /> — {copy.doneHowtoHide}
                        </>
                      ) : (
                        copy.doneHowtoHideUnassigned
                      ),
                    },
                    shortcuts.screenQuestion && {
                      color: 'var(--sf-accent)',
                      content: (
                        <>
                          <ShortcutKey name="screen-question" shortcut={shortcuts.screenQuestion} /> — {copy.doneHowtoScreen}
                        </>
                      ),
                    },
                    shortcuts.answerTest && {
                      color: 'var(--sf-accent)',
                      content: (
                        <>
                          <ShortcutKey name="answer-test" shortcut={shortcuts.answerTest} /> — {copy.doneHowtoTest}
                        </>
                      ),
                    },
                  ].map((item, i) => item && (
                    <li key={i} className="flex items-start gap-2.5">
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: item.color }}
                        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                      />
                      <span>{item.content}</span>
                    </li>
                  ))}
                </ul>
                <p
                  data-sf-onboarding-solo-hint="true"
                  className="max-w-[420px] text-[12px] leading-relaxed text-[var(--sf-text-muted)]"
                >
                  {shortcuts.answerLatest
                    ? copy.doneSoloTest(shortcuts.answerLatest)
                    : copy.doneSoloTestNoShortcut}
                </p>
                <div className="flex w-full max-w-[360px] flex-col gap-2.5 pt-1">
                  <button
                    type="button"
                    data-sf-onboarding-test-call="true"
                    disabled={busyAction}
                    onClick={() => void handleOpenTestCall()}
                    className="sf-btn-accent flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-[13.5px] font-medium disabled:opacity-50"
                  >
                    <span>{copy.openTestCall}</span>
                    <ExternalLinkIcon />
                  </button>
                  <button
                    type="button"
                    data-sf-onboarding-settings="true"
                    disabled={busyAction}
                    onClick={() => void handleGoToSettings()}
                    style={{
                      backgroundColor: 'var(--sf-bg-subtle)',
                      borderColor: 'var(--sf-border)',
                      color: 'var(--sf-text-strong)',
                    }}
                    className="sf-btn-tactile flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border px-4 text-[13.5px] font-medium hover:border-[var(--sf-border-hover)] disabled:opacity-50"
                  >
                    <SettingsIcon />
                    <span>{copy.goToSettings}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <footer
            style={{ borderColor: 'var(--sf-border-subtle)' }}
            className="mt-6 flex items-center justify-between gap-3 border-t pt-4"
          >
            <div>
              {canGoBack(step) && (
                <button
                  type="button"
                  data-sf-onboarding-back="true"
                  onClick={handleBack}
                  style={{
                    backgroundColor: 'var(--sf-bg-subtle)',
                    borderColor: 'var(--sf-border)',
                    color: 'var(--sf-text-strong)',
                  }}
                  className="sf-btn-tactile h-9 cursor-pointer rounded-lg border px-4 text-[13px] font-medium hover:border-[var(--sf-border-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sf-accent)]"
                >
                  {copy.back}
                </button>
              )}
            </div>

            {!isFinalStep(step) && (
              <div className="flex items-center gap-3">
                {step === 'connect' && !hasConnection && (
                  <span className="hidden text-[11.5px] text-[var(--sf-text-faint)] sm:inline">
                    {copy.connectNextHint}
                  </span>
                )}
                {(step !== 'consent' || consentDecided) && (
                  <button
                    type="button"
                    data-sf-onboarding-next="true"
                    disabled={!canGoNext(step, hasConnection, consentDecided)}
                    onClick={handleNext}
                    className="sf-btn-primary h-9 cursor-pointer rounded-lg px-5 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sf-accent)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {copy.next}
                  </button>
                )}
              </div>
            )}
          </footer>
        </section>

        {/* The waves hang under the card inside the page's bottom padding: out of the layout, so they never
            add height or a scrollbar, and the padding keeps them clear of the card when the page scrolls. */}
        <div className="pointer-events-none absolute inset-x-0 top-full mt-4">
          <StatusDecorativeFooter awake={hasConnection || step === 'done'} />
        </div>
      </div>
    </main>
  );
}
