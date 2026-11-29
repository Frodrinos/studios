import { CloseIcon, PencilIcon } from './icons';

/** Refined saved meeting topic chip with round ghost edit & clear buttons. */
export function TopicChip({
  topic,
  editLabel,
  clearLabel,
  onEdit,
  onClear,
  disabled = false,
}: {
  topic: string;
  editLabel: string;
  clearLabel: string;
  onEdit: () => void;
  onClear: () => void;
  disabled?: boolean;
}) {
  return (
    <div
      data-sf-topic-chip="true"
      className="sf-topic-chip flex min-h-9 items-center gap-2 rounded-xl border py-1 pl-2.5 pr-1.5 text-[12.5px]"
    >
      <span
        aria-hidden="true"
        style={{
          backgroundColor: 'var(--sf-ok-soft)',
          color: 'var(--sf-ok-text)',
        }}
        className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full"
      >
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
          <path
            d="M3.2 8.4L6.4 11.6L12.8 4.4"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span
        title={topic}
        className="min-w-0 flex-1 truncate font-medium text-[var(--sf-text-strong)]"
      >
        {topic}
      </span>
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          aria-label={editLabel}
          title={editLabel}
          disabled={disabled}
          onClick={onEdit}
          className="sf-chip-action sf-chip-action-edit flex h-6 w-6 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--sf-accent)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <PencilIcon />
        </button>
        <button
          type="button"
          aria-label={clearLabel}
          title={clearLabel}
          disabled={disabled}
          onClick={onClear}
          className="sf-chip-action sf-chip-action-clear flex h-6 w-6 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--sf-danger)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <CloseIcon />
        </button>
      </div>
    </div>
  );
}
