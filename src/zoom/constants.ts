/**
 * Everything the Zoom adapter knows about the Zoom web client's markup (app.zoom.us/wc and company
 * `*.zoom.us/wc` hosts). This is the only file with Zoom-specific selectors: when Zoom changes its UI,
 * start here, and capture the live DOM with the debug trace (`localStorage.suflyorDebug = '1'`).
 *
 * The web client is a React app with readable BEM class names. Sources: open-source caption readers for
 * the Zoom web client and their live captures (2026 builds 7.1 and 7.2). The overlay shows no speaker
 * names, only an avatar with initials or a photo; the full-transcript side panel shows names.
 */

/**
 * One caption row of the floating subtitle overlay. Zoom gives every row this id (so it is not unique);
 * the older overlay puts it on the text element itself.
 */
export const CAPTION_ROW_SELECTOR = '[id="live-transcription-subtitle"]';

/** The caption text in a row. */
export const CAPTION_TEXT_SELECTOR = '.live-transcription-subtitle__item';

/** A translated line shown under the original one: never read, the original is the speech. */
export const CAPTION_TRANSLATION_CLASS = 'live-transcription-subtitle__yellowitem';

/** The speaker's avatar in a row: a `div` with initials or an `img`. Marked `aria-hidden`. */
export const CAPTION_AVATAR_SELECTOR = '.zmu-data-selector-item__icon';

/**
 * Containers around the rows, the outermost first. The region is the first one that holds a row, so
 * every row of the overlay is read from one element.
 */
export const CAPTION_CONTAINER_SELECTORS: readonly string[] = [
  '.live-transcription-subtitle__overlay-container',
  '[class*="live-transcription-subtitle__box"]',
  '.lt-subtitle-wrap',
];

/** Containers that exist while captions are on even before anyone speaks. */
export const EMPTY_REGION_SELECTORS: readonly string[] = [
  '.live-transcription-subtitle__overlay-container',
  '[class*="live-transcription-subtitle__box"]',
];

/**
 * The full-transcript side panel ("View full transcript"). Read only when the overlay is absent. A name
 * heads a row only when the speaker changes, so later rows carry the last name forward. The list is
 * virtualized: rows far from the viewport are unmounted.
 */
export const TRANSCRIPT_PANEL = {
  container: '#full-transcription, .new-lt-list-container',
  item: '.lt-full-transcript__item',
  name: '.lt-full-transcript__display-name',
  message: '.lt-full-transcript__message',
} as const;

/** The participants list entry of the local user: its label reads "(Me)", "(Host, me)" and so on. */
export const PARTICIPANT_SELECTORS = {
  label: '.participants-item__name-label',
  name: '.participants-item__display-name',
} as const;

/** Words in a participant label that mark the local user, in the EN, RU and UK UI. Unverified for RU and UK. */
export const SELF_LABEL_WORDS: readonly string[] = ['me', 'я'];

/** Speaker label for a row whose avatar has no initials or alt text. */
export const UNKNOWN_SPEAKER = 'Speaker';

/** The leave button, shown only once the user is in the meeting (not in the preview or waiting room). */
export const CALL_SURFACE_SELECTORS: readonly string[] = ['.footer__leave-btn-container', '[class*="footer__leave-btn"]'];

/**
 * The web client shell that hosts the meeting in a same-origin iframe. The content script runs in both
 * frames; the shell frame must never start a session of its own.
 */
export const WEB_CLIENT_IFRAME_SELECTOR = 'iframe#webclient';

/**
 * Attributes watched on the whole page: changes that may add, show or hide the caption overlay. `class`
 * and `style` are left out on purpose: React restyles video tiles all the time. The overlay arrives as
 * added nodes, and a box hidden by its own style stays watched by the region observer.
 */
export const WATCHED_ATTRIBUTES: readonly string[] = ['id', 'hidden'];

/** Attributes watched on the region alone: Zoom hides retained rows and the box with an inline style. */
export const REGION_WATCHED_ATTRIBUTES: readonly string[] = ['style', 'class'];

/** Elements the debug trace describes when it captures the caption DOM. */
export const DEBUG_CANDIDATE_SELECTOR =
  '[id*="transcription"], [class*="transcription"], [class*="subtitle"], [class*="caption"], [class*="lt-full-transcript"]';
