import { useEffect, useId, useRef, useState } from 'react';
import { CheckIcon, CopyIcon, ExternalLinkIcon } from '@/src/ui/components/icons';
import type { SettingsSurfaceStrings } from '@/src/ui/i18n';
import { buildDiagnosticsReport, SUPPORT_EMAIL, SUPPORT_ISSUES_URL } from './diagnostics';

type Copy = SettingsSurfaceStrings['settings']['diagnostics'];

const COPIED_MS = 2000;

const LINK_CLASS = 'font-medium text-[var(--sf-accent)] underline-offset-2 hover:underline';

export interface ReportProblemProps {
  strings: Copy;
  /** The diagnostics text to copy. Defaults to `buildDiagnosticsReport` (trusted contexts only). */
  buildReport?: () => Promise<string>;
}

/** Settings section "Report a problem": where to write, and a button that copies the diagnostics. */
export function ReportProblem({ strings, buildReport = buildDiagnosticsReport }: ReportProblemProps) {
  const titleId = useId();
  const [status, setStatus] = useState<'copied' | 'error' | null>(null);
  const resetTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
  }, []);

  const copyReport = async () => {
    if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
    try {
      await navigator.clipboard.writeText(await buildReport());
      setStatus('copied');
      resetTimer.current = window.setTimeout(() => {
        resetTimer.current = null;
        setStatus(null);
      }, COPIED_MS);
    } catch {
      setStatus('error');
    }
  };

  const copied = status === 'copied';

  return (
    <section
      aria-labelledby={titleId}
      data-sf-report-problem="true"
      style={{
        backgroundColor: 'var(--sf-surface)',
        backgroundImage: 'var(--sf-surface-elevated)',
        borderColor: 'var(--sf-border-subtle)',
        boxShadow: 'var(--sf-card-shadow)',
      }}
      className="relative flex min-w-0 shrink-0 flex-col gap-2.5 rounded-xl border px-3.5 py-3"
    >
      <div className="min-w-0">
        <h2 id={titleId} className="text-[13px] font-semibold text-[var(--sf-text-strong)]">
          {strings.title}
        </h2>
        <p className="mt-0.5 break-words text-[12px] leading-snug text-[var(--sf-text-muted)]">
          {strings.writeTo}{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`} data-sf-report-email="true" className={LINK_CLASS}>
            {SUPPORT_EMAIL}
          </a>
        </p>
        {/* Its own line: next to the email it wraps anyway and leaves a separator hanging. */}
        {SUPPORT_ISSUES_URL && (
          <a
            href={SUPPORT_ISSUES_URL}
            target="_blank"
            rel="noopener noreferrer"
            data-sf-report-issues="true"
            className={`${LINK_CLASS} mt-0.5 inline-flex items-center gap-1 text-[12px] leading-snug`}
          >
            <span>{strings.issuesLink}</span>
            <ExternalLinkIcon />
          </a>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <button
          type="button"
          data-sf-report-copy="true"
          onClick={() => void copyReport()}
          style={{
            borderColor: copied ? 'transparent' : 'var(--sf-border)',
            backgroundColor: copied ? 'var(--sf-ok-soft)' : undefined,
            color: copied ? 'var(--sf-ok-text)' : 'var(--sf-text-strong)',
          }}
          className="sf-btn-tactile inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-[12px] font-medium transition-colors hover:bg-[var(--sf-bg-subtle)]"
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
          <span>{copied ? strings.copied : strings.copy}</span>
        </button>
        {/* Screen readers hear "Copied" here; sighted users see it on the button. `sr-only` is absolutely
            positioned: the section is `relative` so it stays inside the Settings scroller instead of
            stretching the popup document and adding a second scrollbar. */}
        <p
          role="status"
          className={copied ? 'sr-only' : 'text-[11.5px] leading-snug text-[var(--sf-danger-text)] empty:hidden'}
        >
          {copied ? strings.copied : status === 'error' ? strings.copyError : ''}
        </p>
      </div>
    </section>
  );
}
