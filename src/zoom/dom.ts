/**
 * Read-only helpers that locate and parse the Zoom web client's caption DOM.
 *
 * Assumed structure of the floating overlay (class names, see constants.ts):
 *
 *   .live-transcription-subtitle__overlay-container / __box…   region
 *     …wrappers
 *       #live-transcription-subtitle                         one row per caption line (id repeated)
 *         .zmu-data-selector-item__icon                      speaker avatar: initials or img
 *         span.live-transcription-subtitle__item             caption text
 *
 * The older overlay is `__box > #live-transcription-subtitle.live-transcription-subtitle__item` (text
 * only). Without the overlay, the full-transcript side panel is read instead (names, no avatars).
 * Zoom marks `#root` `aria-hidden` while dialogs are open with captions still on screen, so only an
 * element's own `hidden` attribute and inline `display: none` count as hidden, never `aria-hidden`.
 */
import type { CaptionDom } from '@/src/meet/adapter';
import { type CaptionBlock, MAX_DISPLAY_NAME_LENGTH, normalizeLabel, normalizeText } from '@/src/meet/dom';
import {
  CAPTION_AVATAR_SELECTOR,
  CAPTION_CONTAINER_SELECTORS,
  CAPTION_ROW_SELECTOR,
  CAPTION_TEXT_SELECTOR,
  CAPTION_TRANSLATION_CLASS,
  EMPTY_REGION_SELECTORS,
  PARTICIPANT_SELECTORS,
  REGION_WATCHED_ATTRIBUTES,
  SELF_LABEL_WORDS,
  TRANSCRIPT_PANEL,
  UNKNOWN_SPEAKER,
  WATCHED_ATTRIBUTES,
} from './constants';

const ROW_OR_TEXT = `${CAPTION_ROW_SELECTOR}, ${CAPTION_TEXT_SELECTOR}`;
const EMPTY_REGION = EMPTY_REGION_SELECTORS.join(',');
const ANY_REGION = `${ROW_OR_TEXT}, ${EMPTY_REGION}, ${TRANSCRIPT_PANEL.item}`;

/** Hidden by the element's own attributes only (no layout reads, no ancestors). */
export function isHidden(element: Element): boolean {
  return element.hasAttribute('hidden') || (element as HTMLElement).style?.display === 'none';
}

/** Hidden by its own or an ancestor's attributes (Zoom hides the overlay box, not always the outer container). */
function isHiddenOnPage(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (isHidden(node)) return true;
  }
  return false;
}

/** The element that holds every overlay row: the outermost known container, else the row's parent. */
function regionOfRow(row: Element): Element {
  for (const selector of CAPTION_CONTAINER_SELECTORS) {
    const container = row.closest(selector);
    if (container) return container;
  }
  return row.parentElement ?? row;
}

/**
 * The caption region: the overlay holding the rows, an empty overlay (captions on, nobody spoke yet),
 * or the full-transcript panel. Null when captions are off.
 */
export function findCaptionRegion(root: ParentNode): Element | null {
  for (const row of root.querySelectorAll(ROW_OR_TEXT)) {
    const region = regionOfRow(row);
    if (!isHiddenOnPage(region)) return region;
  }
  for (const element of root.querySelectorAll(EMPTY_REGION)) {
    if (!isHiddenOnPage(element)) return element;
  }
  const item = root.querySelector(TRANSCRIPT_PANEL.item);
  if (item) return item.closest(TRANSCRIPT_PANEL.container) ?? item.parentElement;
  return null;
}

export function isCaptionRegion(element: Element): boolean {
  return element.matches(ANY_REGION);
}

export function containsCaptionRegion(node: Node): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const element = node as Element;
  return element.matches(ANY_REGION) || element.querySelector(ANY_REGION) !== null;
}

/** Caption rows in on-screen order: overlay rows, else full-transcript rows. */
export function readCaptionBlocks(region: Element): CaptionBlock[] {
  const rows = overlayRows(region);
  if (rows.length > 0) return rows.map(readOverlayRow);
  return readTranscriptPanel(region);
}

/** Rows marked by the repeated id; text items outside such a row are rows of their own. */
function overlayRows(region: Element): Element[] {
  const rows = [...region.querySelectorAll(CAPTION_ROW_SELECTOR)];
  if (region.matches(CAPTION_ROW_SELECTOR)) rows.unshift(region);
  for (const item of region.querySelectorAll(CAPTION_TEXT_SELECTOR)) {
    if (!item.closest(CAPTION_ROW_SELECTOR) && !item.classList.contains(CAPTION_TRANSLATION_CLASS)) rows.push(item);
  }
  // Nested matches (an id row inside another) keep only the outer one.
  return rows.filter((row) => !rows.some((other) => other !== row && other.contains(row)));
}

function readOverlayRow(row: Element): CaptionBlock {
  const avatar = row.querySelector(CAPTION_AVATAR_SELECTOR) ?? row.querySelector('img, [aria-hidden="true"]');
  const items = row.matches(CAPTION_TEXT_SELECTOR)
    ? [row]
    : [...row.querySelectorAll(CAPTION_TEXT_SELECTOR)].filter((item) => !item.classList.contains(CAPTION_TRANSLATION_CLASS));
  let text: string;
  if (items.length > 0) {
    text = items.map((item) => item.textContent ?? '').join(' ');
  } else {
    text = '';
    for (const node of row.childNodes) {
      if (!(avatar && node.contains(avatar))) text += ` ${node.textContent ?? ''}`;
    }
  }
  return { element: row, speaker: avatarLabel(avatar) || UNKNOWN_SPEAKER, text: normalizeText(text) };
}

/** Initials, else the photo's alt text. The overlay never shows the full name. */
function avatarLabel(avatar: Element | null): string {
  if (!avatar) return '';
  const initials = normalizeText(avatar.textContent);
  if (initials) return initials;
  const img = avatar.matches('img') ? avatar : avatar.querySelector('img');
  return normalizeText(img?.getAttribute('alt'));
}

/** The speaker each panel row was first seen with, so a row keeps its name after the row above unmounts. */
const panelSpeakers = new WeakMap<Element, string>();

function readTranscriptPanel(region: Element): CaptionBlock[] {
  const blocks: CaptionBlock[] = [];
  let speaker = '';
  for (const row of region.querySelectorAll(TRANSCRIPT_PANEL.item)) {
    const nameElement = row.querySelector(TRANSCRIPT_PANEL.name);
    const name = normalizeText((nameElement?.querySelector('b') ?? nameElement)?.textContent).replace(/\s*\([^)]*\)$/, '');
    speaker = name || panelSpeakers.get(row) || speaker;
    if (!speaker) continue;
    if (!panelSpeakers.has(row)) panelSpeakers.set(row, speaker);
    const text = normalizeText(row.querySelector(TRANSCRIPT_PANEL.message)?.textContent);
    blocks.push({ element: row, speaker, text });
  }
  return blocks;
}

const selfWords = new Set(SELF_LABEL_WORDS.map(normalizeLabel));

/**
 * The local user's display name from the participants list ("Jane Doe (Me)"), when that panel is open.
 * Undefined otherwise. Callers must never log the result.
 */
export function readLocalUserName(root: ParentNode): string | undefined {
  for (const element of root.querySelectorAll(PARTICIPANT_SELECTORS.label)) {
    const parts = normalizeLabel(element.textContent).replace(/[()]/g, '').split(',').map((part) => part.trim());
    if (!parts.some((part) => selfWords.has(part))) continue;
    const name = normalizeText(element.parentElement?.querySelector(PARTICIPANT_SELECTORS.name)?.textContent);
    if (name && name.length <= MAX_DISPLAY_NAME_LENGTH && !name.includes('@')) return name;
  }
  return undefined;
}

/**
 * Self speech: only a full-transcript name equal to the local user's name. Overlay rows carry initials,
 * and a remote participant with the same initials must stay answerable.
 */
export function isLocalCaptionSpeaker(speaker: string, _region: Element | null, localUserName?: string): boolean {
  return Boolean(localUserName) && normalizeLabel(speaker) === normalizeLabel(localUserName);
}

export const zoomCaptionDom: CaptionDom = {
  findCaptionRegion,
  isCaptionRegion,
  containsCaptionRegion,
  isHidden,
  readCaptionBlocks,
  isLocalCaptionSpeaker,
  readLocalUserName,
  watchedAttributes: WATCHED_ATTRIBUTES,
  regionWatchedAttributes: REGION_WATCHED_ATTRIBUTES,
};
