/**
 * Standalone Tests answer card injected into arbitrary web pages via `scripting.executeScript`.
 *
 * Isolation and invisibility guarantees:
 * - Lives inside a Shadow Root on `<suflyor-tests-card popover="manual">`.
 * - Re-parents into `document.fullscreenElement` (when it can hold children) and re-shows its popover so it
 *   stays visible and clickable in element fullscreen without exiting fullscreen.
 * - Never binds Escape (Esc exits fullscreen in Chrome); closes only with × or the Tests shortcut toggle.
 * - Never calls `.focus()` and calls `preventDefault()` on every `mousedown` so pointer interactions never
 *   steal `document.activeElement`, never trigger `window.blur`, and never disturb fullscreen or visibility.
 * - Copies without hidden inputs and without changing focus or selection.
 * - Builds all dynamic content with safe DOM nodes (never `innerHTML` with model/OCR strings).
 */
import { keepAboveFullscreen } from '@/src/ui/overlay/fullscreen';
import { TESTS_CARD_CSS } from './card-styles';
import { getTestsStrings, type TestsCardStrings } from './i18n';
import type { ParsedTestsAnswer, TestsCardAction, TestsCardMeta, TestsCardState, TestsHideResponse } from './messages';

export const TESTS_CARD_TAG = 'suflyor-tests-card';
const DRAG_MARGIN = 12;
const COPY_FEEDBACK_MS = 1500;

type MascotMood = 'listening' | 'thinking' | 'worried' | 'sleeping';

/** Trusted static SVG icons (zero dynamic text interpolation). */
function svgNode(markup: string): SVGSVGElement {
  const doc = new DOMParser().parseFromString(markup.trim(), 'image/svg+xml');
  return doc.documentElement as unknown as SVGSVGElement;
}

function copyIcon(size = 13): SVGSVGElement {
  return svgNode(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor" stroke-width="1.4" />
    <path d="M3.5 10.5H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5" stroke="currentColor" stroke-width="1.4" />
  </svg>`);
}

function checkIcon(size = 12): SVGSVGElement {
  return svgNode(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
  </svg>`);
}

function closeIcon(): SVGSVGElement {
  return svgNode(`<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
  </svg>`);
}

function cameraIcon(): SVGSVGElement {
  return svgNode(`<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M2.2 5.4a1.4 1.4 0 0 1 1.4-1.4h1.3l.85-1.35a.9.9 0 0 1 .76-.42h2.98a.9.9 0 0 1 .76.42L11.1 4h1.3a1.4 1.4 0 0 1 1.4 1.4v6.2a1.4 1.4 0 0 1-1.4 1.4H3.6a1.4 1.4 0 0 1-1.4-1.4V5.4Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
    <circle cx="8" cy="8.4" r="2.2" stroke="currentColor" stroke-width="1.4" />
  </svg>`);
}

function cameraOffIcon(): SVGSVGElement {
  return svgNode(`<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M2 2l12 12" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" />
    <path d="M5.6 4h.15l.75-1.25a.9.9 0 0 1 .76-.42h2.48a.9.9 0 0 1 .76.42L11.2 4h1.2a1.4 1.4 0 0 1 1.4 1.4v5.7M11.6 13H3.6a1.4 1.4 0 0 1-1.4-1.4V5.4c0-.54.3-1.01.75-1.24" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
    <path d="M6.4 7.4A2.1 2.1 0 0 0 8 10.5c.39 0 .75-.1 1.06-.28" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
  </svg>`);
}

function scanOffIcon(): SVGSVGElement {
  return svgNode(`<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M2.5 5V3.5a1 1 0 0 1 1-1H5M11 2.5h1.5a1 1 0 0 1 1 1V5M13.5 11v1.5a1 1 0 0 1-1 1H11M5 13.5H3.5a1 1 0 0 1-1-1V11" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
    <path d="M6 6l4 4M10 6l-4 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
  </svg>`);
}

function settingsIcon(): SVGSVGElement {
  return svgNode(`<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="8" cy="8" r="2.2" stroke="currentColor" stroke-width="1.4" />
    <path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
  </svg>`);
}

function docIcon(): SVGSVGElement {
  return svgNode(`<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true" style="flex-shrink:0;">
    <path d="M4 2.2h5.2L12.5 5.5v8.3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
    <path d="M9 2.3V5.7h3.4M5.4 8.5h5.2M5.4 11h3.6" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
  </svg>`);
}

function catMascotIcon(mood: MascotMood): SVGSVGElement {
  const dotColor = mood === 'worried'
    ? 'var(--sf-danger)'
    : mood === 'thinking'
      ? 'var(--sf-accent)'
      : mood === 'sleeping'
        ? 'var(--sf-warn)'
        : 'var(--sf-ok)';

  const eyes = mood === 'worried'
    ? `<path d="M8.5 13.4 L11.7 12.4 M19.5 13.4 L16.3 12.4" stroke="var(--sf-mascot-stroke)" stroke-width="1.2" stroke-linecap="round" />
       <circle cx="10.4" cy="15.6" r="1.35" fill="var(--sf-mascot-stroke)" />
       <circle cx="17.6" cy="15.6" r="1.35" fill="var(--sf-mascot-stroke)" />`
    : mood === 'sleeping'
      ? `<path d="M8.6 15.6 Q10.6 17.2 12.6 15.6" stroke="var(--sf-mascot-stroke)" stroke-width="1.4" stroke-linecap="round" fill="none" />
         <path d="M15.4 15.6 Q17.4 17.2 19.4 15.6" stroke="var(--sf-mascot-stroke)" stroke-width="1.4" stroke-linecap="round" fill="none" />`
      : `<ellipse cx="10.6" cy="15.1" rx="1.35" ry="1.5" fill="var(--sf-mascot-stroke)" />
         <ellipse cx="17.4" cy="15.1" rx="1.35" ry="1.5" fill="var(--sf-mascot-stroke)" />
         <circle cx="11.1" cy="14.5" r="0.45" fill="var(--sf-mascot-body)" />
         <circle cx="17.9" cy="14.5" r="0.45" fill="var(--sf-mascot-body)" />`;

  return svgNode(`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 28 28" fill="none" aria-hidden="true" style="flex-shrink:0;">
    <path d="M6.4 12.5 L5.2 4.6 Q5.1 3.7 6 4.1 L11.7 7.6 Z" fill="var(--sf-mascot-body)" stroke="var(--sf-mascot-stroke)" stroke-width="1.5" stroke-linejoin="round" />
    <path d="M21.6 12.5 L22.8 4.6 Q22.9 3.7 22 4.1 L16.3 7.6 Z" fill="var(--sf-mascot-body)" stroke="var(--sf-mascot-stroke)" stroke-width="1.5" stroke-linejoin="round" />
    <path d="M7.3 10.7 L6.6 6.1 L10.3 8.4 Z" fill="var(--sf-mascot-ear)" />
    <path d="M20.7 10.7 L21.4 6.1 L17.7 8.4 Z" fill="var(--sf-mascot-ear)" />
    <ellipse cx="14" cy="15.8" rx="9.4" ry="8.1" fill="var(--sf-mascot-body)" stroke="var(--sf-mascot-stroke)" stroke-width="1.5" />
    ${eyes}
    <path d="M13 17.5 L15 17.5 L14 18.6 Z" fill="var(--sf-mascot-blush)" />
    <path d="M12.2 19.3 Q13.1 20.1 14 19.2 Q14.9 20.1 15.8 19.3" stroke="var(--sf-mascot-stroke)" stroke-width="1.2" stroke-linecap="round" fill="none" />
    <circle cx="22.8" cy="22.2" r="2.7" fill="${dotColor}" stroke="var(--sf-surface)" stroke-width="1.5" />
  </svg>`);
}

/** Appends text with safe inline `code` and **bold** spans (zero innerHTML). */
function appendRichInline(parent: HTMLElement, text: string, doc: Document): void {
  const token = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let last = 0;
  for (const match of text.matchAll(token)) {
    const start = match.index ?? 0;
    if (start > last) parent.append(doc.createTextNode(text.slice(last, start)));
    const piece = match[0]!;
    if (piece.startsWith('`')) {
      const code = doc.createElement('code');
      code.textContent = piece.slice(1, -1);
      parent.append(code);
    } else {
      const strong = doc.createElement('strong');
      strong.textContent = piece.slice(2, -2);
      parent.append(strong);
    }
    last = start + piece.length;
  }
  if (last < text.length) parent.append(doc.createTextNode(text.slice(last)));
}

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function pawDots(doc: Document): HTMLSpanElement {
  const wrap = el(doc, 'span', 'sf-paw-dots');
  wrap.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 3; i++) wrap.append(el(doc, 'span', 'sf-paw-dot'));
  return wrap;
}

/** Prevents focus theft on any mouse interaction with the card controls. */
function preventFocus(element: HTMLElement): void {
  element.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
}

/**
 * Copy for plain http pages, which have no `navigator.clipboard`. The copy event is answered here, before the
 * page's document sees it, so the page's focus and selection stay as they are and it cannot change the text.
 */
function copyWithCommand(doc: Document, win: Window, text: string): boolean {
  let written = false;
  // Cancelling `beforecopy` is what allows the command without a selection.
  const onBeforeCopy = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/plain', text);
    written = true;
  };
  win.addEventListener('beforecopy', onBeforeCopy, true);
  win.addEventListener('copy', onCopy, true);
  try {
    return doc.execCommand('copy') && written;
  } finally {
    win.removeEventListener('beforecopy', onBeforeCopy, true);
    win.removeEventListener('copy', onCopy, true);
  }
}

export interface TestsCardController {
  isOpen(): boolean;
  render(state: TestsCardState, meta: TestsCardMeta): void;
  hideForCapture(): Promise<TestsHideResponse>;
  close(): void;
}

export interface TestsCardDeps {
  doc?: Document;
  onAction(action: TestsCardAction['action']): void;
  copyText?(text: string): Promise<void>;
  afterPaint?(isHidden?: () => boolean): Promise<boolean | void>;
}

function defaultAfterPaint(win: Window, isHidden?: () => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      win.clearTimeout(timer);
      resolve(ok);
    };
    const timer = win.setTimeout(() => finish(false), 1000);
    const settle = () => win.setTimeout(() => finish(!isHidden || isHidden()), 0);
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => {
      if (!isHidden || isHidden()) return settle();
      win.requestAnimationFrame(() => settle());
    }));
  });
}

export function createTestsCard(deps: TestsCardDeps): TestsCardController {
  const doc = deps.doc ?? document;
  const win = doc.defaultView ?? window;
  let host: HTMLElement | null = null;
  let shadow: ShadowRoot | null = null;
  let stopFullscreen: (() => void) | null = null;
  let position: { left: number; top: number } | null = null;
  let copyTimer: number | undefined;
  let open = false;
  let needsClosePaint = false;

  const writeClipboard = async (text: string): Promise<void> => {
    if (deps.copyText) {
      await deps.copyText(text);
      return;
    }
    // Undefined on plain http pages, whatever the DOM types say.
    const clipboard = win.navigator.clipboard as Clipboard | undefined;
    if (clipboard) await clipboard.writeText(text);
    else if (!copyWithCommand(doc, win, text)) throw new Error('Copy failed');
  };

  const ensureHost = (): ShadowRoot => {
    if (host && shadow && host.isConnected) {
      delete host.dataset.sfHidden;
      host.style.removeProperty('display');
      try {
        if (!host.matches(':popover-open')) host.showPopover();
      } catch {
        // Fallback z-index keeps the card above the page when Popover API is unavailable.
      }
      return shadow;
    }
    const existing = doc.querySelector(TESTS_CARD_TAG);
    existing?.remove();

    host = doc.createElement(TESTS_CARD_TAG);
    (doc.body ?? doc.documentElement).append(host);
    shadow = host.attachShadow({ mode: 'open' });
    const style = doc.createElement('style');
    style.textContent = TESTS_CARD_CSS;
    shadow.append(style);
    stopFullscreen?.();
    stopFullscreen = keepAboveFullscreen(host, doc);
    return shadow;
  };

  const attachDrag = (header: HTMLElement, card: HTMLElement) => {
    preventFocus(header);
    header.addEventListener('pointerdown', (startEvent) => {
      if (startEvent.button !== 0) return;
      if ((startEvent.target as HTMLElement | null)?.closest('button')) return;
      startEvent.preventDefault();
      const rect = card.getBoundingClientRect();
      const offsetX = startEvent.clientX - rect.left;
      const offsetY = startEvent.clientY - rect.top;
      header.dataset.dragging = 'true';

      const onMove = (moveEvent: PointerEvent) => {
        const maxLeft = Math.max(DRAG_MARGIN, win.innerWidth - card.offsetWidth - DRAG_MARGIN);
        const maxTop = Math.max(DRAG_MARGIN, win.innerHeight - card.offsetHeight - DRAG_MARGIN);
        const left = Math.max(DRAG_MARGIN, Math.min(maxLeft, moveEvent.clientX - offsetX));
        const top = Math.max(DRAG_MARGIN, Math.min(maxTop, moveEvent.clientY - offsetY));
        position = { left, top };
        card.style.left = `${left}px`;
        card.style.top = `${top}px`;
        card.style.right = 'auto';
      };

      const onUp = () => {
        delete header.dataset.dragging;
        win.removeEventListener('pointermove', onMove);
        win.removeEventListener('pointerup', onUp);
        win.removeEventListener('pointercancel', onUp);
      };

      win.addEventListener('pointermove', onMove);
      win.addEventListener('pointerup', onUp);
      win.addEventListener('pointercancel', onUp);
    });
  };

  const buildCopyHandler = (
    text: string,
    strings: TestsCardStrings,
    headerBtn: HTMLButtonElement | null,
    pillBtn: HTMLButtonElement | null,
  ) => () => {
    void writeClipboard(text)
      .then(() => {
        if (copyTimer !== undefined) win.clearTimeout(copyTimer);
        if (headerBtn) {
          headerBtn.dataset.sfCopied = 'true';
          headerBtn.replaceChildren(checkIcon(13));
        }
        if (pillBtn) {
          pillBtn.dataset.sfCopied = 'true';
          pillBtn.replaceChildren(checkIcon(12), el(doc, 'span', undefined, strings.actions.copied));
        }
        copyTimer = win.setTimeout(() => {
          if (headerBtn) {
            delete headerBtn.dataset.sfCopied;
            headerBtn.replaceChildren(copyIcon(13));
          }
          if (pillBtn) {
            delete pillBtn.dataset.sfCopied;
            pillBtn.replaceChildren(copyIcon(13), el(doc, 'span', undefined, strings.actions.copy));
          }
        }, COPY_FEEDBACK_MS);
      })
      .catch(() => {});
  };

  const buildAnswerBody = (
    body: HTMLElement,
    answer: ParsedTestsAnswer,
    strings: TestsCardStrings,
    shortcut: string,
    headerCopyBtn: HTMLButtonElement | null,
    contextSourceCount?: number,
  ) => {
    const appendWhy = (text: string) => {
      if (!text) return;
      const why = el(doc, 'p', 'sf-tests-why');
      appendRichInline(why, text, doc);
      body.append(why);
    };

    if (answer.kind === 'single' || answer.kind === 'plain-direct') {
      const box = el(doc, 'div', 'sf-tests-answer-box');
      const headline = el(doc, 'p', 'sf-tests-answer-headline');
      headline.append(el(doc, 'span', 'sf-tests-answer-prefix', answer.prefix));
      const value = el(doc, 'span');
      appendRichInline(value, answer.headline, doc);
      headline.append(value);
      box.append(headline);
      body.append(box);
      appendWhy(answer.why);
    } else if (answer.kind === 'multi') {
      const box = el(doc, 'div', 'sf-tests-answer-box');
      const headline = el(doc, 'p', 'sf-tests-answer-headline');
      headline.append(
        el(doc, 'span', 'sf-tests-answer-prefix', answer.prefix),
        el(doc, 'span', undefined, answer.summary),
      );
      box.append(headline);
      const list = el(doc, 'ul', 'sf-tests-multi-list');
      for (const item of answer.items) {
        const li = el(doc, 'li', 'sf-tests-multi-item');
        li.append(el(doc, 'span', 'sf-tests-opt-badge', item.badge));
        if (item.text) {
          const textSpan = el(doc, 'span');
          appendRichInline(textSpan, item.text, doc);
          li.append(textSpan);
        }
        list.append(li);
      }
      box.append(list);
      body.append(box);
      appendWhy(answer.why);
    } else {
      const prose = el(doc, 'p', 'sf-tests-prose');
      appendRichInline(prose, answer.text, doc);
      body.append(prose);
    }

    if (contextSourceCount && contextSourceCount > 0) {
      const chip = el(doc, 'div', 'sf-tests-context-chip');
      chip.dataset.sfTestsContextSources = 'true';
      const label = doc.createElement('span');
      label.append(doc.createTextNode(strings.context.sentChip(contextSourceCount)));
      chip.append(docIcon(), label);
      body.append(chip);
    }

    const actionBar = el(doc, 'div', 'sf-tests-action-bar');
    const copyPill = el(doc, 'button', 'sf-btn-secondary');
    copyPill.type = 'button';
    copyPill.dataset.sfTestsCopy = 'pill';
    copyPill.append(copyIcon(13), el(doc, 'span', undefined, strings.actions.copy));
    preventFocus(copyPill);

    const onCopy = buildCopyHandler(answer.copyText, strings, headerCopyBtn, copyPill);
    copyPill.addEventListener('click', onCopy);
    headerCopyBtn?.addEventListener('click', onCopy);

    const hint = el(doc, 'span', 'sf-tests-shortcut-hint');
    if (shortcut) {
      hint.append(el(doc, 'kbd', 'sf-kbd', shortcut), doc.createTextNode(` ${strings.actions.toggleHint}`));
    }

    actionBar.append(copyPill, hint);
    body.append(actionBar);
  };

  return {
    // A site that swaps its whole content for the next question takes the card with it.
    isOpen: () => open && host?.isConnected === true,

    render(state, meta) {
      const root = ensureHost();
      open = true;
      const strings = getTestsStrings(meta.language);

      let mood: MascotMood = 'listening';
      let title = strings.brand;
      let subtitle: string | undefined;
      let role = 'region';
      let showCopy = false;

      if (state.kind === 'working') {
        mood = 'thinking';
        title = state.phase === 'ocr' ? strings.status.ocr : strings.status.thinking;
        if (state.phase === 'thinking') subtitle = state.modelLabel;
      } else if (state.kind === 'answer') {
        mood = 'listening';
        title = strings.brand;
        subtitle = state.modelLabel;
        showCopy = true;
      } else if (state.kind === 'error') {
        mood = state.error === 'no-provider' ? 'sleeping' : 'worried';
        title = state.error === 'no-provider' ? strings.status.noProvider : strings.status.error;
        subtitle = state.modelLabel;
        role = 'alert';
      } else if (state.kind === 'notice') {
        mood = 'listening';
        title = strings.brand;
        role = 'alertdialog';
      }

      const card = el(doc, 'section', 'sf-tests-card');
      card.setAttribute('role', role);
      card.setAttribute('aria-label', strings.brand);
      card.dataset.sfTestsCard = state.kind;
      if (!meta.animations) card.dataset.sfMotion = 'off';
      if (position) {
        card.style.left = `${position.left}px`;
        card.style.top = `${position.top}px`;
        card.style.right = 'auto';
      }
      preventFocus(card);

      const accent = el(doc, 'div', 'sf-tests-accent');
      accent.setAttribute('aria-hidden', 'true');

      const header = el(doc, 'header', 'sf-tests-header');
      const headerLeft = el(doc, 'div', 'sf-tests-header-left');
      headerLeft.append(catMascotIcon(mood), el(doc, 'span', 'sf-tests-title', title));
      if (subtitle) headerLeft.append(el(doc, 'span', 'sf-tests-subtitle', subtitle));

      const headerActions = el(doc, 'div', 'sf-tests-header-actions');
      let headerCopyBtn: HTMLButtonElement | null = null;
      if (showCopy) {
        headerCopyBtn = el(doc, 'button', 'sf-tests-icon-btn');
        headerCopyBtn.type = 'button';
        headerCopyBtn.title = strings.actions.copy;
        headerCopyBtn.setAttribute('aria-label', strings.actions.copy);
        headerCopyBtn.dataset.sfTestsCopy = 'icon';
        headerCopyBtn.append(copyIcon(13));
        preventFocus(headerCopyBtn);
        headerActions.append(headerCopyBtn);
      }

      const closeBtn = el(doc, 'button', 'sf-tests-icon-btn');
      closeBtn.type = 'button';
      closeBtn.title = strings.actions.closeTooltip(meta.shortcut);
      closeBtn.setAttribute('aria-label', strings.actions.close);
      closeBtn.dataset.sfTestsClose = 'true';
      closeBtn.append(closeIcon());
      preventFocus(closeBtn);
      closeBtn.addEventListener('click', () => deps.onAction('close'));
      headerActions.append(closeBtn);

      header.append(headerLeft, headerActions);
      attachDrag(header, card);

      const body = el(doc, 'div', 'sf-tests-body');
      body.setAttribute('aria-live', 'polite');

      if (state.kind === 'working') {
        const steps = el(doc, 'div', 'sf-tests-steps');
        if (state.phase === 'ocr') {
          const step1 = el(doc, 'div', 'sf-tests-step sf-tests-step-active');
          step1.append(pawDots(doc), el(doc, 'span', undefined, strings.status.ocr));
          const step2 = el(doc, 'div', 'sf-tests-step sf-tests-step-pending');
          const pendingIcon = el(doc, 'span', 'sf-tests-step-icon sf-tests-step-icon-pending');
          pendingIcon.setAttribute('aria-hidden', 'true');
          step2.append(pendingIcon, el(doc, 'span', undefined, strings.status.thinking));
          steps.append(step1, step2);
        } else {
          if (state.ocrDone) {
            const step1 = el(doc, 'div', 'sf-tests-step sf-tests-step-done');
            const doneIcon = el(doc, 'span', 'sf-tests-step-icon sf-tests-step-icon-done');
            doneIcon.setAttribute('aria-hidden', 'true');
            doneIcon.append(checkIcon(11));
            step1.append(doneIcon, el(doc, 'span', undefined, strings.status.ocrDone));
            steps.append(step1);
          }
          const step2 = el(doc, 'div', 'sf-tests-step sf-tests-step-active');
          step2.append(pawDots(doc), el(doc, 'span', undefined, strings.status.thinking));
          steps.append(step2);
          if (state.contextName && state.contextDocCount) {
            const note = el(doc, 'div', 'sf-tests-context-note');
            note.dataset.sfTestsContextWorking = 'true';
            note.append(docIcon(), doc.createTextNode(strings.context.usingSet(state.contextName, state.contextDocCount)));
            steps.append(note);
          }
        }
        body.append(steps);
      } else if (state.kind === 'answer') {
        buildAnswerBody(body, state.answer, strings, meta.shortcut, headerCopyBtn, state.contextSourceCount);
      } else if (state.kind === 'notice') {
        const callout = el(doc, 'div', 'sf-tests-callout');
        const row = el(doc, 'div', 'sf-tests-callout-row');
        const badge = el(doc, 'span', 'sf-tests-badge sf-tests-badge-accent');
        badge.setAttribute('aria-hidden', 'true');
        badge.append(cameraIcon());
        row.append(badge, el(doc, 'p', 'sf-tests-callout-text', strings.notice.text(state.serviceName)));

        const actions = el(doc, 'div', 'sf-tests-notice-actions');
        const cancelBtn = el(doc, 'button', 'sf-btn-secondary sf-tests-notice-cancel', strings.notice.cancel);
        cancelBtn.type = 'button';
        cancelBtn.dataset.sfTestsNotice = 'cancel';
        preventFocus(cancelBtn);
        cancelBtn.addEventListener('click', () => deps.onAction('notice-cancel'));

        const sendBtn = el(doc, 'button', 'sf-btn-primary', strings.notice.send);
        sendBtn.type = 'button';
        sendBtn.dataset.sfTestsNotice = 'confirm';
        preventFocus(sendBtn);
        // The page can reach these buttons through the open shadow root.
        sendBtn.addEventListener('click', (event) => {
          if (event.isTrusted) deps.onAction('notice-confirm');
        });

        actions.append(cancelBtn, sendBtn);
        callout.append(row, actions);
        body.append(callout);
      } else if (state.kind === 'error') {
        const callout = el(doc, 'div', 'sf-tests-callout');
        const row = el(doc, 'div', 'sf-tests-callout-row');
        const badge = el(doc, 'span', 'sf-tests-badge');
        badge.setAttribute('aria-hidden', 'true');
        let messageText: string;
        let ctaText: string;
        let ctaAction: TestsCardAction['action'];

        if (state.error === 'no-provider') {
          badge.classList.add('sf-tests-badge-accent');
          badge.append(settingsIcon());
          messageText = strings.errors.noProvider;
          ctaText = strings.actions.openSettings;
          ctaAction = 'open-settings';
        } else if (state.error === 'no-text-no-vision') {
          badge.classList.add('sf-tests-badge-danger');
          badge.append(cameraOffIcon());
          messageText = strings.errors.noTextNoVision;
          ctaText = strings.actions.openSettings;
          ctaAction = 'open-settings';
        } else {
          badge.classList.add('sf-tests-badge-warn');
          badge.append(scanOffIcon());
          messageText = state.error === 'ocr-failed'
            ? strings.errors.ocrFailed
            : (state.message?.trim() || strings.errors.generic);
          ctaText = strings.actions.retry;
          ctaAction = 'retry';
        }

        row.append(badge, el(doc, 'p', 'sf-tests-callout-text', messageText));
        const cta = el(doc, 'button', 'sf-btn-primary', ctaText);
        cta.type = 'button';
        cta.dataset.sfTestsCta = ctaAction;
        preventFocus(cta);
        cta.addEventListener('click', (event) => {
          if (event.isTrusted) deps.onAction(ctaAction);
        });
        callout.append(row, cta);
        body.append(callout);
      }

      card.append(accent, header, body);
      // Preserve the style tag and replace only the rendered card node.
      const style = root.querySelector('style');
      root.replaceChildren(...(style ? [style, card] : [card]));
    },

    async hideForCapture() {
      if (!host || !host.isConnected) {
        if (needsClosePaint) {
          const painted = await (deps.afterPaint ? deps.afterPaint(() => true) : defaultAfterPaint(win, () => true));
          if (painted !== false) needsClosePaint = false;
          return { ok: true, confirmed: painted !== false };
        }
        return { ok: true, confirmed: true };
      }
      needsClosePaint = false;
      const cardEl = shadow?.querySelector<HTMLElement>('.sf-tests-card');
      const beforeRect = cardEl?.getBoundingClientRect();
      const vw = win.innerWidth;
      const vh = win.innerHeight;
      const rect = beforeRect && beforeRect.width > 0 && beforeRect.height > 0 && vw > 0 && vh > 0
        ? {
            x: Math.max(0, Math.min(1, beforeRect.left / vw)),
            y: Math.max(0, Math.min(1, beforeRect.top / vh)),
            width: Math.max(0, Math.min(1 - Math.max(0, beforeRect.left / vw), beforeRect.width / vw)),
            height: Math.max(0, Math.min(1 - Math.max(0, beforeRect.top / vh), beforeRect.height / vh)),
          }
        : undefined;
      // Set attribute matched inside the shadow root (:host([data-sf-hidden="true"])) since shadow :host !important
      // beats inline styles on the host element.
      host.dataset.sfHidden = 'true';
      try {
        if (host.matches(':popover-open')) host.hidePopover();
      } catch {
        // Ignore when popover API is unsupported.
      }
      void host.offsetHeight;
      const isHidden = () => {
        if (!host || !host.isConnected) return true;
        const hb = host.getBoundingClientRect();
        const cb = cardEl?.getBoundingClientRect();
        return hb.width === 0 && hb.height === 0 && (!cb || (cb.width === 0 && cb.height === 0));
      };
      const painted = await (deps.afterPaint ? deps.afterPaint(isHidden) : defaultAfterPaint(win, isHidden));
      const confirmed = painted !== false && isHidden();
      return { ok: true, confirmed, ...(rect ? { rect } : {}) };
    },

    close() {
      open = false;
      if (copyTimer !== undefined) {
        win.clearTimeout(copyTimer);
        copyTimer = undefined;
      }
      stopFullscreen?.();
      stopFullscreen = null;
      if (host?.isConnected) needsClosePaint = true;
      host?.remove();
      host = null;
      shadow = null;
    },
  };
}
