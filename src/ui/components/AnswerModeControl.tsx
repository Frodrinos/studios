import { useId, useRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import type { Settings } from '@/src/core/contracts';
import { ANSWER_MODE } from '@/src/ui/i18n/overlay';
import { InfoIcon } from './icons';
import { SegmentedControl } from './primitives';

export function AnswerModeControl({
  settings,
  supported,
  onChange,
  compact = false,
  narrow = false,
  onMouseDown,
}: {
  settings: Pick<Settings, 'answerMode' | 'language'>;
  supported: boolean;
  onChange: (mode: Settings['answerMode']) => void;
  compact?: boolean;
  narrow?: boolean;
  onMouseDown?: (event: ReactMouseEvent) => void;
}) {
  const hintId = useId();
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const strings = ANSWER_MODE[settings.language] ?? ANSWER_MODE.en;
  const effectiveMode: Settings['answerMode'] = supported ? settings.answerMode : 'fast';
  const options: ReadonlyArray<{ value: Settings['answerMode']; label: string }> = [
    { value: 'fast', label: strings.fast },
    { value: 'think', label: strings.think },
  ];

  const handleCompactKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (!supported) return;
    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'ArrowDown'
    ) {
      return;
    }
    event.preventDefault();
    const nextIdx = idx === 0 ? 1 : 0;
    const nextOpt = options[nextIdx];
    if (!nextOpt) return;
    onChange(nextOpt.value);
    radioRefs.current[nextIdx]?.focus();
  };

  if (compact) {
    return (
      <div
        data-sf-no-drag="true"
        data-sf-narrow={narrow ? 'true' : undefined}
        onMouseDown={onMouseDown}
        className="sf-mode-wrap"
      >
        <div
          role="radiogroup"
          aria-label={strings.label}
          aria-disabled={!supported || undefined}
          aria-describedby={!supported ? hintId : undefined}
          tabIndex={!supported ? 0 : undefined}
          data-sf-value={effectiveMode}
          data-sf-disabled={!supported ? 'true' : undefined}
          data-sf-narrow={narrow ? 'true' : undefined}
          className="sf-mode-segment"
        >
          <span aria-hidden="true" className="sf-mode-pill" />
          {options.map((opt, idx) => {
            const selected = effectiveMode === opt.value;
            return (
              <button
                key={opt.value}
                ref={(el) => {
                  radioRefs.current[idx] = el;
                }}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={!supported}
                tabIndex={supported && selected ? 0 : -1}
                onClick={() => onChange(opt.value)}
                onKeyDown={(e) => handleCompactKeyDown(e, idx)}
                className="sf-mode-btn"
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        {!supported && (
          <div id={hintId} role="tooltip" className="sf-mode-tooltip">
            {strings.unavailable}
          </div>
        )}
      </div>
    );
  }

  return (
    <div data-sf-answer-mode-row="true" className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={`text-[13px] font-medium ${
            supported ? 'text-[var(--sf-text-strong)]' : 'text-[var(--sf-text-muted)]'
          }`}
        >
          {strings.label}
        </span>
        <SegmentedControl
          label={strings.label}
          value={effectiveMode}
          disabled={!supported}
          describedBy={hintId}
          options={options}
          onChange={onChange}
        />
      </div>
      {supported ? (
        <p id={hintId} className="text-[11px] leading-snug text-[var(--sf-text-muted)]">
          {settings.answerMode === 'think' ? strings.thinkDesc : strings.fastDesc}
        </p>
      ) : (
        <p id={hintId} className="flex items-start gap-[5px] text-[11px] leading-[1.4] text-[var(--sf-text-faint)]">
          <InfoIcon size={12} className="mt-0.5 shrink-0" />
          <span>{strings.unavailable}</span>
        </p>
      )}
    </div>
  );
}
