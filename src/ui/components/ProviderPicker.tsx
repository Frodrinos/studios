import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { ProviderId } from '@/src/core/contracts';
import { CheckIcon, ChevronIcon, ProviderGlyph } from '@/src/ui/components/icons';
import {
  isPrintableKey,
  scrollOptionIntoView,
  useAnchoredPopover,
} from '@/src/ui/components/popover';
import { FIELD_STYLE } from '@/src/ui/components/primitives';
import type { UiStrings } from '@/src/ui/i18n';
import type { ProviderPreset } from '@/src/ui/provider-adapter';

export interface ProviderPickerProps {
  id?: string;
  value: ProviderId;
  providers: ReadonlyArray<ProviderPreset>;
  strings: UiStrings;
  disabled?: boolean;
  onChange: (providerId: ProviderId) => void;
}

function getProviderBadgeStyle(id: ProviderId): CSSProperties {
  if (id === 'gemini' || id === 'chrome-ai') {
    return { backgroundColor: 'var(--sf-ok-soft)', color: 'var(--sf-ok-text)' };
  }
  if (id === 'openrouter') {
    return { backgroundColor: 'var(--sf-accent-soft)', color: 'var(--sf-accent)' };
  }
  if (id === 'ollama') {
    return { backgroundColor: 'var(--sf-purple-soft)', color: 'var(--sf-purple)' };
  }
  return {
    backgroundColor: 'var(--sf-bg-subtle)',
    color: 'var(--sf-text-muted)',
    border: '1px solid var(--sf-border-subtle)',
  };
}

export function ProviderPicker({
  id,
  value,
  providers,
  strings,
  disabled = false,
  onChange,
}: ProviderPickerProps) {
  const generatedId = useId();
  const baseId = id ?? generatedId;
  const listboxId = `${baseId}-listbox`;
  const itemsCopy = strings.providerPicker.items;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);

  const [activeIndex, setActiveIndex] = useState(0);

  const {
    open,
    portalTarget,
    geometry,
    popoverRendered,
    popoverExpanded,
    handlePopoverTransitionEnd,
    openAnchored,
    closePopover,
  } = useAnchoredPopover({ triggerRef, popoverRef, disabled });

  const selectedProvider = useMemo(
    () => providers.find((item) => item.id === value) ?? providers[0] ?? null,
    [providers, value],
  );

  const safeActiveIndex =
    providers.length > 0 ? Math.min(Math.max(activeIndex, 0), providers.length - 1) : -1;
  const activeOptionId =
    open && safeActiveIndex >= 0 ? `${baseId}-opt-${safeActiveIndex}` : undefined;

  const openPopover = useCallback(() => {
    if (!openAnchored()) return;
    const idx = Math.max(
      0,
      providers.findIndex((item) => item.id === value),
    );
    setActiveIndex(idx);
  }, [openAnchored, providers, value]);

  const selectProvider = useCallback(
    (preset: ProviderPreset) => {
      onChange(preset.id);
      closePopover(true);
    },
    [onChange, closePopover],
  );

  useEffect(() => {
    if (!open) return;
    listboxRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open || !activeOptionId) return;
    scrollOptionIntoView(listboxRef.current, document.getElementById(activeOptionId), geometry.maxHeight);
  }, [open, activeOptionId, geometry.maxHeight]);

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) openPopover();
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (open) closePopover(true);
      else openPopover();
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      closePopover(true);
    }
  };

  const handleListKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (providers.length > 0) setActiveIndex((prev) => (prev + 1) % providers.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (providers.length > 0) {
        setActiveIndex((prev) => (prev - 1 + providers.length) % providers.length);
      }
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      if (providers.length > 0) setActiveIndex(providers.length - 1);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const target = safeActiveIndex >= 0 ? providers[safeActiveIndex] : undefined;
      if (target) selectProvider(target);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closePopover(true);
      return;
    }
    if (event.key === 'Tab') {
      closePopover(false);
      return;
    }
    if (isPrintableKey(event)) {
      const char = event.key.toLowerCase();
      const matchIndex = providers.findIndex((item) => item.name.toLowerCase().startsWith(char));
      if (matchIndex >= 0) {
        event.preventDefault();
        setActiveIndex(matchIndex);
      }
    }
  };

  const popover = popoverRendered && portalTarget
    ? createPortal(
        <div
          ref={popoverRef}
          data-sf-provider-popover="true"
          data-sf-placement={geometry.placement}
          data-sf-open={popoverExpanded ? 'true' : 'false'}
          aria-hidden={!open || undefined}
          inert={!open ? true : undefined}
          onTransitionEnd={handlePopoverTransitionEnd}
          style={geometry.style}
          className="sf-popover-shell font-sans"
        >
          <div
            style={{
              backgroundColor: 'var(--sf-surface)',
              borderColor: 'var(--sf-border)',
              boxShadow: 'var(--sf-shadow)',
              color: 'var(--sf-text)',
            }}
            className="sf-popover-card flex flex-col rounded-[12px] border"
          >
            <div
              ref={listboxRef}
              id={listboxId}
              role="listbox"
              tabIndex={0}
              aria-activedescendant={activeOptionId}
              onKeyDown={handleListKeyDown}
              style={{ maxHeight: geometry.maxHeight }}
              className="sf-scroll overflow-y-auto overscroll-contain p-1.5 outline-none"
            >
              {providers.map((preset, index) => {
                const isSelected = preset.id === value;
                const isActive = index === safeActiveIndex;
                const optionId = `${baseId}-opt-${index}`;
                const meta = itemsCopy[preset.id];

                return (
                  <div
                    key={preset.id}
                    id={optionId}
                    role="option"
                    aria-selected={isSelected}
                    data-sf-provider-option={preset.id}
                    data-sf-option-active={isActive ? 'true' : undefined}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => selectProvider(preset)}
                    style={{
                      backgroundColor: isActive
                        ? isSelected
                          ? 'var(--sf-accent-soft)'
                          : 'var(--sf-bg-subtle)'
                        : isSelected
                          ? 'var(--sf-accent-soft)'
                          : 'transparent',
                    }}
                    className="flex cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 transition-colors"
                  >
                    <span
                      style={{
                        backgroundColor: 'var(--sf-bg-subtle)',
                        borderColor: 'var(--sf-border-subtle)',
                        color: 'var(--sf-text-strong)',
                      }}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
                    >
                      <ProviderGlyph providerId={preset.id} size={14} />
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium leading-tight text-[var(--sf-text-strong)]">
                          {preset.name}
                        </span>
                        {meta?.badge && (
                          <span
                            style={getProviderBadgeStyle(preset.id)}
                            className="inline-flex h-[18px] shrink-0 items-center rounded-full px-1.5 text-[10.5px] font-medium leading-none"
                          >
                            {meta.badge}
                          </span>
                        )}
                      </div>
                      {meta?.description && (
                        <span className="truncate text-[11.5px] leading-snug text-[var(--sf-text-muted)]">
                          {meta.description}
                        </span>
                      )}
                    </div>
                    {isSelected && (
                      <span
                        style={{ color: 'var(--sf-accent)' }}
                        className="flex shrink-0 items-center"
                        aria-hidden="true"
                      >
                        <CheckIcon />
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>,
        portalTarget,
      )
    : null;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        value={value}
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open ? activeOptionId : undefined}
        data-sf-provider-trigger="true"
        data-sf-provider-value={value}
        onClick={() => (open ? closePopover(true) : openPopover())}
        onKeyDown={handleTriggerKeyDown}
        style={{
          ...FIELD_STYLE,
          borderColor: open ? 'var(--sf-accent)' : FIELD_STYLE.borderColor,
        }}
        className="sf-field-focus flex h-9 w-full min-w-0 flex-1 select-none cursor-pointer items-center gap-2 rounded-lg border px-2.5 text-left text-[13px] text-[var(--sf-text-strong)] hover:border-[var(--sf-border-hover)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="flex shrink-0 items-center text-[var(--sf-text-muted)]">
          <ProviderGlyph providerId={selectedProvider?.id} size={14} />
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">
          {selectedProvider?.name ?? value}
        </span>
        <span className="flex shrink-0 items-center text-[var(--sf-text-muted)]">
          <ChevronIcon open={open} />
        </span>
      </button>
      {popover}
    </>
  );
}
