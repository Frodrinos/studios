import { CheckIcon } from './icons';

/** The pill that confirms an autosave or reports a failed one. */
export function SaveStatusToast({
  tone,
  message,
  fadingOut = false,
}: {
  tone: 'saved' | 'error';
  message: string;
  fadingOut?: boolean;
}) {
  const isError = tone === 'error';
  return (
    <span
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      data-sf-save-toast={tone}
      data-sf-toast-fading={fadingOut ? 'true' : undefined}
      style={{
        backgroundColor: isError ? 'var(--sf-danger-soft)' : 'var(--sf-ok-soft)',
        borderColor: isError ? 'var(--sf-danger-border)' : 'var(--sf-ok-border)',
        color: isError ? 'var(--sf-danger-text)' : 'var(--sf-ok-text)',
      }}
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-tight ${
        fadingOut ? 'sf-toast-out' : 'sf-toast-in'
      }`}
    >
      <span
        aria-hidden="true"
        style={{
          backgroundColor: isError ? 'var(--sf-danger)' : 'var(--sf-ok)',
          color: '#ffffff',
        }}
        className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full"
      >
        {isError ? (
          <svg width="9" height="9" viewBox="0 0 12 12" fill="none">
            <path d="M6 3v3.5M6 8.8h.01" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
        ) : (
          <span className="scale-75">
            <CheckIcon />
          </span>
        )}
      </span>
      <span className="truncate">{message}</span>
    </span>
  );
}
