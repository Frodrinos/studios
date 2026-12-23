import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
  type TransitionEvent as ReactTransitionEvent,
} from 'react';

/** True under prefers-reduced-motion or when the Animations setting is off for `el` or the page. */
export function prefersReducedMotion(el?: Element | null): boolean {
  if (el?.closest('[data-sf-motion="off"]')) return true;
  if (document.documentElement.getAttribute('data-sf-motion') === 'off') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Mirrors the Animations setting on the page root, so portaled popovers follow it too. */
export function useDocumentMotion(animations: boolean): void {
  useEffect(() => {
    if (animations) {
      document.documentElement.removeAttribute('data-sf-motion');
    } else {
      document.documentElement.setAttribute('data-sf-motion', 'off');
    }
    return () => {
      document.documentElement.removeAttribute('data-sf-motion');
    };
  }, [animations]);
}

/** How long a page goes without input before its decorative loops pause. */
export const IDLE_MOTION_MS = 10_000;

const ACTIVITY_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'focusin', 'focus'] as const;

/**
 * Pauses the page's decorative loops (`data-sf-idle` on the root) after `idleMs` without input and while the
 * page is hidden, so a page nobody touches renders no frames. Any input resumes them.
 */
export function useIdleMotionPause(idleMs = IDLE_MOTION_MS): void {
  useEffect(() => {
    const root = document.documentElement;
    let timer: number | undefined;
    const pause = () => root.setAttribute('data-sf-idle', 'true');
    const wake = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== 'visible') {
        pause();
        return;
      }
      root.removeAttribute('data-sf-idle');
      timer = window.setTimeout(pause, idleMs);
    };
    wake();
    for (const type of ACTIVITY_EVENTS) window.addEventListener(type, wake, { capture: true, passive: true });
    document.addEventListener('visibilitychange', wake);
    return () => {
      window.clearTimeout(timer);
      for (const type of ACTIVITY_EVENTS) window.removeEventListener(type, wake, { capture: true });
      document.removeEventListener('visibilitychange', wake);
      root.removeAttribute('data-sf-idle');
    };
  }, [idleMs]);
}

/**
 * Whether the element's rows transition is still pending or running. On a slow machine it can outlast the
 * fallback timer; its transitionend then finishes the job.
 */
function isRowsTransitionRunning(el: HTMLElement | null): boolean {
  if (!el || typeof el.getAnimations !== 'function' || typeof CSSTransition === 'undefined') return false;
  return el
    .getAnimations()
    .some(
      (animation) =>
        animation instanceof CSSTransition &&
        animation.transitionProperty === 'grid-template-rows' &&
        animation.playState !== 'finished',
    );
}

function getTransitionDurationMs(el: HTMLElement | null): number {
  if (!el) return 0;
  const raw = getComputedStyle(el).transitionDuration;
  if (!raw) return 0;
  let maxMs = 0;
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token.endsWith('ms')) {
      const value = Number.parseFloat(token);
      if (Number.isFinite(value)) maxMs = Math.max(maxMs, value);
    } else if (token.endsWith('s')) {
      const value = Number.parseFloat(token);
      if (Number.isFinite(value)) maxMs = Math.max(maxMs, value * 1000);
    }
  }
  return maxMs;
}

/** How long opening waits for two animation frames before expanding anyway (throttled rAF). */
const COLLAPSIBLE_EXPAND_FALLBACK_MS = 150;
/** The latest an open Collapsible switches to `overflow: visible`, even if transitionend never fires. */
const COLLAPSIBLE_SETTLE_LIMIT_MS = 1200;

/**
 * Expands and collapses by animating `grid-template-rows` from 0fr to 1fr, so no height is measured.
 * The content unmounts once collapsed, is `inert` while closing, and gets `overflow: visible` once
 * fully open so focus rings and popovers are not clipped.
 */
export function Collapsible({
  open,
  animate = true,
  className = '',
  innerClassName = '',
  children,
}: {
  open: boolean;
  /** False while settings load, so the first render does not animate. */
  animate?: boolean;
  className?: string;
  innerClassName?: string;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [prevOpen, setPrevOpen] = useState(open);
  const [rendered, setRendered] = useState(open);
  const [expanded, setExpanded] = useState(open);
  const [settled, setSettled] = useState(open);

  if (open !== prevOpen) {
    setPrevOpen(open);
    const instant = !animate || prefersReducedMotion();
    if (open) {
      setRendered(true);
      setExpanded(instant);
      setSettled(instant);
    } else {
      setSettled(false);
      setExpanded(false);
      if (instant) {
        setRendered(false);
      }
    }
  }

  // Opening needs two frames: one to render at 0fr, one to start the transition to 1fr.
  // A timer fallback guarantees expansion even when rAF is throttled (e.g. a background tab). It waits
  // long enough that a slow first render still paints the 0fr frame, so the panel animates instead of snapping.
  useLayoutEffect(() => {
    if (!rendered) return;

    if (open) {
      if (expanded) return;
      const duration = getTransitionDurationMs(rootRef.current);
      if (!animate || prefersReducedMotion(rootRef.current) || duration <= 1) {
        setExpanded(true);
        setSettled(true);
        return;
      }
      let done = false;
      let raf2 = 0;
      const expand = () => {
        if (done) return;
        done = true;
        window.clearTimeout(fallbackTimer);
        setExpanded(true);
      };
      const fallbackTimer = window.setTimeout(expand, COLLAPSIBLE_EXPAND_FALLBACK_MS);
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(expand);
      });
      return () => {
        done = true;
        window.clearTimeout(fallbackTimer);
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    const duration = getTransitionDurationMs(rootRef.current);
    if (!animate || prefersReducedMotion(rootRef.current) || duration <= 1) {
      setRendered(false);
      return;
    }
    const timer = window.setTimeout(() => {
      if (!isRowsTransitionRunning(rootRef.current)) setRendered(false);
    }, Math.min(Math.max(duration + 60, 120), 600));
    return () => window.clearTimeout(timer);
  }, [open, rendered, expanded, animate]);

  // transitionend does not fire when the transition is skipped, so a timer settles it too. While the rows
  // transition still runs (it can start late on a slow machine) transitionend finishes the job, and a hard
  // limit settles it anyway in case that event never arrives.
  useEffect(() => {
    if (!open || !rendered || !expanded || settled) return;
    const duration = getTransitionDurationMs(rootRef.current);
    if (prefersReducedMotion(rootRef.current) || duration <= 1) {
      const raf = requestAnimationFrame(() => setSettled(true));
      return () => cancelAnimationFrame(raf);
    }
    const timer = window.setTimeout(() => {
      if (!isRowsTransitionRunning(rootRef.current)) setSettled(true);
    }, Math.min(Math.max(duration + 60, 120), 600));
    const hardLimit = window.setTimeout(() => setSettled(true), Math.max(COLLAPSIBLE_SETTLE_LIMIT_MS, duration * 3));
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(hardLimit);
    };
  }, [open, rendered, expanded, settled]);

  if (!rendered) return null;

  return (
    <div
      ref={rootRef}
      data-sf-collapsible="true"
      data-sf-open={expanded ? 'true' : 'false'}
      data-sf-settled={settled ? 'true' : 'false'}
      onTransitionEnd={(event: ReactTransitionEvent<HTMLDivElement>) => {
        if (event.target !== rootRef.current || event.propertyName !== 'grid-template-rows') return;
        if (open) {
          setSettled(true);
        } else {
          setRendered(false);
        }
      }}
      className={`sf-collapsible ${className}`}
    >
      <div
        className={`sf-collapsible-inner ${innerClassName}`}
        aria-hidden={!open || undefined}
        inert={!open ? true : undefined}
      >
        {children}
      </div>
    </div>
  );
}

/** The same open and close transitions as `Collapsible`, for portaled popovers. */
export function usePopoverPresence(
  open: boolean,
  popoverRef: RefObject<HTMLDivElement | null>,
  onExited?: () => void,
): {
  rendered: boolean;
  expanded: boolean;
  onTransitionEnd: (event: ReactTransitionEvent<HTMLDivElement>) => void;
} {
  const [prevOpen, setPrevOpen] = useState(open);
  const [rendered, setRendered] = useState(open);
  const [expanded, setExpanded] = useState(open);
  const onExitedRef = useRef(onExited);
  useEffect(() => {
    onExitedRef.current = onExited;
  }, [onExited]);

  if (open !== prevOpen) {
    setPrevOpen(open);
    const instant = prefersReducedMotion();
    if (open) {
      setRendered(true);
      setExpanded(instant);
    } else {
      setExpanded(false);
      if (instant) {
        setRendered(false);
      }
    }
  }

  useLayoutEffect(() => {
    if (!rendered) return;

    if (open) {
      if (expanded) return;
      const duration = getTransitionDurationMs(popoverRef.current);
      if (prefersReducedMotion(popoverRef.current) || duration <= 1) {
        setExpanded(true);
        return;
      }
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setExpanded(true);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    const duration = getTransitionDurationMs(popoverRef.current);
    if (prefersReducedMotion(popoverRef.current) || duration <= 1) {
      setRendered(false);
      onExitedRef.current?.();
      return;
    }
    const timer = window.setTimeout(() => {
      if (isRowsTransitionRunning(popoverRef.current)) return;
      setRendered(false);
      onExitedRef.current?.();
    }, Math.min(Math.max(duration + 60, 120), 600));
    return () => window.clearTimeout(timer);
  }, [open, rendered, expanded, popoverRef]);

  useEffect(() => {
    if (!open && !rendered) {
      onExitedRef.current?.();
    }
  }, [open, rendered]);

  const onTransitionEnd = useCallback(
    (event: ReactTransitionEvent<HTMLDivElement>) => {
      if (event.target !== popoverRef.current || event.propertyName !== 'grid-template-rows') return;
      if (!open) {
        setRendered(false);
        onExitedRef.current?.();
      }
    },
    [open, popoverRef],
  );

  return { rendered, expanded, onTransitionEnd };
}

export type StatusTone = 'ok' | 'accent' | 'warn' | 'danger' | 'muted';

export const STATUS_TONE_COLOR: Record<StatusTone, string> = {
  ok: 'var(--sf-ok)',
  accent: 'var(--sf-accent)',
  warn: 'var(--sf-warn)',
  danger: 'var(--sf-danger)',
  muted: 'var(--sf-text-faint)',
};

export const FIELD_STYLE = {
  backgroundColor: 'var(--sf-bg-subtle)',
  borderColor: 'var(--sf-border)',
} as const;

export const FIELD_CLASS =
  'sf-field-focus h-9 w-full min-w-0 rounded-lg border px-2.5 text-[13px] text-[var(--sf-text-strong)] focus:outline-none';

export function ProviderModelLabel({
  provider,
  model,
  className = '',
}: {
  provider: string;
  model: string;
  className?: string;
}) {
  const title = `${provider} · ${model}`;
  return (
    <span title={title} className={`min-w-0 truncate leading-snug ${className}`}>
      <span className="font-medium text-[var(--sf-text-strong)]">{provider}</span>
      <span aria-hidden="true" className="font-normal text-[var(--sf-text-faint)]">
        {' · '}
      </span>
      <span className="font-normal text-[var(--sf-text-muted)]">{model}</span>
    </span>
  );
}

export function StatusIndicator({
  label,
  detail,
  tone,
  pulse = false,
  icon,
}: {
  label: string;
  detail?: string;
  tone: StatusTone;
  pulse?: boolean;
  icon?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      {icon ?? (
        <span
          aria-hidden="true"
          style={{ backgroundColor: STATUS_TONE_COLOR[tone] }}
          className={`h-2 w-2 shrink-0 rounded-full ${pulse ? 'sf-pulse' : ''}`}
        />
      )}
      <span className="min-w-0 truncate text-[12px] leading-snug">
        <span className="font-medium text-[var(--sf-text-strong)]">{label}</span>
        {detail && (
          <span title={detail} className="ml-1.5 text-[11px] font-normal text-[var(--sf-text-faint)]">
            {detail}
          </span>
        )}
      </span>
    </div>
  );
}

export function IconButton({
  label,
  title,
  active = false,
  onClick,
  onMouseDown,
  children,
}: {
  label: string;
  title?: string;
  active?: boolean;
  onClick: () => void;
  onMouseDown?: (event: ReactMouseEvent) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title ?? label}
      aria-label={label}
      onMouseDown={onMouseDown}
      onClick={onClick}
      style={{
        backgroundColor: active ? 'var(--sf-accent-soft)' : 'transparent',
        color: active ? 'var(--sf-accent)' : 'var(--sf-text-muted)',
      }}
      className="sf-btn-tactile flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-[var(--sf-bg-subtle)] hover:text-[var(--sf-text-strong)]"
    >
      {children}
    </button>
  );
}

export function Toggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  const thumbX = checked ? '18px' : '3px';
  return (
    <label className="group flex cursor-pointer items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-[var(--sf-text-strong)] transition-colors duration-200 group-hover:text-[var(--sf-accent)]">
          {label}
        </span>
        {description && (
          <span className="block text-[11px] leading-snug text-[var(--sf-text-muted)]">{description}</span>
        )}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        style={{
          backgroundImage: checked ? 'var(--sf-btn-gradient)' : 'none',
          backgroundColor: checked ? 'var(--sf-btn-bg)' : 'var(--sf-border)',
          '--sf-thumb-x': thumbX,
        } as CSSProperties}
        className="sf-toggle-track relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sf-accent)]"
      >
        <span
          style={{ transform: `translateX(${thumbX})` }}
          className="sf-toggle-thumb inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm"
        />
      </button>
    </label>
  );
}

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  describedBy,
  onMouseDown,
  equalWidth = options.length <= 2,
  fullWidth = false,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
  describedBy?: string;
  onMouseDown?: (event: ReactMouseEvent) => void;
  /**
   * Equal grid columns, so the pill is placed by index in CSS. Pass `false` when labels differ a lot in
   * width; the pill is then measured.
   */
  equalWidth?: boolean;
  /** Stretches an equal-width control across its row. */
  fullWidth?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const hasMeasuredRef = useRef(false);
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null);
  const [animatePill, setAnimatePill] = useState(false);

  const selectedIndex = options.findIndex((opt) => opt.value === value);
  const activeTabIndex = selectedIndex >= 0 ? selectedIndex : 0;
  const labelsKey = options.map((opt) => `${opt.value}:${opt.label}`).join('|');

  const handleRadioKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (disabled || options.length < 2) return;
    let nextIdx = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIdx = (idx + 1) % options.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIdx = (idx - 1 + options.length) % options.length;
    }
    if (nextIdx < 0) return;
    event.preventDefault();
    const nextOpt = options[nextIdx];
    if (!nextOpt) return;
    onChange(nextOpt.value);
    buttonRefs.current[nextIdx]?.focus();
  };

  const measure = useCallback(() => {
    if (equalWidth) return;
    const container = containerRef.current;
    const activeBtn = selectedIndex >= 0 ? buttonRefs.current[selectedIndex] : null;
    if (!container || !activeBtn) {
      setIndicator((prev) => (prev === null ? prev : null));
      return;
    }
    const containerRect = container.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    if (btnRect.width <= 0 || containerRect.width <= 0) {
      setIndicator((prev) => (prev === null ? prev : null));
      return;
    }
    const left = btnRect.left - containerRect.left - container.clientLeft;
    const width = btnRect.width;
    setIndicator((prev) => {
      if (prev && Math.abs(prev.left - left) < 0.25 && Math.abs(prev.width - width) < 0.25) {
        return prev;
      }
      return { left, width };
    });
    if (!hasMeasuredRef.current) {
      hasMeasuredRef.current = true;
      requestAnimationFrame(() => setAnimatePill(true));
    }
  }, [equalWidth, selectedIndex]);

  useLayoutEffect(() => {
    if (equalWidth) return;
    measure();
  }, [equalWidth, measure, labelsKey]);

  useEffect(() => {
    if (equalWidth) return;
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(() => measure());
    observer.observe(container);
    for (const btn of buttonRefs.current) {
      if (btn) observer.observe(btn);
    }

    const onResize = () => measure();
    window.addEventListener('resize', onResize);

    // Labels change width once Inter loads.
    let active = true;
    const onFontsLoaded = () => {
      if (active) measure();
    };
    void document.fonts.ready.then(onFontsLoaded);
    document.fonts.addEventListener('loadingdone', onFontsLoaded);

    return () => {
      active = false;
      observer.disconnect();
      window.removeEventListener('resize', onResize);
      document.fonts.removeEventListener('loadingdone', onFontsLoaded);
    };
  }, [equalWidth, measure, labelsKey]);

  const radioColor = (selected: boolean) =>
    disabled
      ? selected
        ? 'var(--sf-text-muted)'
        : 'var(--sf-text-faint)'
      : selected
        ? '#ffffff'
        : 'var(--sf-text-muted)';

  if (equalWidth && options.length > 0) {
    const count = options.length;
    const clampedIndex = Math.max(0, selectedIndex);
    return (
      <div
        ref={containerRef}
        role="radiogroup"
        aria-label={label}
        aria-disabled={disabled || undefined}
        aria-describedby={describedBy}
        data-sf-disabled={disabled ? 'true' : undefined}
        onMouseDown={onMouseDown}
        style={{
          ...FIELD_STYLE,
          gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`,
        }}
        className={`sf-segmented relative shrink-0 rounded-lg border p-0.5 ${fullWidth ? 'grid w-full' : 'inline-grid'}`}
      >
        {selectedIndex >= 0 && (
          <span
            aria-hidden="true"
            style={{
              width: `calc((100% - 4px) / ${count})`,
              transform: `translateX(${clampedIndex * 100}%)`,
            }}
            className="sf-segment-pill pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 rounded-md"
          />
        )}
        {options.map((opt, idx) => {
          const selected = opt.value === value;
          return (
            <button
              key={opt.value}
              ref={(el) => {
                buttonRefs.current[idx] = el;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              tabIndex={disabled ? -1 : idx === activeTabIndex ? 0 : -1}
              onClick={() => onChange(opt.value)}
              onKeyDown={(e) => handleRadioKeyDown(e, idx)}
              style={{ color: radioColor(selected) }}
              className="relative z-10 cursor-pointer whitespace-nowrap rounded-md px-3 py-1 text-center text-[12px] font-medium transition-colors duration-200 hover:not-disabled:text-[var(--sf-text-strong)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--sf-accent)]"
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      aria-describedby={describedBy}
      data-sf-disabled={disabled ? 'true' : undefined}
      onMouseDown={onMouseDown}
      style={FIELD_STYLE}
      className="sf-segmented relative inline-flex shrink-0 rounded-lg border p-0.5"
    >
      {indicator && (
        <span
          aria-hidden="true"
          style={{
            width: `${indicator.width}px`,
            transform: `translateX(${indicator.left}px)`,
          }}
          className={`sf-segment-pill pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-md ${
            animatePill ? '' : 'sf-segment-pill-instant'
          }`}
        />
      )}
      {options.map((opt, idx) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            tabIndex={disabled ? -1 : idx === activeTabIndex ? 0 : -1}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleRadioKeyDown(e, idx)}
            style={
              selected && !disabled && !indicator
                ? { backgroundImage: 'var(--sf-btn-gradient)', backgroundColor: 'var(--sf-btn-bg)', color: '#ffffff' }
                : { color: radioColor(selected) }
            }
            className="relative z-10 cursor-pointer whitespace-nowrap rounded-md px-3 py-1 text-center text-[12px] font-medium transition-colors duration-200 hover:not-disabled:text-[var(--sf-text-strong)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--sf-accent)]"
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
