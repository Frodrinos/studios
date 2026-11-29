import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProviderError } from '@/src/core/contracts';
import {
  CHROME_AI_DOWNLOADING,
  CHROME_AI_NOT_DOWNLOADED,
  getChromeAiAvailability,
  type ChromeAiAvailability,
} from '@/src/providers/chrome-ai';
import { CheckIcon, ExternalLinkIcon, ProviderGlyph } from '@/src/ui/components/icons';
import { formatProviderError, type UiStrings } from '@/src/ui/i18n';

export const CHROME_AI_OFFICIAL_URL = 'https://chrome.dev/web-ai-demos/prompt-api-playground/';
export const CHROME_AI_DOCS_URL = 'https://developer.chrome.com/docs/ai/get-started';

export interface ChromeAiCardStatus {
  busy: boolean;
  error: boolean;
}

export interface ChromeAiCardProps {
  strings: UiStrings;
  /** Onboarding: render nothing while checking or when Chrome built-in AI is unavailable. */
  hideWhenUnavailable?: boolean;
  /** True when Chrome built-in AI is already the active connection. */
  connected?: boolean;
  /** Called once Gemini Nano is available, so the caller saves the connection. */
  onReady: () => Promise<void> | void;
  /** Reports busy and error states, for the onboarding mascot. */
  onStatusChange?: (status: ChromeAiCardStatus) => void;
}

type CardPhase = 'idle' | 'checking' | 'saving';

export function ChromeAiCard({
  strings,
  hideWhenUnavailable = false,
  connected = false,
  onReady,
  onStatusChange,
}: ChromeAiCardProps) {
  const [availability, setAvailability] = useState<'checking' | ChromeAiAvailability>('checking');
  const [phase, setPhase] = useState<CardPhase>('idle');
  const [error, setError] = useState<ProviderError | null>(null);
  const [downloadingRechecked, setDownloadingRechecked] = useState(false);

  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const autoRecheckInFlightRef = useRef(false);
  const checkSeqRef = useRef(0);
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  const copy = strings.settings.chromeAi;

  useEffect(() => {
    mountedRef.current = true;
    const seq = ++checkSeqRef.current;

    void getChromeAiAvailability().then((state) => {
      if (!mountedRef.current || checkSeqRef.current !== seq) return;
      setAvailability(state);
    });

    return () => {
      mountedRef.current = false;
    };
  }, []);

  const silentRefresh = useCallback(() => {
    if (busyRef.current || autoRecheckInFlightRef.current) return;
    autoRecheckInFlightRef.current = true;
    const seq = ++checkSeqRef.current;

    void getChromeAiAvailability()
      .then((next) => {
        if (!mountedRef.current || checkSeqRef.current !== seq) return;
        setAvailability(next);
        if (next !== 'downloadable') {
          setError(null);
        }
        if (next !== 'downloading') {
          setDownloadingRechecked(false);
        }
      })
      .finally(() => {
        autoRecheckInFlightRef.current = false;
      });
  }, []);

  const shouldAutoRecheck =
    availability === 'downloadable' || availability === 'downloading' || availability === 'unavailable';

  useEffect(() => {
    if (!shouldAutoRecheck) return;

    const handleFocus = () => {
      silentRefresh();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        silentRefresh();
      }
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [shouldAutoRecheck, silentRefresh]);

  const busy = phase === 'checking' || phase === 'saving';
  const hasError = Boolean(error);

  useEffect(() => {
    onStatusChange?.({ busy, error: hasError });
  }, [busy, hasError, onStatusChange]);

  const handleCheckAndConnect = async () => {
    if (busyRef.current || availability === 'checking' || availability === 'unavailable') return;
    const prevAvailability = availability;
    const seq = ++checkSeqRef.current;
    busyRef.current = true;
    setPhase('checking');
    setError(null);
    setDownloadingRechecked(false);

    const next = await getChromeAiAvailability();
    if (!mountedRef.current || checkSeqRef.current !== seq) {
      busyRef.current = false;
      return;
    }

    setAvailability(next);

    if (next !== 'available') {
      busyRef.current = false;
      setPhase('idle');
      if (next === 'downloadable') {
        setError({ code: 'bad-request', reason: 'chrome-ai-not-downloaded', message: CHROME_AI_NOT_DOWNLOADED });
      } else if (next === 'downloading' && prevAvailability === 'downloading') {
        setDownloadingRechecked(true);
      }
      return;
    }

    setPhase('saving');
    try {
      await onReadyRef.current();
    } catch {
      if (mountedRef.current) {
        setError({ code: 'unknown', message: 'Failed to save connection.' });
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setPhase('idle');
    }
  };

  const handleRecheck = async () => {
    if (busyRef.current || availability !== 'unavailable') return;
    const seq = ++checkSeqRef.current;
    busyRef.current = true;
    setPhase('checking');
    setError(null);
    setDownloadingRechecked(false);

    const next = await getChromeAiAvailability();
    busyRef.current = false;
    if (!mountedRef.current || checkSeqRef.current !== seq) return;
    setAvailability(next);
    setPhase('idle');
  };

  if (hideWhenUnavailable && (availability === 'checking' || availability === 'unavailable')) {
    return null;
  }

  return (
    <div
      data-sf-chrome-ai-card="true"
      data-sf-chrome-ai-state={availability}
      style={{
        backgroundColor: 'var(--sf-bg-subtle)',
        borderColor: 'var(--sf-border)',
      }}
      className="flex min-w-0 flex-col gap-2.5 rounded-xl border p-3.5"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          style={{
            backgroundColor: 'var(--sf-surface)',
            borderColor: 'var(--sf-border-subtle)',
            color: 'var(--sf-text-strong)',
          }}
          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
        >
          <ProviderGlyph providerId="chrome-ai" size={14} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="min-w-0 text-[13.5px] font-semibold leading-tight text-[var(--sf-text-strong)]">
            {copy.title}
          </span>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span
              style={{ backgroundColor: 'var(--sf-ok-soft)', color: 'var(--sf-ok-text)' }}
              className="inline-flex h-[18px] max-w-full shrink-0 items-center rounded-full px-2 text-[10.5px] font-medium leading-none"
            >
              {copy.badge}
            </span>
            {connected && phase === 'idle' && (
              <span
                style={{ color: 'var(--sf-ok-text)' }}
                className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium leading-none"
              >
                <span className="flex shrink-0 items-center" aria-hidden="true">
                  <CheckIcon />
                </span>
                <span>{copy.connectedLabel}</span>
              </span>
            )}
          </div>
        </div>
      </div>

      <p className="min-w-0 text-[12px] leading-snug text-[var(--sf-text-muted)]">{copy.description}</p>

      {availability === 'checking' && (
        <div
          style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border-subtle)' }}
          className="sf-pulse h-9 w-full rounded-lg border"
        />
      )}

      {availability === 'unavailable' && (
        <div
          style={{
            backgroundColor: 'var(--sf-surface)',
            borderColor: 'var(--sf-border-subtle)',
          }}
          className="flex min-w-0 flex-col gap-2.5 rounded-lg border p-3"
        >
          <p
            data-sf-chrome-ai-unavailable="true"
            className="min-w-0 text-[12px] leading-snug text-[var(--sf-text-muted)]"
          >
            {copy.unavailableInSettings}
          </p>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <a
              href={CHROME_AI_DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-sf-chrome-ai-docs-link="true"
              style={{ color: 'var(--sf-accent)' }}
              className="inline-flex min-w-0 items-center gap-1 text-[12px] font-medium underline-offset-2 hover:underline"
            >
              <span>{copy.docsLink}</span>
              <span className="flex shrink-0 items-center" aria-hidden="true">
                <ExternalLinkIcon />
              </span>
            </a>
            <button
              type="button"
              data-sf-chrome-ai-recheck="true"
              disabled={busy}
              onClick={() => void handleRecheck()}
              style={{
                backgroundColor: 'var(--sf-bg-subtle)',
                borderColor: 'var(--sf-border)',
                color: 'var(--sf-text-strong)',
              }}
              className="sf-btn-tactile h-8 shrink-0 cursor-pointer rounded-lg border px-3 text-[12px] font-medium hover:border-[var(--sf-border-hover)] disabled:opacity-50"
            >
              {phase === 'checking' ? copy.checkingButton : copy.recheckButton}
            </button>
          </div>
        </div>
      )}

      {availability === 'downloadable' && (
        <div className="flex min-w-0 flex-col gap-2.5">
          <div
            style={{
              backgroundColor: 'var(--sf-surface)',
              borderColor: 'var(--sf-border-subtle)',
            }}
            className="flex min-w-0 flex-col gap-2.5 rounded-lg border p-3"
          >
            <p className="min-w-0 text-[12px] leading-relaxed text-[var(--sf-text)]">
              {copy.downloadableHint}
            </p>
            <a
              href={CHROME_AI_OFFICIAL_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-sf-chrome-ai-official-link="true"
              className="sf-btn-accent flex min-h-9 w-full min-w-0 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-center text-[12.5px] font-medium no-underline"
            >
              <span className="min-w-0">{copy.officialLink}</span>
              <span className="flex shrink-0 items-center" aria-hidden="true">
                <ExternalLinkIcon />
              </span>
            </a>
            <a
              href={CHROME_AI_DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-sf-chrome-ai-docs-link="true"
              className="inline-flex min-w-0 items-center gap-1 self-start text-[11.5px] font-medium text-[var(--sf-text-muted)] underline-offset-2 hover:text-[var(--sf-accent)] hover:underline"
            >
              <span>{copy.docsLink}</span>
              <span className="flex shrink-0 items-center" aria-hidden="true">
                <ExternalLinkIcon />
              </span>
            </a>
          </div>
          <button
            type="button"
            data-sf-chrome-ai-action="true"
            disabled={busy}
            onClick={() => void handleCheckAndConnect()}
            className="sf-btn-primary flex h-9 w-full min-w-0 cursor-pointer items-center justify-center rounded-lg px-3.5 text-[12.5px] font-medium disabled:opacity-50"
          >
            {phase === 'checking'
              ? copy.checkingButton
              : phase === 'saving'
                ? copy.connecting
                : copy.checkButton}
          </button>
        </div>
      )}

      {availability === 'downloading' && (
        <div className="flex min-w-0 flex-col gap-2.5">
          <div
            role="status"
            data-sf-chrome-ai-downloading="true"
            style={{
              backgroundColor: 'var(--sf-surface)',
              borderColor: 'var(--sf-border-subtle)',
            }}
            className="flex min-w-0 items-start gap-2.5 rounded-lg border p-3"
          >
            <span
              aria-hidden="true"
              style={{ backgroundColor: 'var(--sf-accent)' }}
              className="sf-pulse mt-1.5 h-2 w-2 shrink-0 rounded-full"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="min-w-0 text-[12px] leading-relaxed text-[var(--sf-text)]">
                {copy.downloadingHint}
              </p>
              {downloadingRechecked && (
                <p className="min-w-0 text-[11.5px] leading-snug text-[var(--sf-text-muted)]">
                  {formatProviderError(
                    { code: 'bad-request', reason: 'chrome-ai-downloading', message: CHROME_AI_DOWNLOADING },
                    strings,
                    { providerId: 'chrome-ai' },
                  )}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            data-sf-chrome-ai-action="true"
            disabled={busy}
            onClick={() => void handleCheckAndConnect()}
            className="sf-btn-primary flex h-9 w-full min-w-0 cursor-pointer items-center justify-center rounded-lg px-3.5 text-[12.5px] font-medium disabled:opacity-50"
          >
            {phase === 'checking'
              ? copy.checkingButton
              : phase === 'saving'
                ? copy.connecting
                : copy.checkButton}
          </button>
        </div>
      )}

      {availability === 'available' && (
        <div className="flex min-w-0 flex-col gap-2">
          <p
            data-sf-chrome-ai-ready="true"
            style={{ color: 'var(--sf-ok-text)' }}
            className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium leading-snug"
          >
            <span
              aria-hidden="true"
              style={{ backgroundColor: 'var(--sf-ok)' }}
              className="h-1.5 w-1.5 shrink-0 rounded-full"
            />
            <span className="min-w-0">{copy.readyLabel}</span>
          </p>
          <button
            type="button"
            data-sf-chrome-ai-action="true"
            disabled={busy}
            onClick={() => void handleCheckAndConnect()}
            className="sf-btn-primary flex h-9 w-full min-w-0 cursor-pointer items-center justify-center rounded-lg px-3.5 text-[12.5px] font-medium disabled:opacity-50"
          >
            {phase === 'checking'
              ? copy.checkingButton
              : phase === 'saving'
                ? copy.connecting
                : copy.useButton}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="min-w-0 text-[12px] leading-snug" style={{ color: 'var(--sf-danger-text)' }}>
          {formatProviderError(error, strings, { providerId: 'chrome-ai' })}
        </p>
      )}
    </div>
  );
}
