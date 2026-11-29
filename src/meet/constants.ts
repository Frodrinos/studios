/**
 * Everything the Meet adapter knows about Meet's markup and localized labels.
 *
 * This is the only file with Meet-specific strings. When Meet changes its UI,
 * start here. Labels are compared after `normalizeLabel()` (trimmed, lowercased,
 * whitespace collapsed, one Unicode form), so list them in any case.
 */

export interface MeetCaptionLocale {
  /** `aria-label` of the caption region (`role="region"`). */
  region: string;
  /** Speaker name Meet shows on the local user's own caption blocks. */
  self: readonly string[];
  /**
   * Checked against real Meet markup. In a verified UI language only its own label marks self speech,
   * so a remote participant whose display name matches the local user's stays a remote speaker.
   * Unverified languages are treated like an unknown one: any listed label, or the user's own name.
   */
  verified?: boolean;
}

/**
 * Meet UI languages the adapter knows, the most common first. EN, RU and UK are verified; the rest are
 * Meet's usual translations for users abroad and have not been checked against a live call.
 */
export const MEET_CAPTION_LOCALES: readonly MeetCaptionLocale[] = [
  { region: 'Captions', self: ['You'], verified: true },
  { region: 'Субтитры', self: ['Вы'], verified: true },
  { region: 'Субтитри', self: ['Ви'], verified: true },
  { region: 'Untertitel', self: ['Sie', 'Du'] },
  { region: 'Napisy', self: ['Ty'] },
  { region: 'Titulky', self: ['Vy', 'Ty'] },
  { region: 'Sous-titres', self: ['Vous'] },
  { region: 'Subtítulos', self: ['Tú', 'Usted'] },
  { region: 'Legendas', self: ['Você', 'Tu'] },
  { region: 'Sottotitoli', self: ['Tu'] },
  { region: 'Altyazılar', self: ['Siz', 'Sen'] },
  { region: 'Ondertiteling', self: ['Jij', 'U'] },
];

/** Every known caption region label. */
export const CAPTIONS_REGION_LABELS: readonly string[] = MEET_CAPTION_LOCALES.map(({ region }) => region);

/** Every known self label, in any language. */
export const SELF_SPEAKER_LABELS: readonly string[] = MEET_CAPTION_LOCALES.flatMap(({ self }) => self);

/** Attribute on the local participant's tile that may carry the user's display name. */
export const SELF_NAME_ATTRIBUTE = 'data-self-name';

/**
 * Start of the Google account button's `aria-label` in the EN, RU and UK UI:
 * "Google Account: Name (email)". Only the name part is kept.
 */
export const ACCOUNT_LABEL_PREFIXES: readonly string[] = ['Google Account:', 'Аккаунт Google:', 'Обліковий запис Google:'];

/** How long a read of the local user's display name is reused before the page is read again. */
export const LOCAL_NAME_REFRESH_MS = 5000;

/**
 * Fallbacks for when the ARIA/structure lookup finds nothing. Obfuscated names
 * seen in public Meet builds; unverified, Meet rotates them without notice.
 */
export const FALLBACK_SELECTORS = {
  region: ['div[jsname="dsyhDe"]', 'div[jscontroller="KPn5nb"]'],
  block: ['.nMcdL', '.TBMuR'],
  speaker: ['.NWpY1d', '.zs7s8d'],
  text: ['.ygicle', '.bh44bd', '.iTTPOb'],
} as const;

/**
 * Attributes watched on the whole page: changes that can turn an element into the caption region, or show
 * or hide it. `style` is left out on purpose: Meet restyles tiles and indicators every frame.
 */
export const WATCHED_ATTRIBUTES: readonly string[] = ['role', 'aria-label', 'aria-hidden', 'hidden'];

/** Attributes watched on the caption region alone (Meet can hide it with an inline `display: none`). */
export const REGION_WATCHED_ATTRIBUTES: readonly string[] = ['style'];

/**
 * Icon-font ligatures Meet shows only once the user joins: the leave-call button (`call_end`) and the
 * captions toggle (`closed_caption_off`, or `translate_cc` with translated captions). Icons are text in
 * Meet's symbol font, so the check works in every UI language. The landing page and the pre-join screen
 * have neither. `call_end` already shows while the user waits to be let in after "Ask to join"; starting
 * there is harmless. The captions toggle can move into the overflow menu in a narrow window, the leave
 * button does not. Re-check against a live call when Meet changes its toolbar.
 */
export const CALL_SURFACE_ICONS: readonly string[] = ['call_end', 'closed_caption_off', 'translate_cc'];

/** Elements rendered in Meet's icon fonts (the caption region's own icons use `google-symbols`). */
export const ICON_FONT_SELECTORS: readonly string[] = ['.google-symbols', '.material-icons-extended'];

/** How often a page without a call is checked for one. */
export const CALL_SURFACE_POLL_MS = 1000;

/**
 * A meeting URL that shows no known call marker for this long counts as a call anyway, so a Meet markup
 * change delays the assistant by a minute instead of disabling it.
 */
export const CALL_SURFACE_FALLBACK_MS = 60_000;

/**
 * How long the caption region may be missing before captions count as off.
 * Meet re-renders the region on layout changes; this keeps segment ids stable
 * across such swaps instead of reporting every block as removed and re-added.
 */
export const REGION_GRACE_MS = 500;

/**
 * While no region is attached, page changes that cannot add a region (Meet's constant
 * style updates) trigger a full-document region search at most this often. A change that
 * adds, shows or labels a region is handled at once.
 */
export const REGION_SEARCH_INTERVAL_MS = 500;

/**
 * Animation frames do not fire in background tabs. If a frame does not come
 * within this time, captions are processed on a timer instead.
 */
export const FRAME_FALLBACK_MS = 250;

/**
 * A block that vanished and a new block from the same speaker that appeared in
 * the same pass are treated as one re-rendered block when this share of the
 * shorter text is a common prefix.
 */
export const RERENDER_PREFIX_RATIO = 0.7;
