/**
 * One-off runtime messages between the Meet content script, extension pages and the background
 * (long-lived streams use Ports, see GENERATE_PORT and SETTINGS_PORT in contracts), and the Meet URL
 * checks their senders need.
 */
import type { ChatGptLimitWarning } from '@/src/providers/chatgpt-usage';
import type { ProviderError } from './contracts';

export interface ShortcutBindings {
  toggleOverlay: string | null;
  answerLatest: string | null;
}

/** Content → background. */
export type ContentToBackgroundMessage =
  | { type: 'suflyor/open-settings' }
  | { type: 'suflyor/get-limit-warning' }
  | { type: 'suflyor/get-shortcuts' };

/** Reply to 'suflyor/open-settings': false when Chrome would not open the toolbar popup. */
export type OpenSettingsResponse = { opened: boolean };

/** Extension pages (popup, onboarding) → background. Never accepted from content scripts. */
export type ExtensionAuthMessage =
  | { type: 'suflyor/auth-start'; provider: 'chatgpt' | 'openrouter'; newAccount?: boolean }
  | { type: 'suflyor/chatgpt-refresh' }
  | { type: 'suflyor/auth-clear-status' };

export type ChatGptRefreshResponse = { ok: true } | { ok: false; error: ProviderError };

/** Background → content (relayed keyboard commands, non-sensitive limit warnings, settings nudges). */
export type BackgroundToContentMessage =
  | { type: 'suflyor/command'; command: 'toggle-overlay' | 'answer-latest' }
  | { type: 'suflyor/limit-warning'; warning: ChatGptLimitWarning | null }
  /** Settings changed. Carries nothing: a content script whose settings port is down reconnects for them. */
  | { type: 'suflyor/settings-changed' };

/** Popup → Meet content script (tabs.sendMessage); the reply is an `AssistantStatus`. */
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

/** Meeting pages look like `https://meet.google.com/abc-defg-hij`; the landing page does not. */
export function isMeetCallUrl(url: string | undefined): boolean {
  try {
    const parsed = new URL(url ?? '');
    return parsed.origin === MEET_ORIGIN && /^\/[a-z]{3,4}-[a-z]{4}-[a-z]{3,4}(?:\/|$)/i.test(parsed.pathname);
  } catch {
    return false;
  }
}
