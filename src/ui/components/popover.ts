import {
  useCallback,
  useEffect,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  type TransitionEvent as ReactTransitionEvent,
} from 'react';
import { usePopoverPresence } from '@/src/ui/components/primitives';

const MAX_POPOVER_HEIGHT = 280;
const POPOVER_GAP = 6;
const EDGE_PADDING = 8;

interface PopoverGeometry {
  placement: 'bottom' | 'top';
  style: CSSProperties;
  maxHeight: number;
}

const DEFAULT_GEOMETRY: PopoverGeometry = {
  placement: 'bottom',
  style: { position: 'fixed', top: 0, left: 0, width: 320, zIndex: 1000 },
  maxHeight: MAX_POPOVER_HEIGHT,
};

function computePopoverGeometry(triggerEl: HTMLElement): PopoverGeometry {
  const triggerRect = triggerEl.getBoundingClientRect();
  if (triggerRect.width === 0 && triggerRect.height === 0) {
    return DEFAULT_GEOMETRY;
  }

  const surfaceEl = triggerEl.closest('[data-sf-surface="true"]') as HTMLElement | null;
  const surfaceRect = surfaceEl?.getBoundingClientRect();
  const boundsTop = surfaceRect ? Math.max(0, surfaceRect.top) : 0;
  const boundsBottom = surfaceRect
    ? Math.min(window.innerHeight, surfaceRect.bottom)
    : window.innerHeight;
  const boundsLeft = surfaceRect ? Math.max(0, surfaceRect.left) : 0;
  const boundsRight = surfaceRect
    ? Math.min(window.innerWidth, surfaceRect.right)
    : window.innerWidth;

  const spaceBelow = Math.max(0, boundsBottom - triggerRect.bottom - POPOVER_GAP - EDGE_PADDING);
  const spaceAbove = Math.max(0, triggerRect.top - boundsTop - POPOVER_GAP - EDGE_PADDING);

  const flipUp = spaceBelow < Math.min(MAX_POPOVER_HEIGHT, 220) && spaceAbove > spaceBelow;
  const placement: 'bottom' | 'top' = flipUp ? 'top' : 'bottom';
  const available = Math.max(0, (flipUp ? spaceAbove : spaceBelow) - 2);
  const maxHeight = Math.max(120, Math.min(MAX_POPOVER_HEIGHT, available));

  const maxWidth = Math.max(200, boundsRight - boundsLeft - EDGE_PADDING * 2);
  const width = Math.min(Math.max(triggerRect.width, 240), maxWidth);
  const clampedLeft = Math.max(
    boundsLeft + EDGE_PADDING,
    Math.min(triggerRect.left, boundsRight - EDGE_PADDING - width),
  );

  const style: CSSProperties =
    placement === 'top'
      ? {
          position: 'fixed',
          bottom: Math.max(EDGE_PADDING, window.innerHeight - triggerRect.top + POPOVER_GAP),
          left: clampedLeft,
          width,
          zIndex: 1000,
        }
      : {
          position: 'fixed',
          top: triggerRect.bottom + POPOVER_GAP,
          left: clampedLeft,
          width,
          zIndex: 1000,
        };

  return { placement, style, maxHeight };
}

export function scrollOptionIntoView(
  listbox: HTMLElement | null,
  activeEl: HTMLElement | null,
  targetViewportHeight: number,
): void {
  if (!listbox || !activeEl) return;
  const listRect = listbox.getBoundingClientRect();
  const activeRect = activeEl.getBoundingClientRect();
  if (activeRect.height <= 0) return;
  // The list is still growing from 0fr here: measure against its final height, so an option that will
  // fit does not scroll the list on open.
  const viewportHeight = Math.max(listbox.clientHeight, targetViewportHeight);
  const itemTop = activeRect.top - listRect.top + listbox.scrollTop;
  const itemBottom = itemTop + activeRect.height;
  if (itemBottom > listbox.scrollTop + viewportHeight) {
    listbox.scrollTop = Math.max(0, itemBottom - viewportHeight + 6);
  } else if (itemTop < listbox.scrollTop) {
    listbox.scrollTop = Math.max(0, itemTop - 6);
  }
}

export function isPrintableKey(event: ReactKeyboardEvent): boolean {
  return event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
}

export interface UseAnchoredPopoverResult {
  open: boolean;
  portalTarget: HTMLElement | null;
  geometry: PopoverGeometry;
  popoverRendered: boolean;
  popoverExpanded: boolean;
  handlePopoverTransitionEnd: (event: ReactTransitionEvent<HTMLDivElement>) => void;
  openAnchored: () => boolean;
  closePopover: (returnFocus: boolean) => void;
}

/** Positioning, portal target, outside-click dismissal and resize tracking for the picker popovers. */
export function useAnchoredPopover({
  triggerRef,
  popoverRef,
  disabled = false,
  onExited,
}: {
  triggerRef: RefObject<HTMLButtonElement | null>;
  popoverRef: RefObject<HTMLDivElement | null>;
  disabled?: boolean;
  onExited?: () => void;
}): UseAnchoredPopoverResult {
  const [open, setOpen] = useState(false);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [geometry, setGeometry] = useState<PopoverGeometry>(DEFAULT_GEOMETRY);

  const updateGeometry = useCallback(() => {
    if (!triggerRef.current) return;
    setGeometry(computePopoverGeometry(triggerRef.current));
  }, [triggerRef]);

  const {
    rendered: popoverRendered,
    expanded: popoverExpanded,
    onTransitionEnd: handlePopoverTransitionEnd,
  } = usePopoverPresence(open, popoverRef, onExited);

  const closePopover = useCallback(
    (returnFocus: boolean) => {
      setOpen(false);
      if (returnFocus) {
        triggerRef.current?.focus();
      }
    },
    [triggerRef],
  );

  const openAnchored = useCallback((): boolean => {
    if (disabled) return false;
    const triggerEl = triggerRef.current;
    if (triggerEl) {
      const surface = triggerEl.closest('[data-sf-surface="true"]') as HTMLElement | null;
      setPortalTarget(surface ?? document.body);
      setGeometry(computePopoverGeometry(triggerEl));
    } else {
      setPortalTarget(document.body);
    }
    setOpen(true);
    return true;
  }, [disabled, triggerRef]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      closePopover(false);
    };
    const onScroll = (event: Event) => {
      if (popoverRef.current?.contains(event.target as Node)) return;
      updateGeometry();
    };
    const onResize = () => updateGeometry();

    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    const resizeObserver = new ResizeObserver(() => updateGeometry());
    if (triggerRef.current) {
      resizeObserver.observe(triggerRef.current);
      const surface = triggerRef.current.closest('[data-sf-surface="true"]');
      if (surface) resizeObserver.observe(surface);
    }
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      resizeObserver.disconnect();
    };
  }, [open, closePopover, updateGeometry, popoverRef, triggerRef]);

  return {
    open,
    portalTarget,
    geometry,
    popoverRendered,
    popoverExpanded,
    handlePopoverTransitionEnd,
    openAnchored,
    closePopover,
  };
}
