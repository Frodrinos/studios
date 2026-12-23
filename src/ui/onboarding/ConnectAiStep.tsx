import { useCallback, useEffect, useState } from 'react';
import type { ProviderConfig, ProviderId, Settings } from '@/src/core/contracts';
import { ChromeAiCard, type ChromeAiCardStatus } from '@/src/ui/components/ChromeAiCard';
import { ProviderPicker } from '@/src/ui/components/ProviderPicker';
import {
  ChatGptIcon,
  CheckIcon,
  ChevronIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  ProviderGlyph,
  SparkIcon,
} from '@/src/ui/components/icons';
import { Collapsible, FIELD_CLASS, FIELD_STYLE, IconButton } from '@/src/ui/components/primitives';
import { formatProviderError, type UiStrings } from '@/src/ui/i18n';
import { formatModelDisplayName } from '@/src/ui/overlay/model-labels';
import type { CheckState } from '@/src/ui/settings/state';
import {
  OTHER_PROVIDER_PRESETS,
  getProviderPreset,
  type ProviderPreset,
  type ProviderUiAdapter,
} from '@/src/ui/provider-adapter';
import type {
  ConnectionStoreAdapter,
  SettingsStoreAdapter,
} from '@/src/ui/settings-store';
import { mapChatGptAuthError, useProviderConnect } from '@/src/ui/use-provider-connect';

export const GEMINI_API_KEY_URL = 'https://aistudio.google.com/apikey';

const MORE_PROVIDER_PRESETS = OTHER_PROVIDER_PRESETS.filter(
  (preset) => preset.id !== 'gemini' && preset.id !== 'chrome-ai',
);

function formatMoreProvidersHint(
  presets: ReadonlyArray<ProviderPreset> = MORE_PROVIDER_PRESETS,
): string {
  const named = presets
    .filter((preset) => preset.id !== 'openai-compatible')
    .map((preset) => preset.name);
  const hasCustom = presets.some((preset) => preset.id === 'openai-compatible');
  return hasCustom ? `${named.join(', ')}…` : named.join(', ');
}

const MORE_PROVIDERS_HINT = formatMoreProvidersHint();

export interface ConnectStepStatus {
  checking: boolean;
  error: boolean;
}

export interface ConnectAiStepProps {
  activeProvider: ProviderConfig | null;
  strings: UiStrings;
  settingsStore: SettingsStoreAdapter;
  connectionStore: ConnectionStoreAdapter;
  providerAdapter: ProviderUiAdapter;
  onSettingsChange: (settings: Settings) => void;
  onConnected: (provider: ProviderConfig) => void;
  onStatusChange: (status: ConnectStepStatus) => void;
}

function ApiKeyCheckRow({
  id,
  providerId,
  value,
  placeholder,
  ariaLabel,
  surfaceBg = false,
  checkState,
  permDenied,
  strings,
  onChange,
  onCheck,
}: {
  id: string;
  providerId: ProviderId;
  value: string;
  placeholder: string;
  ariaLabel?: string;
  surfaceBg?: boolean;
  checkState: CheckState;
  permDenied: boolean;
  strings: UiStrings;
  onChange: (value: string) => void;
  onCheck: () => void;
}) {
  const [showKey, setShowKey] = useState(false);
  const opts = strings.settings;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div
          style={surfaceBg ? { backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' } : FIELD_STYLE}
          className="sf-field-focus flex h-9 min-w-[10rem] flex-1 items-center rounded-lg border pr-1.5"
        >
          <input
            id={id}
            type={showKey ? 'text' : 'password'}
            autoComplete="off"
            aria-label={ariaLabel}
            value={value}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && checkState.kind !== 'checking') {
                e.preventDefault();
                onCheck();
              }
            }}
            className="h-full min-w-0 flex-1 bg-transparent px-2.5 font-mono text-[12px] text-[var(--sf-text-strong)] outline-none"
          />
          <IconButton label={showKey ? opts.hideKey : opts.showKey} onClick={() => setShowKey((v) => !v)}>
            {showKey ? <EyeOffIcon /> : <EyeIcon />}
          </IconButton>
        </div>
        <button
          type="button"
          disabled={checkState.kind === 'checking'}
          onClick={onCheck}
          className="sf-btn-primary h-9 shrink-0 cursor-pointer rounded-lg px-3.5 text-[12px] font-medium disabled:opacity-50"
        >
          {checkState.kind === 'checking' ? opts.checking : opts.checkConnection}
        </button>
      </div>
      {permDenied && (
        <p role="alert" className="text-[12px]" style={{ color: 'var(--sf-danger-text)' }}>
          {opts.permissionDenied}
        </p>
      )}
      {checkState.kind === 'error' && (
        <p role="alert" className="text-[12px]" style={{ color: 'var(--sf-danger-text)' }}>
          {formatProviderError(checkState.error, strings, { providerId })}
        </p>
      )}
    </>
  );
}

export function ConnectAiStep({
  activeProvider,
  strings,
  settingsStore,
  connectionStore,
  providerAdapter,
  onSettingsChange,
  onConnected,
  onStatusChange,
}: ConnectAiStepProps) {
  const [geminiKey, setGeminiKey] = useState('');
  const [geminiCheck, setGeminiCheck] = useState<CheckState>({ kind: 'idle' });
  const [geminiPermDenied, setGeminiPermDenied] = useState(false);

  const [moreOpen, setMoreOpen] = useState(false);
  const [moreProviderId, setMoreProviderId] = useState<ProviderId>('openrouter');
  const [moreApiKey, setMoreApiKey] = useState('');
  const [moreBaseUrl, setMoreBaseUrl] = useState('');
  const [moreCheck, setMoreCheck] = useState<CheckState>({ kind: 'idle' });
  const [morePermDenied, setMorePermDenied] = useState(false);
  const [chromeAiStatus, setChromeAiStatus] = useState<ChromeAiCardStatus>({ busy: false, error: false });

  const {
    chatGptSigningIn: chatGptBusy,
    chatGptErrorCode,
    oauthNotice,
    startChatGptSignIn: handleChatGptSignIn,
    cancelChatGptSignIn: handleChatGptCancel,
    startOpenRouterSignIn,
    connectProvider,
    connectChromeAi,
    resetOAuthNotice,
  } = useProviderConnect({
    settingsStore,
    connectionStore,
    providerAdapter,
    onAuthPending: (provider) => {
      if (provider === 'openrouter') setMoreOpen(true);
    },
    onAuthError: (provider) => {
      if (provider === 'openrouter') setMoreOpen(true);
    },
    onAuthSucceeded: ({ provider, fromWatch, settings }) => {
      onSettingsChange(settings);
      const saved = settings.connections[provider] ?? settings.provider;
      if (fromWatch && saved) onConnected(saved);
    },
  });

  const opts = strings.settings;
  const copy = strings.onboarding;
  const morePreset = getProviderPreset(moreProviderId);

  const checking =
    chatGptBusy ||
    oauthNotice === 'busy' ||
    geminiCheck.kind === 'checking' ||
    moreCheck.kind === 'checking' ||
    chromeAiStatus.busy;
  const hasError =
    Boolean(chatGptErrorCode) ||
    geminiCheck.kind === 'error' ||
    geminiPermDenied ||
    moreCheck.kind === 'error' ||
    morePermDenied ||
    oauthNotice === 'error' ||
    chromeAiStatus.error;

  const handleChromeAiReady = useCallback(async () => {
    const { settings: updated, config } = await connectChromeAi({ activate: true });
    onSettingsChange(updated);
    onConnected(updated.provider ?? config);
  }, [connectChromeAi, onSettingsChange, onConnected]);

  useEffect(() => {
    onStatusChange({ checking, error: hasError });
  }, [checking, hasError, onStatusChange]);

  const handleOpenRouterSignIn = async () => {
    setMorePermDenied(false);
    const result = await startOpenRouterSignIn();
    if (result.permissionDenied) {
      setMorePermDenied(true);
    }
  };

  const validateAndSave = async (
    providerId: ProviderId,
    rawKey: string,
    rawBaseUrl: string,
    setCheck: (next: CheckState) => void,
    setPermDenied: (next: boolean) => void,
    clearKey: () => void,
  ) => {
    const result = await connectProvider({
      providerId,
      apiKey: rawKey,
      baseUrl: rawBaseUrl,
      activate: true,
      onChecking: () => {
        setCheck({ kind: 'checking' });
        setPermDenied(false);
      },
    });
    if (!result.ok) {
      if (result.reason === 'permission-denied') {
        setPermDenied(true);
        setCheck({ kind: 'idle' });
      } else {
        setCheck({ kind: 'error', error: result.error });
      }
      return;
    }
    onSettingsChange(result.settings);
    clearKey();
    setCheck({ kind: 'ok' });
    onConnected(result.settings.provider ?? result.config);
  };

  return (
    <div className="flex flex-col gap-3.5 text-[13px]">
      {activeProvider && (
        <div
          role="status"
          data-sf-onboarding-connected="true"
          style={{
            backgroundColor: 'var(--sf-ok-soft)',
            borderColor: 'var(--sf-ok-border)',
            color: 'var(--sf-ok-text)',
          }}
          className="sf-pop-in flex items-center gap-2 rounded-xl border px-3 py-2.5 text-[12.5px] font-medium"
        >
          <span
            aria-hidden="true"
            style={{ backgroundColor: 'var(--sf-ok)', color: '#ffffff' }}
            className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
          >
            <span className="scale-75">
              <CheckIcon />
            </span>
          </span>
          <span className="truncate leading-snug">
            {copy.connectedStatus(
              getProviderPreset(activeProvider.id).name,
              formatModelDisplayName(activeProvider.model, activeProvider.cachedModels?.models),
            )}
          </span>
        </div>
      )}

      {/* Settings hides the ChatGPT sign-in once ChatGPT is connected; so does onboarding. */}
      {activeProvider?.id !== 'chatgpt' && (
        <>
          <div className="flex flex-col gap-1.5" data-sf-onboarding-chatgpt="true">
            <button
              type="button"
              data-oai-siwc-button=""
              disabled={chatGptBusy}
              onClick={() => void handleChatGptSignIn()}
              className="sf-chatgpt-btn flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full px-4 text-[14px] font-medium disabled:opacity-50"
            >
              <ChatGptIcon size={18} />
              <span>{chatGptBusy ? opts.chatgpt.signingIn : opts.chatgpt.continueButton}</span>
            </button>
            <p className="text-center text-[11.5px] text-[var(--sf-text-muted)]">{copy.chatgptHint}</p>
            {chatGptBusy && (
              <button
                type="button"
                onClick={() => void handleChatGptCancel()}
                className="self-center text-[12px] text-[var(--sf-text-muted)] underline hover:text-[var(--sf-text-strong)]"
              >
                {opts.chatgpt.cancelSignIn}
              </button>
            )}
            {chatGptErrorCode && (
              <p role="alert" className="text-[12px]" style={{ color: 'var(--sf-danger-text)' }}>
                {mapChatGptAuthError(chatGptErrorCode, strings)}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2.5 text-[11px] text-[var(--sf-text-faint)]">
            <span style={{ backgroundColor: 'var(--sf-border-subtle)' }} className="h-px flex-1" />
            <span>{copy.orDivider}</span>
            <span style={{ backgroundColor: 'var(--sf-border-subtle)' }} className="h-px flex-1" />
          </div>
        </>
      )}

      <div
        data-sf-onboarding-gemini="true"
        style={{
          backgroundColor: 'var(--sf-bg-subtle)',
          borderColor: 'var(--sf-border)',
        }}
        className="flex flex-col gap-2.5 rounded-xl border p-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              style={{
                backgroundColor: 'var(--sf-surface)',
                borderColor: 'var(--sf-border-subtle)',
                color: 'var(--sf-text-strong)',
              }}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
            >
              <ProviderGlyph providerId="gemini" size={14} />
            </span>
            <span className="text-[13.5px] font-semibold text-[var(--sf-text-strong)]">
              {copy.geminiTitle}
            </span>
            <span
              style={{ backgroundColor: 'var(--sf-ok-soft)', color: 'var(--sf-ok-text)' }}
              className="inline-flex h-[18px] items-center rounded-full px-2 text-[10.5px] font-medium"
            >
              {copy.geminiBadge}
            </span>
          </div>
          <a
            href={GEMINI_API_KEY_URL}
            target="_blank"
            rel="noopener noreferrer"
            data-sf-gemini-key-link="true"
            style={{ color: 'var(--sf-accent)' }}
            className="inline-flex items-center gap-1 text-[12px] font-medium underline-offset-2 hover:underline"
          >
            <span>{copy.geminiGetKey}</span>
            <ExternalLinkIcon />
          </a>
        </div>

        <ApiKeyCheckRow
          id="sf-onboarding-gemini-key"
          providerId="gemini"
          value={geminiKey}
          placeholder={getProviderPreset('gemini').apiKeyPlaceholder ?? opts.apiKeyPlaceholder}
          ariaLabel={`${copy.geminiTitle} ${opts.apiKeyLabel}`}
          surfaceBg
          checkState={geminiCheck}
          permDenied={geminiPermDenied}
          strings={strings}
          onChange={(value) => {
            setGeminiKey(value);
            setGeminiCheck({ kind: 'idle' });
            setGeminiPermDenied(false);
          }}
          onCheck={() =>
            void validateAndSave('gemini', geminiKey, '', setGeminiCheck, setGeminiPermDenied, () =>
              setGeminiKey(''),
            )
          }
        />
        <p data-sf-gemini-limit-note="true" className="text-[11.5px] leading-snug text-[var(--sf-text-muted)]">
          {copy.geminiLimitNote}
        </p>
      </div>

      <ChromeAiCard
        strings={strings}
        hideWhenUnavailable
        connected={activeProvider?.id === 'chrome-ai'}
        onReady={handleChromeAiReady}
        onStatusChange={setChromeAiStatus}
      />

      <div
        data-sf-onboarding-more="true"
        style={{ borderColor: 'var(--sf-border-subtle)', backgroundColor: 'var(--sf-surface)' }}
        className="overflow-hidden rounded-xl border"
      >
        <button
          type="button"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((prev) => !prev)}
          style={{ borderColor: moreOpen ? 'var(--sf-border-subtle)' : 'transparent' }}
          className="sf-accordion-trigger flex w-full cursor-pointer items-center justify-between gap-2 border-b px-3.5 py-2.5 text-left transition-[border-color,background-color] duration-200 hover:bg-[var(--sf-bg-subtle)]"
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[12.5px] font-semibold text-[var(--sf-text-strong)]">
              {copy.moreProviders}
            </span>
            <span className="truncate text-[11.5px] text-[var(--sf-text-faint)]">
              {MORE_PROVIDERS_HINT}
            </span>
          </div>
          <span className="shrink-0 text-[var(--sf-text-muted)]">
            <ChevronIcon open={moreOpen} />
          </span>
        </button>

        <Collapsible open={moreOpen}>
          <div className="flex flex-col gap-3 p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <ProviderPicker
                id="sf-onboarding-provider"
                value={moreProviderId}
                providers={MORE_PROVIDER_PRESETS}
                strings={strings}
                disabled={oauthNotice === 'busy'}
                onChange={(nextId) => {
                  const preset = getProviderPreset(nextId);
                  setMoreProviderId(nextId);
                  setMoreApiKey('');
                  setMoreBaseUrl(preset.needsBaseUrl ? (preset.defaultBaseUrl ?? '') : '');
                  setMoreCheck({ kind: 'idle' });
                  setMorePermDenied(false);
                  resetOAuthNotice();
                }}
              />
              {morePreset.supportsOAuth && (
                <button
                  type="button"
                  disabled={oauthNotice === 'busy'}
                  onClick={() => void handleOpenRouterSignIn()}
                  className="sf-btn-accent inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium disabled:opacity-50"
                >
                  <SparkIcon />
                  <span>{oauthNotice === 'busy' ? opts.signingIn : opts.signInOpenRouter}</span>
                </button>
              )}
            </div>

            {morePreset.supportsOAuth && oauthNotice === 'error' && (
              <p role="alert" className="text-[12px]" style={{ color: 'var(--sf-warn)' }}>
                {opts.oauthFailed}
              </p>
            )}

            <Collapsible open={morePreset.needsBaseUrl}>
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="sf-onboarding-base-url"
                  className="text-[12px] font-medium text-[var(--sf-text-muted)]"
                >
                  {opts.baseUrlLabel}
                </label>
                <input
                  id="sf-onboarding-base-url"
                  type="url"
                  value={moreBaseUrl}
                  placeholder={morePreset.defaultBaseUrl ?? opts.baseUrlPlaceholder}
                  onChange={(e) => {
                    setMoreBaseUrl(e.target.value);
                    setMoreCheck({ kind: 'idle' });
                  }}
                  style={FIELD_STYLE}
                  className={FIELD_CLASS}
                />
              </div>
            </Collapsible>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="sf-onboarding-api-key"
                className="text-[12px] font-medium text-[var(--sf-text-muted)]"
              >
                {opts.apiKeyLabel}
                {!morePreset.needsApiKey && (
                  <span className="ml-1.5 text-[11px] font-normal text-[var(--sf-text-faint)]">
                    ({opts.apiKeyOptional})
                  </span>
                )}
              </label>
              <ApiKeyCheckRow
                id="sf-onboarding-api-key"
                providerId={moreProviderId}
                value={moreApiKey}
                placeholder={morePreset.apiKeyPlaceholder ?? opts.apiKeyPlaceholder}
                checkState={moreCheck}
                permDenied={morePermDenied}
                strings={strings}
                onChange={(value) => {
                  setMoreApiKey(value);
                  setMoreCheck({ kind: 'idle' });
                  setMorePermDenied(false);
                }}
                onCheck={() =>
                  void validateAndSave(
                    moreProviderId,
                    moreApiKey,
                    moreBaseUrl,
                    setMoreCheck,
                    setMorePermDenied,
                    () => setMoreApiKey(''),
                  )
                }
              />
            </div>
          </div>
        </Collapsible>
      </div>
    </div>
  );
}
