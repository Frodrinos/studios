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
import type { ModelInfo, ProviderId } from '@/src/core/contracts';
import {
  CheckIcon,
  ChevronIcon,
  CloseIcon,
  ProviderGlyph,
  SearchIcon,
} from '@/src/ui/components/icons';
import { Collapsible, FIELD_STYLE } from '@/src/ui/components/primitives';
import {
  isPrintableKey,
  scrollOptionIntoView,
  useAnchoredPopover,
} from '@/src/ui/components/popover';
import type { UiStrings } from '@/src/ui/i18n';
import { formatModelDisplayName } from '@/src/ui/overlay/model-labels';

type ModelBadge = NonNullable<ModelInfo['badges']>[number];

export interface ModelPickerProps {
  id?: string;
  value: string;
  models: ReadonlyArray<ModelInfo>;
  providerId?: ProviderId;
  strings: UiStrings;
  loading?: boolean;
  error?: string | null;
  disabled?: boolean;
  onChange: (modelId: string) => void;
  onRetry?: () => void;
}

const SEARCH_BAR_HEIGHT = 40;
const SEARCH_THRESHOLD = 6;

export function formatContextTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    const millions =
      tokens >= 1_048_576 && tokens % 1_048_576 === 0
        ? tokens / 1_048_576
        : tokens / 1_000_000;
    const rounded =
      Math.abs(millions - Math.round(millions)) < 0.06
        ? String(Math.round(millions))
        : String(Number(millions.toFixed(1)));
    return `${rounded}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`;
  }
  return String(tokens);
}

type RenderBadgeKey = 'recommended' | 'selected' | ModelBadge;

const BADGE_STYLE: Record<RenderBadgeKey, CSSProperties> = {
  recommended: {
    backgroundColor: 'var(--sf-accent-soft)',
    color: 'var(--sf-accent)',
  },
  selected: {
    backgroundColor: 'var(--sf-bg-subtle)',
    color: 'var(--sf-text-strong)',
    border: '1px solid var(--sf-border)',
  },
  fast: {
    backgroundColor: 'var(--sf-ok-soft)',
    color: 'var(--sf-ok-text)',
  },
  reasoning: {
    backgroundColor: 'var(--sf-purple-soft)',
    color: 'var(--sf-purple)',
  },
  free: {
    backgroundColor: 'var(--sf-ok-soft)',
    color: 'var(--sf-ok-text)',
  },
  preview: {
    backgroundColor: 'var(--sf-warn-soft)',
    color: 'var(--sf-warn)',
  },
  paid: {
    backgroundColor: 'var(--sf-warn-soft)',
    color: 'var(--sf-warn)',
  },
};

interface IndexedOption {
  item: ModelInfo;
  index: number;
  showSelectedBadge: boolean;
}

interface RenderSection {
  group: string;
  isTopFeatured?: boolean;
  items: IndexedOption[];
}

function groupIntoSections(
  items: ReadonlyArray<ModelInfo>,
  startIndex: number,
  flatTarget: ModelInfo[],
): RenderSection[] {
  const grouped = new Map<string, ModelInfo[]>();
  const groupOrder: string[] = [];
  for (const item of items) {
    const groupName = item.group?.trim() ?? '';
    let bucket = grouped.get(groupName);
    if (!bucket) {
      bucket = [];
      grouped.set(groupName, bucket);
      groupOrder.push(groupName);
    }
    bucket.push(item);
  }

  let cursor = startIndex;
  return groupOrder.map((group) => {
    const bucket = grouped.get(group) ?? [];
    const indexed: IndexedOption[] = bucket.map((item) => {
      const index = cursor++;
      flatTarget.push(item);
      return { item, index, showSelectedBadge: false };
    });
    return { group, items: indexed };
  });
}

export function ModelPicker({
  id,
  value,
  models,
  providerId,
  strings,
  loading = false,
  error = null,
  disabled = false,
  onChange,
  onRetry,
}: ModelPickerProps) {
  const generatedId = useId();
  const baseId = id ?? generatedId;
  const listboxId = `${baseId}-listbox`;
  const copy = strings.modelPicker;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [showMoreModels, setShowMoreModels] = useState(false);
  const [lastHiddenCount, setLastHiddenCount] = useState(0);

  const handlePopoverExited = useCallback(() => {
    setQuery('');
    setShowMoreModels(false);
  }, []);

  const {
    open,
    portalTarget,
    geometry,
    popoverRendered,
    popoverExpanded,
    handlePopoverTransitionEnd,
    openAnchored,
    closePopover,
  } = useAnchoredPopover({
    triggerRef,
    popoverRef,
    disabled,
    onExited: handlePopoverExited,
  });

  const options = useMemo<ReadonlyArray<ModelInfo>>(() => {
    const trimmed = value.trim();
    if (!trimmed || models.some((item) => item.id === value)) {
      return models;
    }
    return [{ id: value, label: value }, ...models];
  }, [models, value]);

  const selectedModel = useMemo(
    () => options.find((item) => item.id === value) ?? null,
    [options, value],
  );

  const normalizedQuery = query.trim().toLowerCase();

  const { sections, flatOptions, hiddenCount } = useMemo(() => {
    // Search always covers every model across all groups.
    if (normalizedQuery) {
      const filtered = options.filter((item) => {
        const text =
          `${item.label} ${item.id} ${item.group ?? ''} ${item.description ?? ''}`.toLowerCase();
        return text.includes(normalizedQuery);
      });
      const flat: ModelInfo[] = [];
      return {
        sections: groupIntoSections(filtered, 0, flat),
        flatOptions: flat,
        hiddenCount: 0,
      };
    }

    if (options.length === 0) {
      return { sections: [] as RenderSection[], flatOptions: [] as ModelInfo[], hiddenCount: 0 };
    }

    // Featured top section: all recommended models, plus the currently selected one if not among them.
    // If no model is marked recommended, show only the selected one up top.
    const recommendedModels = options.filter((item) => item.recommended);
    const currentModel = options.find((item) => item.id === value) ?? null;

    const topEntries: Array<{ item: ModelInfo; showSelectedBadge: boolean }> = [];
    if (recommendedModels.length > 0) {
      for (const recommendedModel of recommendedModels) {
        topEntries.push({ item: recommendedModel, showSelectedBadge: false });
      }
      if (currentModel && !recommendedModels.some((item) => item.id === currentModel.id)) {
        topEntries.push({ item: currentModel, showSelectedBadge: true });
      }
    } else if (currentModel) {
      topEntries.push({ item: currentModel, showSelectedBadge: true });
    } else if (options[0]) {
      topEntries.push({ item: options[0], showSelectedBadge: false });
    }

    const topIds = new Set(topEntries.map((entry) => entry.item.id));
    const remaining = options.filter((item) => !topIds.has(item.id));

    const flat: ModelInfo[] = [];
    const builtSections: RenderSection[] = [
      {
        group: '',
        isTopFeatured: true,
        items: topEntries.map((entry) => {
          const index = flat.length;
          flat.push(entry.item);
          return { item: entry.item, index, showSelectedBadge: entry.showSelectedBadge };
        }),
      },
    ];

    if (showMoreModels && remaining.length > 0) {
      builtSections.push(...groupIntoSections(remaining, flat.length, flat));
    }

    return {
      sections: builtSections,
      flatOptions: flat,
      hiddenCount: showMoreModels ? 0 : remaining.length,
    };
  }, [options, value, normalizedQuery, showMoreModels]);

  const showSearch = options.length > SEARCH_THRESHOLD || query.length > 0;
  const listMaxHeight = Math.max(
    96,
    geometry.maxHeight - (showSearch ? SEARCH_BAR_HEIGHT : 0),
  );
  if (hiddenCount > 0 && hiddenCount !== lastHiddenCount) {
    setLastHiddenCount(hiddenCount);
  }
  const safeActiveIndex =
    flatOptions.length > 0 ? Math.min(Math.max(activeIndex, 0), flatOptions.length - 1) : -1;
  const activeOptionId =
    open && !loading && safeActiveIndex >= 0 ? `${baseId}-opt-${safeActiveIndex}` : undefined;

  const openPopover = useCallback(
    (initialQuery = '') => {
      if (!openAnchored()) return;
      setQuery(initialQuery);
      setShowMoreModels(false);
      // Highlight the currently selected item in the top featured section.
      const recommendedModels = options.filter((item) => item.recommended);
      const recommendedIdx = recommendedModels.findIndex((item) => item.id === value);
      const selectedIdx =
        initialQuery || recommendedModels.length === 0
          ? 0
          : recommendedIdx >= 0
            ? recommendedIdx
            : options.some((item) => item.id === value)
              ? recommendedModels.length
              : 0;
      setActiveIndex(selectedIdx);
    },
    [openAnchored, options, value],
  );

  const selectOption = useCallback(
    (item: ModelInfo) => {
      onChange(item.id);
      closePopover(true);
    },
    [onChange, closePopover],
  );

  useEffect(() => {
    if (!open) return;
    if (showSearch) {
      searchInputRef.current?.focus();
    } else {
      listboxRef.current?.focus();
    }
  }, [open, showSearch]);

  useEffect(() => {
    if (!open || !activeOptionId) return;
    scrollOptionIntoView(listboxRef.current, document.getElementById(activeOptionId), listMaxHeight);
  }, [open, activeOptionId, listMaxHeight]);

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) openPopover();
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (open) {
        closePopover(true);
      } else {
        openPopover();
      }
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      closePopover(true);
      return;
    }
    if (!open && isPrintableKey(event)) {
      event.preventDefault();
      openPopover(event.key);
    }
  };

  const handleListKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (flatOptions.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatOptions.length);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (flatOptions.length > 0) {
        setActiveIndex((prev) => (prev - 1 + flatOptions.length) % flatOptions.length);
      }
      return;
    }
    if (event.key === 'Home') {
      if (event.target === searchInputRef.current && query.length > 0) return;
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === 'End') {
      if (event.target === searchInputRef.current && query.length > 0) return;
      event.preventDefault();
      if (flatOptions.length > 0) setActiveIndex(flatOptions.length - 1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const target = safeActiveIndex >= 0 ? flatOptions[safeActiveIndex] : undefined;
      if (target) selectOption(target);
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
    if (!showSearch && isPrintableKey(event)) {
      event.preventDefault();
      setQuery(event.key);
      setActiveIndex(0);
    }
  };

  const renderSection = (section: RenderSection, sectionIdx: number) => (
    <div
      key={section.isTopFeatured ? '__featured' : section.group || `__ungrouped_${sectionIdx}`}
      style={
        sectionIdx === 1 && sections[0]?.isTopFeatured
          ? { borderColor: 'var(--sf-border-subtle)' }
          : undefined
      }
      className={
        sectionIdx === 1 && sections[0]?.isTopFeatured
          ? 'mt-1.5 border-t pt-1'
          : undefined
      }
    >
      {section.group && (
        <div
          role="presentation"
          data-sf-model-group={section.group}
          style={{ backgroundColor: 'var(--sf-surface)' }}
          className={`sticky top-0 z-10 px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--sf-text-faint)] ${
            sectionIdx === 0 || (sectionIdx === 1 && sections[0]?.isTopFeatured) ? 'pt-1' : 'pt-2.5'
          }`}
        >
          {section.group}
        </div>
      )}
      {section.items.map(({ item, index, showSelectedBadge }) => {
        const isSelected = item.id === value;
        const isActive = index === safeActiveIndex;
        const optionId = `${baseId}-opt-${index}`;
        const isPaid = Boolean(item.badges?.includes('paid'));
        const descriptionText = isPaid
          ? copy.paidDescription
          : (item.description?.trim() ?? '');
        const contextText =
          typeof item.contextTokens === 'number' && item.contextTokens > 0
            ? copy.contextWindow(formatContextTokens(item.contextTokens))
            : '';

        const badgeKeys: RenderBadgeKey[] = [];
        if (item.recommended) badgeKeys.push('recommended');
        if (showSelectedBadge) badgeKeys.push('selected');
        if (item.badges) {
          for (const badge of item.badges) {
            if (!badgeKeys.includes(badge)) badgeKeys.push(badge);
          }
        }
        if (item.free && !badgeKeys.includes('free')) {
          badgeKeys.push('free');
        }

        return (
          <div
            key={item.id}
            id={optionId}
            role="option"
            aria-selected={isSelected}
            data-sf-option-active={isActive ? 'true' : undefined}
            onMouseEnter={() => setActiveIndex(index)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => selectOption(item)}
            style={{
              backgroundColor: isActive
                ? isSelected
                  ? 'var(--sf-accent-soft)'
                  : 'var(--sf-bg-subtle)'
                : isSelected
                  ? 'var(--sf-accent-soft)'
                  : 'transparent',
            }}
            className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 transition-colors"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-[13px] font-medium leading-tight text-[var(--sf-text-strong)]">
                  {item.label}
                </span>
                {badgeKeys.map((badgeKey) => (
                  <span
                    key={badgeKey}
                    data-sf-model-badge={badgeKey}
                    style={BADGE_STYLE[badgeKey]}
                    className="inline-flex h-[18px] shrink-0 items-center rounded-full px-1.5 text-[10.5px] font-medium leading-none"
                  >
                    {copy.badges[badgeKey]}
                  </span>
                ))}
              </div>
              {(descriptionText || contextText) && (
                <div className="flex min-w-0 items-center gap-1 text-[11.5px] leading-snug text-[var(--sf-text-muted)]">
                  {descriptionText && <span className="min-w-0 truncate">{descriptionText}</span>}
                  {descriptionText && contextText && (
                    <span aria-hidden="true" className="shrink-0">
                      ·
                    </span>
                  )}
                  {contextText && <span className="shrink-0 tabular-nums">{contextText}</span>}
                </div>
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
  );

  const popover = popoverRendered && portalTarget
    ? createPortal(
        <div
          ref={popoverRef}
          data-sf-model-popover="true"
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
            {showSearch && (
              <div
                style={{ borderColor: 'var(--sf-border-subtle)' }}
                className="flex h-10 shrink-0 items-center gap-2 border-b px-2.5"
              >
                <span className="shrink-0 text-[var(--sf-text-faint)]">
                  <SearchIcon size={14} />
                </span>
                <input
                  ref={searchInputRef}
                  type="text"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={open}
                  aria-controls={listboxId}
                  aria-activedescendant={activeOptionId}
                  aria-label={copy.searchPlaceholder}
                  placeholder={copy.searchPlaceholder}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActiveIndex(0);
                  }}
                  onKeyDown={handleListKeyDown}
                  className="h-full min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--sf-text-strong)] placeholder:text-[var(--sf-text-faint)] outline-none"
                />
                {query && (
                  <button
                    type="button"
                    aria-label={copy.clearSearch}
                    onClick={() => {
                      setQuery('');
                      setActiveIndex(0);
                      searchInputRef.current?.focus();
                    }}
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--sf-text-muted)] transition-colors hover:bg-[var(--sf-bg-subtle)] hover:text-[var(--sf-text-strong)]"
                  >
                    <CloseIcon />
                  </button>
                )}
              </div>
            )}

            <div
              ref={listboxRef}
              id={listboxId}
              role="listbox"
              tabIndex={showSearch ? -1 : 0}
              aria-busy={loading || undefined}
              aria-activedescendant={!showSearch ? activeOptionId : undefined}
              onKeyDown={handleListKeyDown}
              style={{ maxHeight: listMaxHeight }}
              className="sf-scroll overflow-y-auto overscroll-contain p-1.5 outline-none"
            >
              {error && (
                <div
                  role="alert"
                  style={{
                    backgroundColor: 'var(--sf-danger-soft)',
                    borderColor: 'var(--sf-border-subtle)',
                  }}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-[12px] ${
                    flatOptions.length > 0 && !loading ? 'mb-1.5' : ''
                  }`}
                >
                  <span style={{ color: 'var(--sf-danger)' }} className="min-w-0 flex-1 leading-snug">
                    {error}
                  </span>
                  {onRetry && (
                    <button
                      type="button"
                      onClick={onRetry}
                      style={{
                        backgroundColor: 'var(--sf-surface)',
                        borderColor: 'var(--sf-border)',
                        color: 'var(--sf-text-strong)',
                      }}
                      className="h-6 shrink-0 rounded-md border px-2 text-[11.5px] font-medium transition-opacity hover:opacity-85"
                    >
                      {copy.retry}
                    </button>
                  )}
                </div>
              )}

              {loading ? (
                <div
                  data-sf-model-loading="true"
                  aria-label={copy.loading}
                  className="flex flex-col gap-1.5 p-1"
                >
                  {[0, 1, 2, 3].map((row) => (
                    <div
                      key={row}
                      style={{ backgroundColor: 'var(--sf-bg-subtle)' }}
                      className="sf-pulse flex flex-col gap-1.5 rounded-lg px-2.5 py-2"
                    >
                      <div
                        style={{
                          backgroundColor: 'var(--sf-border)',
                          width: row % 2 === 0 ? '58%' : '46%',
                        }}
                        className="h-3 rounded"
                      />
                      <div
                        style={{
                          backgroundColor: 'var(--sf-border-subtle)',
                          width: row % 2 === 0 ? '82%' : '68%',
                        }}
                        className="h-2.5 rounded"
                      />
                    </div>
                  ))}
                </div>
              ) : flatOptions.length === 0 ? (
                !error ? (
                  <div
                    data-sf-model-empty="true"
                    className="flex flex-col items-center gap-2 px-3 py-5 text-center text-[12px] text-[var(--sf-text-muted)]"
                  >
                    <span>{normalizedQuery ? copy.emptySearch : copy.emptyList}</span>
                    {normalizedQuery ? (
                      <button
                        type="button"
                        onClick={() => {
                          setQuery('');
                          setActiveIndex(0);
                          searchInputRef.current?.focus();
                        }}
                        style={{ color: 'var(--sf-accent)' }}
                        className="text-[12px] font-medium hover:underline"
                      >
                        {copy.resetSearch}
                      </button>
                    ) : onRetry ? (
                      <button
                        type="button"
                        onClick={onRetry}
                        style={{ color: 'var(--sf-accent)' }}
                        className="text-[12px] font-medium hover:underline"
                      >
                        {copy.retry}
                      </button>
                    ) : null}
                  </div>
                ) : null
              ) : !normalizedQuery && sections[0]?.isTopFeatured ? (
                <>
                  {renderSection(sections[0], 0)}
                  <Collapsible open={showMoreModels}>
                    {sections.slice(1).map((section, idx) => renderSection(section, idx + 1))}
                  </Collapsible>
                </>
              ) : (
                sections.map((section, sectionIdx) => renderSection(section, sectionIdx))
              )}
              <Collapsible open={!loading && hiddenCount > 0}>
                <button
                  type="button"
                  data-sf-model-show-more="true"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowMoreModels(true)}
                  style={{
                    borderColor: 'var(--sf-border-subtle)',
                    color: 'var(--sf-accent)',
                  }}
                  className="mt-1 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed px-2.5 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--sf-bg-subtle)]"
                >
                  <span>{copy.moreModels(hiddenCount > 0 ? hiddenCount : lastHiddenCount)}</span>
                  <ChevronIcon open={false} />
                </button>
              </Collapsible>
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
        aria-activedescendant={open && !showSearch ? activeOptionId : undefined}
        data-sf-model-trigger="true"
        data-sf-model-value={value}
        onClick={() => (open ? closePopover(true) : openPopover())}
        onKeyDown={handleTriggerKeyDown}
        style={{
          ...FIELD_STYLE,
          borderColor: open ? 'var(--sf-accent)' : FIELD_STYLE.borderColor,
        }}
        className="sf-field-focus flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border px-2.5 text-left text-[13px] text-[var(--sf-text-strong)] hover:border-[var(--sf-border-hover)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="flex shrink-0 items-center text-[var(--sf-text-muted)]">
          <ProviderGlyph providerId={providerId} size={14} />
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">
          {selectedModel ? selectedModel.label : value ? formatModelDisplayName(value) : copy.selectPlaceholder}
        </span>
        <span className="flex shrink-0 items-center text-[var(--sf-text-muted)]">
          <ChevronIcon open={open} />
        </span>
      </button>
      {popover}
    </>
  );
}
