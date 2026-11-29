import { useState } from 'react';
import type { ProviderId } from '@/src/core/contracts';
import { ChromeAiCard } from '@/src/ui/components/ChromeAiCard';
import { ProviderPicker } from '@/src/ui/components/ProviderPicker';
import {
  ChatGptIcon,
  ChevronIcon,
  EyeIcon,
  EyeOffIcon,
  SparkIcon,
} from '@/src/ui/components/icons';
import { Collapsible, FIELD_CLASS, FIELD_STYLE, IconButton } from '@/src/ui/components/primitives';
import { formatProviderError, type UiStrings } from '@/src/ui/i18n';
import { OTHER_PROVIDER_PRESETS, getProviderPreset } from '@/src/ui/provider-adapter';
import type { CheckState } from './state';

export interface AddConnectionDraft {
  providerId: ProviderId;
  apiKey: string;
  baseUrl: string;
}

export interface AddConnectionSectionProps {
  open: boolean;
  animate?: boolean;
  onToggleOpen: () => void;
  showChatGptButton: boolean;
  chatGptBusy: 'idle' | 'signing-in' | 'signing-out';
  chatGptError: string | null;
  chatGptNotice: string | null;
  form: AddConnectionDraft;
  checkState: CheckState;
  oauthNotice: 'idle' | 'busy' | 'ok' | 'error';
  permissionDenied: boolean;
  strings: UiStrings;
  onChatGptSignIn: () => void;
  onChatGptCancel: () => void;
  onProviderChange: (id: ProviderId) => void;
  onFormChange: (patch: Partial<AddConnectionDraft>) => void;
  onOpenRouterSignIn: () => void;
  onCheckAndSave: () => void;
  onChromeAiReady: () => Promise<void> | void;
  isChromeAiConnected?: boolean;
}

export function AddConnectionSection({
  open,
  animate = true,
  onToggleOpen,
  showChatGptButton,
  chatGptBusy,
  chatGptError,
  chatGptNotice,
  form,
  checkState,
  oauthNotice,
  permissionDenied,
  strings,
  onChatGptSignIn,
  onChatGptCancel,
  onProviderChange,
  onFormChange,
  onOpenRouterSignIn,
  onCheckAndSave,
  onChromeAiReady,
  isChromeAiConnected = false,
}: AddConnectionSectionProps) {
  const [showKey, setShowKey] = useState(false);
  const opts = strings.settings;
  const connCopy = opts.connections;
  const chatGptCopy = opts.chatgpt;
  const displayedId: ProviderId = form.providerId === 'chatgpt' ? 'gemini' : form.providerId;
  const preset = getProviderPreset(displayedId);
  const isChromeAi = displayedId === 'chrome-ai';

  return (
    <section
      data-sf-add-connection="true"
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
        onClick={onToggleOpen}
        style={{ borderColor: open ? 'var(--sf-border-subtle)' : 'transparent' }}
        className="sf-accordion-trigger flex w-full cursor-pointer items-center justify-between gap-2 border-b px-3.5 py-2.5 text-left transition-[border-color,background-color] duration-200 hover:bg-[var(--sf-bg-subtle)]"
      >
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[12px] font-semibold uppercase tracking-wide text-[var(--sf-text-muted)]">
            {connCopy.addSectionTitle}
          </span>
          <span className="truncate text-[11.5px] text-[var(--sf-text-faint)]">
            {connCopy.addSectionSubtitle}
          </span>
        </div>
        <span className="shrink-0 text-[var(--sf-text-muted)]">
          <ChevronIcon open={open} />
        </span>
      </button>

      <Collapsible open={open} animate={animate}>
        <div className="flex min-w-0 flex-col gap-3.5 p-3.5 text-[13px]">
          {showChatGptButton && (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                data-oai-siwc-button=""
                disabled={chatGptBusy !== 'idle'}
                onClick={onChatGptSignIn}
                className="sf-chatgpt-btn flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full px-4 text-[14px] font-medium disabled:opacity-50"
              >
                <ChatGptIcon size={18} />
                <span>
                  {chatGptBusy === 'signing-in' ? chatGptCopy.signingIn : chatGptCopy.continueButton}
                </span>
              </button>
              {chatGptBusy === 'signing-in' && (
                <button
                  type="button"
                  className="self-center text-[12.5px] text-[var(--sf-text-muted)] underline hover:text-[var(--sf-text-strong)]"
                  onClick={onChatGptCancel}
                >
                  {chatGptCopy.cancelSignIn}
                </button>
              )}
              {chatGptError && (
                <p role="alert" className="text-[12px]" style={{ color: 'var(--sf-danger)' }}>
                  {chatGptError}
                </p>
              )}
              {chatGptNotice && (
                <p role="status" className="text-[12px]" style={{ color: 'var(--sf-warn)' }}>
                  {chatGptNotice}
                </p>
              )}
              <div className="flex items-center gap-2.5 pt-0.5 text-[11px] text-[var(--sf-text-faint)]">
                <span
                  style={{ backgroundColor: 'var(--sf-border-subtle)' }}
                  className="h-px flex-1"
                />
                <span>{connCopy.orWithApiKey}</span>
                <span
                  style={{ backgroundColor: 'var(--sf-border-subtle)' }}
                  className="h-px flex-1"
                />
              </div>
            </div>
          )}

          <div className="flex min-w-0 flex-col">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="sf-provider" className="text-[12px] font-medium text-[var(--sf-text-muted)]">
                {opts.providerLabel}
              </label>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <ProviderPicker
                  id="sf-provider"
                  value={displayedId}
                  providers={OTHER_PROVIDER_PRESETS}
                  strings={strings}
                  disabled={oauthNotice === 'busy'}
                  onChange={onProviderChange}
                />
                {preset.supportsOAuth && (
                  <button
                    type="button"
                    disabled={oauthNotice === 'busy'}
                    onClick={onOpenRouterSignIn}
                    className="sf-btn-accent inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <SparkIcon />
                    <span>{oauthNotice === 'busy' ? opts.signingIn : opts.signInOpenRouter}</span>
                  </button>
                )}
              </div>
              {preset.supportsOAuth && oauthNotice === 'ok' && (
                <p className="text-[12px]" style={{ color: 'var(--sf-ok-text)' }}>
                  {opts.oauthConnected}
                </p>
              )}
              {preset.supportsOAuth && oauthNotice === 'error' && (
                <p className="text-[12px]" style={{ color: 'var(--sf-warn)' }}>
                  {opts.oauthFailed}
                </p>
              )}
            </div>

            <Collapsible open={!isChromeAi && preset.needsBaseUrl} animate={animate}>
              <div className="flex min-w-0 flex-col gap-1.5 pt-3.5">
                <label htmlFor="sf-base-url" className="text-[12px] font-medium text-[var(--sf-text-muted)]">
                  {opts.baseUrlLabel}
                </label>
                <input
                  id="sf-base-url"
                  type="url"
                  value={form.baseUrl}
                  placeholder={preset.defaultBaseUrl ?? opts.baseUrlPlaceholder}
                  onChange={(e) => onFormChange({ baseUrl: e.target.value })}
                  style={FIELD_STYLE}
                  className={FIELD_CLASS}
                />
              </div>
            </Collapsible>
          </div>

          {isChromeAi ? (
            <ChromeAiCard
              strings={strings}
              connected={isChromeAiConnected}
              onReady={onChromeAiReady}
            />
          ) : (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="sf-api-key" className="text-[12px] font-medium text-[var(--sf-text-muted)]">
                {opts.apiKeyLabel}
                {!preset.needsApiKey && (
                  <span className="ml-1.5 text-[11px] font-normal text-[var(--sf-text-faint)]">
                    ({opts.apiKeyOptional})
                  </span>
                )}
              </label>
              <div className="flex min-w-0 items-center gap-2">
                <div style={FIELD_STYLE} className="sf-field-focus flex h-9 min-w-0 flex-1 items-center rounded-lg border pr-1.5">
                  <input
                    id="sf-api-key"
                    type={showKey ? 'text' : 'password'}
                    autoComplete="off"
                    value={form.apiKey}
                    placeholder={preset.apiKeyPlaceholder ?? opts.apiKeyPlaceholder}
                    onChange={(e) => onFormChange({ apiKey: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && checkState.kind !== 'checking') {
                        e.preventDefault();
                        onCheckAndSave();
                      }
                    }}
                    className="h-full min-w-0 flex-1 bg-transparent px-2.5 font-mono text-[12px] text-[var(--sf-text-strong)] outline-none"
                  />
                  <IconButton
                    label={showKey ? opts.hideKey : opts.showKey}
                    onClick={() => setShowKey((v) => !v)}
                  >
                    {showKey ? <EyeOffIcon /> : <EyeIcon />}
                  </IconButton>
                </div>
                <button
                  type="button"
                  disabled={checkState.kind === 'checking'}
                  onClick={onCheckAndSave}
                  className="sf-btn-primary h-9 shrink-0 cursor-pointer rounded-lg px-3.5 text-[12px] font-medium disabled:opacity-50"
                >
                  {checkState.kind === 'checking' ? opts.checking : opts.checkConnection}
                </button>
              </div>

              {permissionDenied && (
                <p role="alert" className="text-[12px]" style={{ color: 'var(--sf-danger-text)' }}>
                  {opts.permissionDenied}
                </p>
              )}
              {checkState.kind === 'error' && (
                <p role="alert" className="text-[12px]" style={{ color: 'var(--sf-danger-text)' }}>
                  {formatProviderError(checkState.error, strings, { providerId: displayedId })}
                </p>
              )}
            </div>
          )}
        </div>
      </Collapsible>
    </section>
  );
}
