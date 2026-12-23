/**
 * Read-only helpers that locate and parse Meet's caption DOM.
 *
 * Assumed structure (roles and nesting, not class names):
 *
 *   [role=region][aria-label=Captions]
 *     …wrappers
 *       block                     one per caption block
 *         header                  the child that holds the avatar
 *           img                   speaker avatar
 *           …name                 speaker display name (header text)
 *         body…                   every other child: the caption text
 */
import {
  ACCOUNT_LABEL_PREFIXES,
  CAPTIONS_REGION_LABELS,
  FALLBACK_SELECTORS,
  MEET_CAPTION_LOCALES,
  SELF_NAME_ATTRIBUTE,
  SELF_SPEAKER_LABELS,
} from './constants';

export interface CaptionBlock {
  element: Element;
  speaker: string;
  text: string;
}

/** Collapses whitespace and trims. Meet pads caption spans with spaces and newlines. */
export function normalizeText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** Text compared case-insensitively, in one Unicode form ("Tú" typed or composed). */
export function normalizeLabel(value: string | null | undefined): string {
  return normalizeText(value).normalize('NFC').toLowerCase();
}

const regionLabels = new Set(CAPTIONS_REGION_LABELS.map(normalizeLabel));
const selfLabels = new Set(SELF_SPEAKER_LABELS.map(normalizeLabel));

export function isSelfLabel(speaker: string): boolean {
  return selfLabels.has(normalizeLabel(speaker));
}

/** True when the element is hidden by its own attributes (no layout reads). */
export function isHidden(element: Element): boolean {
  return (
    element.hasAttribute('hidden') ||
    element.getAttribute('aria-hidden') === 'true' ||
    (element as HTMLElement).style?.display === 'none'
  );
}

const ARIA_REGION_SELECTOR = '[role="region"][aria-label]';
const FALLBACK_REGION_SELECTOR = FALLBACK_SELECTORS.region.join(',');

function hasCaptionsLabel(element: Element): boolean {
  return regionLabels.has(normalizeLabel(element.getAttribute('aria-label')));
}

/** True when the element is a caption region by ARIA or by a fallback selector (hidden or not). */
export function isCaptionRegion(element: Element): boolean {
  return (
    (element.matches(ARIA_REGION_SELECTOR) && hasCaptionsLabel(element)) || element.matches(FALLBACK_REGION_SELECTOR)
  );
}

/** True when the node is or contains a caption region. Cost is bounded by the node's own subtree. */
export function containsCaptionRegion(node: Node): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const element = node as Element;
  return (
    isCaptionRegion(element) ||
    [...element.querySelectorAll(ARIA_REGION_SELECTOR)].some(hasCaptionsLabel) ||
    element.querySelector(FALLBACK_REGION_SELECTOR) !== null
  );
}

/** Finds the visible caption region under `root`, or null when captions are off. */
export function findCaptionRegion(root: ParentNode): Element | null {
  for (const element of root.querySelectorAll(ARIA_REGION_SELECTOR)) {
    if (hasCaptionsLabel(element) && !isHidden(element)) return element;
  }
  for (const selector of FALLBACK_SELECTORS.region) {
    const element = root.querySelector(selector);
    if (element && !isHidden(element)) return element;
  }
  return null;
}

/** Caption blocks inside the region, in on-screen order. Blocks without a speaker yet are skipped. */
export function readCaptionBlocks(region: Element): CaptionBlock[] {
  const blocks = new Map<Element, CaptionBlock>();
  for (const avatar of region.querySelectorAll('img')) {
    const block = blockFromAvatar(avatar, region);
    if (block && !blocks.has(block.element)) blocks.set(block.element, block);
  }
  return blocks.size > 0 ? [...blocks.values()] : readFallbackBlocks(region);
}

/**
 * Walks up from an avatar to the block: the nearest ancestor where the child
 * holding the avatar has text (the speaker name), at least one other child
 * exists (the caption body), and no second avatar is inside.
 */
function blockFromAvatar(avatar: Element, region: Element): CaptionBlock | null {
  if (avatar.closest('button, [role="button"]')) return null;
  let header: Element = avatar;
  let block = avatar.parentElement;
  while (block && block !== region) {
    const speaker = normalizeText(header.textContent);
    if (speaker && block.childElementCount > 1) {
      if (block.querySelectorAll('img').length !== 1) return null;
      let text = '';
      for (const node of block.childNodes) {
        if (node !== header) text += ` ${node.textContent ?? ''}`;
      }
      return { element: block, speaker, text: normalizeText(text) };
    }
    header = block;
    block = block.parentElement;
  }
  return null;
}

function readFallbackBlocks(region: Element): CaptionBlock[] {
  const blocks: CaptionBlock[] = [];
  for (const element of region.querySelectorAll(FALLBACK_SELECTORS.block.join(','))) {
    const speaker = normalizeText(element.querySelector(FALLBACK_SELECTORS.speaker.join(','))?.textContent);
    const text = normalizeText(element.querySelector(FALLBACK_SELECTORS.text.join(','))?.textContent);
    if (speaker) blocks.push({ element, speaker, text });
  }
  return blocks;
}

export const MAX_DISPLAY_NAME_LENGTH = 80;
const ACCOUNT_SELECTOR = ACCOUNT_LABEL_PREFIXES.map((prefix) => `[aria-label^="${prefix}"]`).join(',');

/**
 * The local user's display name as Meet shows it: the self tile's `data-self-name`, else the name part of
 * the Google account button label. Undefined when neither is on the page or the value is only the
 * localized "You" label. Callers must never log the result.
 */
export function readLocalUserName(root: ParentNode): string | undefined {
  for (const element of root.querySelectorAll(`[${SELF_NAME_ATTRIBUTE}]`)) {
    const name = cleanDisplayName(element.getAttribute(SELF_NAME_ATTRIBUTE));
    if (name) return name;
  }
  for (const element of root.querySelectorAll(ACCOUNT_SELECTOR)) {
    const label = element.getAttribute('aria-label') ?? '';
    const prefix = ACCOUNT_LABEL_PREFIXES.find((p) => label.startsWith(p));
    const name = prefix && cleanDisplayName(label.slice(prefix.length));
    if (name) return name;
  }
  return undefined;
}

/** Keeps the name only: drops "(email)" or anything after a line break, and rejects labels and addresses. */
function cleanDisplayName(value: string | null): string | undefined {
  const name = normalizeText(value?.split(/[\n(]/)[0]);
  if (!name || name.length > MAX_DISPLAY_NAME_LENGTH || name.includes('@') || isSelfLabel(name)) return undefined;
  return name;
}

/**
 * Whether a caption block is the local user's own. In a verified Meet UI language only that language's
 * "You" label counts: display names are shared, and a remote namesake must stay answerable. When the
 * region's language is unknown (fallback selectors, a language not listed) or unverified, any listed
 * "You" label counts, and so does a speaker named exactly like the local user.
 */
export function isLocalCaptionSpeaker(speaker: string, region: Element | null, localUserName?: string): boolean {
  const name = normalizeLabel(speaker);
  if (!name) return false;
  const regionLabel = normalizeLabel(region?.getAttribute('aria-label'));
  const locale = MEET_CAPTION_LOCALES.find((candidate) => normalizeLabel(candidate.region) === regionLabel);
  if (locale?.verified) return locale.self.some((label) => normalizeLabel(label) === name);
  return selfLabels.has(name) || (Boolean(localUserName) && name === normalizeLabel(localUserName));
}
