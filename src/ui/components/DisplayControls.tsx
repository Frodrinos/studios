import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';
import { FIELD_STYLE } from './primitives';

/** Converts stored opacity (e.g. 0.92) into displayed transparency percent (e.g. 8). */
export function opacityToTransparencyPercent(opacity: number, minOpacity: number, maxOpacity: number): number {
  const clamped = Math.min(Math.max(opacity, minOpacity), maxOpacity);
  return Math.round((1 - clamped) * 100);
}

/** Converts displayed transparency percent (e.g. 8) back into clamped stored opacity (e.g. 0.92). */
export function transparencyPercentToOpacity(transparency: number, minOpacity: number, maxOpacity: number): number {
  return Number(Math.min(maxOpacity, Math.max(minOpacity, 1 - transparency / 100)).toFixed(2));
}

/** Styled transparency slider (value = stored opacity, displayed as 100 − opacity) with value pill and end glyphs. */
export function OpacitySlider({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const minTransparency = Math.round((1 - max) * 100);
  const maxTransparency = Math.round((1 - min) * 100);
  const transparency = opacityToTransparencyPercent(value, min, max);
  const fraction =
    maxTransparency > minTransparency
      ? (transparency - minTransparency) / (maxTransparency - minTransparency)
      : 0;

  return (
    <div data-sf-opacity-control="true" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="sf-opacity"
          className="text-[12.5px] font-medium text-[var(--sf-text-strong)]"
        >
          {label}
        </label>
        <span
          data-sf-opacity-value="true"
          style={{
            backgroundColor: 'var(--sf-accent-soft)',
            borderColor: 'var(--sf-btn-accent-border)',
            color: 'var(--sf-btn-accent-fg)',
          }}
          className="inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-semibold tabular-nums leading-none"
        >
          {transparency}%
        </span>
      </div>
      <div className="flex items-center gap-2.5">
        {/* Solid/opaque glyph (0% transparency) */}
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className="shrink-0 text-[var(--sf-text-muted)] opacity-75"
        >
          <circle cx="8" cy="8" r="5.5" fill="currentColor" opacity="0.88" />
          <circle cx="6.4" cy="6.4" r="1.4" fill="var(--sf-surface)" opacity="0.45" />
        </svg>

        <input
          id="sf-opacity"
          type="range"
          aria-label={label}
          aria-valuetext={`${transparency}%`}
          min={minTransparency}
          max={maxTransparency}
          step={1}
          value={transparency}
          onChange={(e) => onChange(transparencyPercentToOpacity(Number(e.target.value), min, max))}
          style={{ '--sf-range-frac': fraction.toFixed(4) } as CSSProperties}
          className="sf-range min-w-0 flex-1"
        />

        {/* Faint translucent/transparent glyph (higher transparency) */}
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className="shrink-0 text-[var(--sf-text-faint)] opacity-65"
        >
          <circle
            cx="8"
            cy="8"
            r="5.5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeDasharray="2.3 2.1"
          />
          <circle cx="8" cy="8" r="2.2" fill="currentColor" opacity="0.22" />
        </svg>
      </div>
    </div>
  );
}

/**
 * Shared segmented font-size stepper used by the popup Settings and the Meet overlay.
 * Pass `compact` inside the narrow Meet overlay display bar.
 */
export function FontSizeStepper({
  label,
  value,
  min,
  max,
  onChange,
  compact = false,
  onMouseDown,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  compact?: boolean;
  onMouseDown?: (event: ReactMouseEvent) => void;
}) {
  const clamped = Math.round(Math.min(Math.max(value, min), max));
  const atMin = clamped <= min;
  const atMax = clamped >= max;

  const handleGroupKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (!atMin) onChange(clamped - 1);
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!atMax) onChange(clamped + 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      if (!atMin) onChange(min);
    } else if (event.key === 'End') {
      event.preventDefault();
      if (!atMax) onChange(max);
    }
  };

  const iconSize = compact ? 10 : 12;
  const stepperStyle = compact
    ? { backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' }
    : FIELD_STYLE;

  return (
    <div
      data-sf-font-size-control="true"
      data-sf-compact={compact ? 'true' : undefined}
      className={
        compact
          ? 'flex shrink-0 items-center gap-1.5'
          : 'flex items-center justify-between gap-3'
      }
    >
      <span
        className={
          compact
            ? 'shrink-0 text-[11px] text-[var(--sf-text-muted)]'
            : 'text-[12.5px] font-medium text-[var(--sf-text-strong)]'
        }
      >
        {label}
      </span>
      <div className={compact ? 'flex items-center' : 'flex items-center gap-2'}>
        {!compact && (
          <span
            aria-hidden="true"
            data-sf-font-preview="true"
            style={{
              color: 'var(--sf-text-muted)',
              fontSize: `${clamped}px`,
            }}
            className="sf-font-preview inline-flex h-8 w-9 shrink-0 items-center justify-center overflow-hidden font-semibold leading-none tracking-[-0.02em] select-none"
          >
            Aa
          </span>
        )}

        <div
          role="group"
          aria-label={label}
          data-sf-font-stepper="true"
          onKeyDown={handleGroupKeyDown}
          style={stepperStyle}
          className={
            compact
              ? 'inline-flex h-6 shrink-0 items-center rounded-md border p-0.5'
              : 'inline-flex h-8 shrink-0 items-center rounded-lg border p-0.5'
          }
        >
          <button
            type="button"
            aria-label={`${label} -`}
            title={`${label} −`}
            disabled={atMin}
            onMouseDown={onMouseDown}
            onClick={() => onChange(clamped - 1)}
            className={`sf-stepper-btn flex cursor-pointer items-center justify-center text-[var(--sf-text-strong)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--sf-accent)] disabled:cursor-not-allowed disabled:opacity-35 ${
              compact ? 'h-5 w-5 rounded-[4px]' : 'h-7 w-7 rounded-md'
            }`}
          >
            <svg width={iconSize} height={iconSize} viewBox="0 0 12 12" fill="none" aria-hidden="true">
              <path d="M2.5 6h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>

          <span
            aria-live="polite"
            aria-atomic="true"
            className={
              compact
                ? 'min-w-[32px] px-0.5 text-center text-[11px] font-semibold tabular-nums text-[var(--sf-text-strong)]'
                : 'min-w-[42px] px-1 text-center text-[12px] font-semibold tabular-nums text-[var(--sf-text-strong)]'
            }
          >
            {clamped}px
          </span>

          <button
            type="button"
            aria-label={`${label} +`}
            title={`${label} +`}
            disabled={atMax}
            onMouseDown={onMouseDown}
            onClick={() => onChange(clamped + 1)}
            className={`sf-stepper-btn flex cursor-pointer items-center justify-center text-[var(--sf-text-strong)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--sf-accent)] disabled:cursor-not-allowed disabled:opacity-35 ${
              compact ? 'h-5 w-5 rounded-[4px]' : 'h-7 w-7 rounded-md'
            }`}
          >
            <svg width={iconSize} height={iconSize} viewBox="0 0 12 12" fill="none" aria-hidden="true">
              <path d="M6 2.5v7M2.5 6h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
