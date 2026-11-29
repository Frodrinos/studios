import { useEffect } from 'react';
import type { ConsentState, ModelInfo, ProviderConfig, ProviderId } from '@/src/core/contracts';
import { credentialsUnreadable } from '@/src/core/settings-credentials';
import type { ChatGptUsageSnapshot } from '@/src/providers/chatgpt-usage';
import {
  formatGeminiShortModelName,
  getActiveExhaustedGeminiModels,
  type GeminiQuotaSnapshot,
} from '@/src/providers/gemini-fallback';
import { ChatGptLimitsButton } from '@/src/ui/components/ChatGptLimitsButton';
import { ModelPicker } from '@/src/ui/components/ModelPicker';
import { ProviderGlyph, TrashIcon } from '@/src/ui/components/icons';
import { Toggle } from '@/src/ui/components/primitives';
import { formatUsageSummary, type UiStrings } from '@/src/ui/i18n';
import { getProviderPreset } from '@/src/ui/provider-adapter';
import { getChatGptLimitDisplay } from '@/src/ui/usage-store';

function maskApiKey(apiKey?: string): string {
  const trimmed = apiKey?.trim() ?? '';
  if (!trimmed) return '';
  return `••••${trimmed.slice(-4)}`;
}

export interface ConnectionCardProps {
  config: ProviderConfig;
  active: boolean;
  accountLabel?: string;
  accountNeedsReconnect?: boolean;
  usage?: ChatGptUsageSnapshot;
  geminiQuota?: GeminiQuotaSnapshot;
  nowMs?: number;
  showWelcome?: boolean;
  models: ReadonlyArray<ModelInfo>;
  loadingModels: boolean;
  modelsError?: string | null;
  busy?: boolean;
  signingOut?: boolean;
  consent?: ConsentState;
  strings: UiStrings;
  onActivate: () => void;
  onModelChange: (model: string) => void;
  onAutoFallbackChange?: (enabled: boolean) => void;
  onLoadModels: () => void;
  onDismissWelcome?: () => void;
  onSignOut?: () => void;
  onOpenConsent?: () => void;
  onWithdrawConsent?: () => void;
  onRequestDelete: () => void;
}

export function ConnectionCard({
  config,
  active,
  accountLabel,
  accountNeedsReconnect,
  usage,
  geminiQuota,
  nowMs = 0,
  showWelcome = false,
  models,
  loadingModels,
  modelsError = null,
  busy = false,
  signingOut = false,
  consent,
  strings,
  onActivate,
  onModelChange,
  onAutoFallbackChange,
  onLoadModels,
  onDismissWelcome,
  onSignOut,
  onOpenConsent,
  onWithdrawConsent,
  onRequestDelete,
}: ConnectionCardProps) {
  const opts = strings.settings;
  const connCopy = opts.connections;
  const chatGptCopy = opts.chatgpt;
  const preset = getProviderPreset(config.id);
  const isChatGpt = config.id === 'chatgpt';
  const isGemini = config.id === 'gemini';
  const isChromeAi = config.id === 'chrome-ai';
  const needsReconnect = credentialsUnreadable(config) || accountNeedsReconnect;
  const geminiExhaustion = isGemini ? getActiveExhaustedGeminiModels(geminiQuota, nowMs) : null;
  const geminiResetMs = geminiExhaustion ? Math.max(60_000, geminiExhaustion.resetAt - nowMs) : 0;

  const credentialSubtitle = isChatGpt
    ? accountLabel || chatGptCopy.accountFallback
    : isChromeAi
      ? opts.chromeAi.cardSubtitle
      : config.apiKey?.trim()
        ? maskApiKey(config.apiKey)
        : config.baseUrl?.trim() || preset.defaultBaseUrl || '';

  const isMonospaceSubtitle = !isChatGpt && !isChromeAi && Boolean(credentialSubtitle);

  const todayTokens = usage ? usage.today.inputTokens + usage.today.outputTokens : 0;
  const todaySummary = usage ? formatUsageSummary(usage.today.answers, todayTokens, strings) : null;
  const limitDisplay = getChatGptLimitDisplay(usage?.rateLimit, nowMs);
  const radioLabel = active ? connCopy.activeLabel : connCopy.makeActive;

  const pickerId = isChatGpt ? 'sf-chatgpt-model' : `sf-model-${config.id}`;

  return (
    <article
      data-sf-connection-card={config.id}
      data-sf-connection-active={active ? 'true' : 'false'}
      className="sf-enter sf-connection-card flex min-w-0 shrink-0 flex-col gap-3 rounded-xl p-3.5 text-[13px]"
    >
      {needsReconnect && (
        <p role="alert" className="text-[var(--sf-danger-text)]">{strings.providerDetails.credentialsUnavailable}</p>
      )}
      {!needsReconnect && isChatGpt && showWelcome && onDismissWelcome && (
        <div
          role="status"
          style={{
            backgroundColor: 'var(--sf-accent-soft)',
            borderColor: 'var(--sf-border)',
          }}
          className="flex flex-col gap-2 rounded-lg border p-3"
        >
          <div className="flex items-start gap-2">
            <span style={{ color: 'var(--sf-text-strong)' }} className="mt-0.5 shrink-0">
              <ProviderGlyph providerId="chatgpt" size={16} />
            </span>
            <div className="flex flex-col gap-0.5">
              <p className="text-[13px] font-semibold text-[var(--sf-text-strong)]">
                {chatGptCopy.welcomeTitle}
              </p>
              <p className="text-[12px] leading-relaxed text-[var(--sf-text-muted)]">
                {chatGptCopy.welcomeBody}
              </p>
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onDismissWelcome}
              className="sf-btn-primary h-7 cursor-pointer rounded-lg px-3 text-[12px] font-medium"
            >
              {chatGptCopy.gotIt}
            </button>
          </div>
        </div>
      )}

      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span
            style={{
              backgroundColor: 'var(--sf-bg-subtle)',
              borderColor: 'var(--sf-border-subtle)',
              color: 'var(--sf-text-strong)',
            }}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
          >
            <ProviderGlyph providerId={config.id} size={15} />
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-[13.5px] font-semibold leading-tight text-[var(--sf-text-strong)]">
              {preset.name}
            </span>
            {credentialSubtitle && (
              <span
                title={credentialSubtitle}
                className={`truncate text-[11.5px] leading-snug text-[var(--sf-text-muted)] ${
                  isMonospaceSubtitle ? 'font-mono' : ''
                }`}
              >
                {credentialSubtitle}
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          role="radio"
          aria-checked={active}
          aria-label={`${preset.name}: ${radioLabel}`}
          disabled={busy}
          onClick={onActivate}
          style={{
            backgroundColor: active ? 'var(--sf-accent-soft)' : 'transparent',
            borderColor: active ? 'var(--sf-accent)' : 'var(--sf-border)',
            color: active ? 'var(--sf-accent)' : 'var(--sf-text-muted)',
          }}
          className="sf-btn-tactile inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium hover:opacity-90 disabled:opacity-50"
        >
          <span
            aria-hidden="true"
            style={{
              borderColor: active ? 'var(--sf-accent)' : 'var(--sf-text-faint)',
            }}
            className="sf-radio-ring flex h-3.5 w-3.5 items-center justify-center rounded-full border"
          >
            <span
              data-sf-active={active ? 'true' : 'false'}
              style={{ backgroundColor: 'var(--sf-accent)' }}
              className="sf-radio-dot h-2 w-2 rounded-full"
            />
          </span>
          <span>{radioLabel}</span>
        </button>
      </div>

      {/* Without current consent the connection stays saved but reads nothing. */}
      {consent && consent !== 'granted' && (
        <div
          data-sf-connection-consent={consent}
          style={{ backgroundColor: 'var(--sf-warn-soft)' }}
          className="flex items-center justify-between gap-2 rounded-lg py-1 pr-1 pl-2.5 text-[11.5px]"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--sf-warn)]">
            <span aria-hidden="true" style={{ backgroundColor: 'var(--sf-warn)' }} className="h-1.5 w-1.5 shrink-0 rounded-full" />
            {consent === 'outdated' ? strings.consent.outdatedBadge : strings.consent.missingBadge}
          </span>
          {onOpenConsent && (
            <button
              type="button"
              data-sf-open-consent={config.id}
              disabled={busy}
              onClick={onOpenConsent}
              className="sf-btn-accent h-6 shrink-0 cursor-pointer rounded-md px-2.5 text-[11.5px] font-medium disabled:opacity-50"
            >
              {strings.consent.allow}
            </button>
          )}
        </div>
      )}

      {isChatGpt && todaySummary && (
        <div
          data-sf-chatgpt-usage="true"
          style={{
            backgroundColor: 'var(--sf-bg-subtle)',
            borderColor: 'var(--sf-border-subtle)',
          }}
          className="flex flex-col gap-2 rounded-lg border p-2.5 text-[12px]"
        >
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--sf-text-muted)]">{strings.usage.todayLabel}</span>
              <span className="font-medium tabular-nums text-[var(--sf-text-strong)]">
                {todaySummary}
              </span>
            </div>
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
          </div>
          <ChatGptLimitsButton label={strings.usage.viewLimitsButton} fullWidth />
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={pickerId} className="text-[12px] font-medium text-[var(--sf-text-muted)]">
            {opts.modelLabel}
          </label>
          {!isChromeAi && (
            <button
              type="button"
              disabled={loadingModels || busy}
              onClick={onLoadModels}
              style={{ color: 'var(--sf-accent)' }}
              className="text-[11.5px] font-medium hover:underline disabled:opacity-50"
            >
              {loadingModels ? opts.loadingModels : opts.loadModels}
            </button>
          )}
        </div>
        <ModelPicker
          id={pickerId}
          value={config.model}
          models={models}
          providerId={config.id}
          strings={strings}
          loading={loadingModels}
          error={modelsError}
          disabled={busy}
          onChange={onModelChange}
          onRetry={onLoadModels}
        />
        {modelsError && (
          <p role="alert" className="text-[12px] leading-snug" style={{ color: 'var(--sf-danger-text)' }}>
            {modelsError}
          </p>
        )}
      </div>

      {/* Gemini free tier: automatic fallback and the models used up today */}
      {isGemini && (
        <div className="flex flex-col gap-2">
          {geminiExhaustion && (
            <div
              data-sf-gemini-exhausted="true"
              style={{
                backgroundColor: 'var(--sf-warn-soft)',
                borderColor: 'var(--sf-border-subtle)',
                color: 'var(--sf-warn)',
              }}
              className="rounded-lg border px-2.5 py-1.5 text-[11.5px] leading-snug"
            >
              {connCopy.geminiExhausted(
                geminiExhaustion.models.map(formatGeminiShortModelName).join(', '),
                strings.usage.formatDuration(geminiResetMs),
              )}
            </div>
          )}
          {onAutoFallbackChange && (
            <Toggle
              label={connCopy.geminiAutoFallback}
              checked={config.autoFallback !== false}
              onChange={onAutoFallbackChange}
            />
          )}
        </div>
      )}

      <div
        style={{ borderColor: 'var(--sf-border-subtle)' }}
        className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {isChatGpt && onSignOut && (
            <button
              type="button"
              disabled={busy || signingOut}
              onClick={onSignOut}
              style={{ borderColor: 'var(--sf-border)', color: 'var(--sf-text-muted)' }}
              className="h-7 cursor-pointer rounded-lg border px-2.5 text-[11.5px] font-medium transition-opacity hover:opacity-85 disabled:opacity-50"
            >
              {signingOut ? chatGptCopy.signingOut : chatGptCopy.signOut}
            </button>
          )}
          {consent === 'granted' && onWithdrawConsent && (
            <button
              type="button"
              data-sf-withdraw-consent={config.id}
              disabled={busy}
              onClick={onWithdrawConsent}
              style={{ borderColor: 'var(--sf-border)', color: 'var(--sf-text-muted)' }}
              className="h-7 cursor-pointer rounded-lg border px-2.5 text-[11.5px] font-medium transition-opacity hover:opacity-85 disabled:opacity-50"
            >
              {strings.consent.withdraw}
            </button>
          )}
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onRequestDelete}
          style={{ color: 'var(--sf-danger)' }}
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-[11.5px] font-medium transition-colors hover:bg-[var(--sf-danger-soft)] disabled:opacity-50"
        >
          <TrashIcon size={12} />
          <span>{connCopy.deleteData}</span>
        </button>
      </div>
    </article>
  );
}

export function DeleteConnectionDialog({
  providerId,
  deleting,
  strings,
  onCancel,
  onConfirm,
}: {
  providerId: ProviderId;
  deleting: boolean;
  strings: UiStrings;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const copy = strings.settings.connections;
  const providerName = getProviderPreset(providerId).name;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleting) {
        event.preventDefault();
        onCancel();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [deleting, onCancel]);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="sf-delete-dialog-title"
      aria-describedby="sf-delete-dialog-body"
      data-sf-delete-dialog={providerId}
      className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !deleting) onCancel();
      }}
    >
      <div
        style={{
          backgroundColor: 'var(--sf-surface)',
          borderColor: 'var(--sf-border)',
          boxShadow: 'var(--sf-shadow)',
          color: 'var(--sf-text)',
        }}
        className="sf-pop-in flex w-full max-w-[340px] flex-col gap-3 rounded-xl border p-4 font-sans"
      >
        <div className="flex flex-col gap-1">
          <h3
            id="sf-delete-dialog-title"
            className="text-[14px] font-semibold text-[var(--sf-text-strong)]"
          >
            {copy.deleteConfirmTitle}
          </h3>
          <p
            id="sf-delete-dialog-body"
            className="text-[12.5px] leading-relaxed text-[var(--sf-text-muted)]"
          >
            {copy.deleteConfirmBody(providerName)}
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            style={{
              borderColor: 'var(--sf-border)',
              color: 'var(--sf-text-strong)',
            }}
            className="h-8 rounded-lg border px-3 text-[12px] font-medium transition-opacity hover:opacity-85 disabled:opacity-50"
          >
            {copy.deleteConfirmCancel}
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            style={{
              backgroundColor: 'var(--sf-danger)',
              color: '#ffffff',
            }}
            className="h-8 rounded-lg px-3 text-[12px] font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {deleting ? copy.deletingData : copy.deleteConfirmAction}
          </button>
        </div>
      </div>
    </div>
  );
}
