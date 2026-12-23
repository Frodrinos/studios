/**
 * One-off runtime messages between the meeting content scripts, extension pages and the background
 * (long-lived streams use Ports, see GENERATE_PORT and SETTINGS_PORT in contracts), and the meeting URL
 * checks their senders need.
 */
import type { ChatGptLimitWarning } from '@/src/providers/chatgpt-usage';
import type { MeetingPlatform, ProviderError, ScreenCapture, SettingsEdit } from './contracts';

export interface ShortcutBindings {
  toggleOverlay: string | null;
  answerLatest: string | null;
  screenQuestion: string | null;
}

/** Content → background. */
export type ContentToBackgroundMessage =
  | { type: 'suflyor/open-settings' }
  | { type: 'suflyor/get-limit-warning' }
  | { type: 'suflyor/get-shortcuts' }
  /**
   * A screenshot of the sender's tab for a screen question (see src/core/screen-capture.ts). `region` is the
   * shared screen's part of the tab, as fractions of its size: text is read there.
   */
  | {
      type: 'suflyor/screen-capture';
      probe?: boolean;
      region?: { x: number; y: number; width: number; height: number };
      /** Overlay rectangle to redact when hiding could not be confirmed before capture (fail closed). */
      redactRect?: { x: number; y: number; width: number; height: number };
      /** Opaque destination identity returned by probe; capture refuses if the active connection changed. */
      expectedDestination?: string;
    }
  /** The image and text of a capture, once its text is read. */
  | { type: 'suflyor/screen-result'; captureId: string }
  /** The user confirmed the one-time "a screenshot will be sent" notice. */
  | { type: 'suflyor/screen-acknowledge' };

/**
 * Why a screen question cannot go on: 'unavailable' (no consented connection), 'unacknowledged' (the one-time
 * notice was not confirmed), 'needs-shortcut' (no activeTab grant yet: the user presses the shortcut once),
 * 'not-visible' (the meeting tab is not the visible one), 'no-text' (the model takes no images and no text was read
 * on the screen), 'failed' (Chrome could not take or encode the screenshot).
 */
export type ScreenCaptureFailure =
  | 'unavailable' | 'unacknowledged' | 'needs-shortcut' | 'not-visible' | 'no-text' | 'failed';

/** Reply to 'suflyor/screen-capture'. A capture names its result (`captureId`); a probe does not. */
export type ScreenCaptureResponse =
  | { ok: true; acknowledged: boolean; captureId?: string; destination?: string }
  | { ok: false; reason: ScreenCaptureFailure };

/** Reply to 'suflyor/screen-result'. */
export type ScreenResultResponse =
  | { ok: true; capture: ScreenCapture }
  | { ok: false; reason: ScreenCaptureFailure };

/** Reply to 'suflyor/open-settings': false when Chrome would not open the toolbar popup. */
export type OpenSettingsResponse = { opened: boolean };

/** Extension pages (popup, onboarding) → background. Never accepted from content scripts. */
export type ExtensionAuthMessage =
  | { type: 'suflyor/auth-start'; provider: 'chatgpt' | 'openrouter'; newAccount?: boolean }
  | { type: 'suflyor/chatgpt-refresh' }
  | { type: 'suflyor/auth-clear-status' }
  /** Values an extension page had not saved yet when it closed. */
  | { type: 'suflyor/settings-edits'; edits: SettingsEdit[] }
  | { type: 'suflyor/answer-test'; tabId?: number }
  | { type: 'suflyor/docs-invalidate'; setId?: string }
  | { type: 'suflyor/docs-activate'; setId: string; confirmConnectionIdentity?: string }
  | { type: 'suflyor/docs-deactivate' }
  | { type: 'suflyor/docs-set-enabled'; enabled: boolean }
  | { type: 'suflyor/docs-get-activation' }
  | { type: 'suflyor/docs-ingest'; jobId: string; setId: string }
  | { type: 'suflyor/docs-ingest-cancel'; jobId: string };

export type ChatGptRefreshResponse = { ok: true } | { ok: false; error: ProviderError };

/** Keyboard commands (manifest `commands`) the background relays to the meeting tab. */
export type MeetingCommand = 'toggle-overlay' | 'answer-latest' | 'screen-question';
export const MEETING_COMMANDS: readonly MeetingCommand[] = ['toggle-overlay', 'answer-latest', 'screen-question'];
/** Standalone Tests keyboard command (works on any tab via activeTab + scripting). */
export const ANSWER_TEST_COMMAND = 'answer-test';

/** Background → content (relayed keyboard commands, non-sensitive limit warnings, settings nudges). */
export type BackgroundToContentMessage =
  | { type: 'suflyor/command'; command: MeetingCommand }
  | { type: 'suflyor/limit-warning'; warning: ChatGptLimitWarning | null }
  /** Settings changed. Carries nothing: a content script whose settings port is down reconnects for them. */
  | { type: 'suflyor/settings-changed' }
  /** Zoom access was removed: Zoom content scripts stop until the page is reloaded. */
  | { type: 'suflyor/zoom-access-removed' }
  /** User triggered Tests (Alt+Q) on a meeting tab: show a short hint pointing to Screen Question (Alt+S). */
  | { type: 'suflyor/tests-meeting-hint' };

/** Popup → meeting content script (tabs.sendMessage); the reply is an `AssistantStatus`. */
export type StatusQueryMessage = { type: 'suflyor/status' };

const MEET_ORIGIN = 'https://meet.google.com';

/** Match pattern for every Meet tab, for `tabs.query`. */
export const MEET_TABS = `${MEET_ORIGIN}/*`;

export function isMeetUrl(url: string | undefined): boolean {
  try {
    return new URL(url ?? '').origin === MEET_ORIGIN;
  } catch {
    return false;
  }
}

/** The meeting code of `https://meet.google.com/abc-defg-hij`, or null for any other page. */
export function meetCallId(url: string | undefined): string | null {
  if (!isMeetUrl(url)) return null;
  const match = /^\/([a-z]{3,4}-[a-z]{4}-[a-z]{3,4})(?:\/|$)/i.exec(new URL(url!).pathname);
  return match ? match[1]!.toLowerCase() : null;
}

/** Meeting pages look like `https://meet.google.com/abc-defg-hij`; the landing page does not. */
export function isMeetCallUrl(url: string | undefined): boolean {
  return meetCallId(url) !== null;
}

/**
 * Zoom web client pages: `https://app.zoom.us/wc/…`, `https://zoom.us/wc/…`, cluster hosts such as
 * `us02web.zoom.us` and company vanity hosts such as `acme.zoom.us`. Only the `/wc/` path is the web
 * client; the rest of zoom.us is the marketing site and account pages.
 */
const ZOOM_HOST = 'zoom.us';
const ZOOM_WEB_CLIENT_PATH = '/wc/';

/** The optional host permission the Zoom content script needs (Chrome ignores the path for hosts). */
export const ZOOM_HOST_PERMISSION = `https://*.${ZOOM_HOST}/*`;

/** Where the Zoom content script is registered: every frame of the web client, the meeting iframe too. */
export const ZOOM_CONTENT_MATCHES: readonly string[] = [`https://*.${ZOOM_HOST}${ZOOM_WEB_CLIENT_PATH}*`];

/** Match patterns for every tab that may hold a call, for `tabs.query`. Zoom tabs match only with access. */
export const MEETING_TABS: string[] = [MEET_TABS, ...ZOOM_CONTENT_MATCHES];

function zoomWebClientUrl(url: string | undefined): URL | null {
  try {
    const parsed = new URL(url ?? '');
    const host = parsed.hostname;
    const zoomHost = host === ZOOM_HOST || host.endsWith(`.${ZOOM_HOST}`);
    const ok = parsed.protocol === 'https:' && parsed.port === '' && zoomHost && parsed.pathname.startsWith(ZOOM_WEB_CLIENT_PATH);
    return ok ? parsed : null;
  } catch {
    return null;
  }
}

/** A Zoom web client page (any frame), on zoom.us or one of its subdomains, over https on the default port. */
export function isZoomUrl(url: string | undefined): boolean {
  return zoomWebClientUrl(url) !== null;
}

/**
 * What names the call on a Zoom meeting page: the id of `/wc/<id>/join`, `/wc/join/<id>`, `/wc/<id>/start` and
 * `/wc/start/<id>` (9 to 11 digits), or `my/<name>` of a personal link. Null for any other page: the web client
 * home and the leave page are not calls.
 */
export function zoomCallId(url: string | undefined): string | null {
  const path = zoomWebClientUrl(url)?.pathname ?? '';
  const match = /^\/wc\/(?:(\d{9,11})\/(?:join|start)|(?:join|start)\/(\d{9,11})|(my\/[^/]+))(?:\/|$)/i.exec(path);
  return match ? (match[1] ?? match[2] ?? match[3]!).toLowerCase() : null;
}

export function isZoomCallUrl(url: string | undefined): boolean {
  return zoomCallId(url) !== null;
}

/** The platform a page belongs to, or null for any other page. */
export function platformOfUrl(url: string | undefined): MeetingPlatform | null {
  if (isMeetUrl(url)) return 'meet';
  if (isZoomUrl(url)) return 'zoom';
  return null;
}

/** A page a meeting content script may run on: Meet, or the Zoom web client. */
export function isMeetingPageUrl(url: string | undefined): boolean {
  return platformOfUrl(url) !== null;
}

/**
 * Any meeting tab where standalone Tests (Alt+Q) must not run: Meet pages and Zoom web client URLs
 * (`/wc`, `/wc/…`, `/webclient`, `/webclient/…` on `zoom.us` or its subdomains).
 */
export function isMeetingTabUrl(url: string | undefined): boolean {
  if (isMeetingPageUrl(url)) return true;
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === ZOOM_HOST || host.endsWith(`.${ZOOM_HOST}`)) {
      return /^\/(?:wc|webclient)(?:\/|$)/i.test(parsed.pathname);
    }
    return false;
  } catch {
    return false;
  }
}

/** A Meet meeting or a Zoom web client meeting. */
export function isMeetingCallUrl(url: string | undefined): boolean {
  return isMeetCallUrl(url) || isZoomCallUrl(url);
}
