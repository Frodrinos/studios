/**
 * Applies an extension update only when no Meet call is open.
 *
 * Chrome installs a waiting update as soon as the extension is idle (service worker stopped, no
 * extension pages). MV3 does not re-inject content scripts into open tabs, so an update applied
 * mid-call kills the assistant in that call. While an update waits and a call is open, the worker
 * keeps itself busy with a cheap API call so Chrome keeps waiting, and it calls `runtime.reload()`
 * once the last call tab closes or leaves the meeting, or after four hours at the latest.
 */
import { isMeetCallUrl } from './runtime-messages';

export interface UpdateDeferralDeps {
  /** URLs of the open tabs that may be Meet calls (`tabs.query({ url: 'https://meet.google.com/*' })`). */
  meetTabUrls(): Promise<Array<string | undefined>>;
  /** Applies the update (`runtime.reload()`). */
  reload(): void;
  /** Any extension API call: it resets the worker's idle timer (`runtime.getPlatformInfo()`). */
  keepAlive(): Promise<unknown>;
  now?: () => number;
  setInterval?: (handler: () => void, ms: number) => unknown;
  clearInterval?: (id: unknown) => void;
}

export interface UpdateDeferral {
  /** Call from `runtime.onUpdateAvailable`. */
  updateAvailable(): void;
  /** Call when a tab closes or navigates, so the update lands as soon as the last call ends. */
  tabsChanged(): void;
}

/** Below the 30 s idle timeout of an MV3 service worker. */
const UPDATE_CHECK_INTERVAL_MS = 20_000;
/** A Meet tab left open on a finished call must not hold the update back forever. */
const MAX_UPDATE_DEFER_MS = 4 * 60 * 60 * 1000;

export function createUpdateDeferral(deps: UpdateDeferralDeps): UpdateDeferral {
  const now = deps.now ?? Date.now;
  const startInterval = deps.setInterval ?? ((handler, ms) => setInterval(handler, ms));
  const stopInterval = deps.clearInterval ?? ((id) => clearInterval(id as ReturnType<typeof setInterval>));
  let waitingSince: number | null = null;
  let timer: unknown;
  let applied = false;

  const apply = () => {
    if (applied) return;
    applied = true;
    stopInterval(timer);
    deps.reload();
  };

  const check = async () => {
    if (waitingSince === null || applied) return;
    let callOpen: boolean;
    try {
      callOpen = (await deps.meetTabUrls()).some(isMeetCallUrl);
    } catch {
      callOpen = false;
    }
    if (!callOpen || now() - waitingSince >= MAX_UPDATE_DEFER_MS) return apply();
    void deps.keepAlive().catch(() => {});
  };

  return {
    updateAvailable() {
      if (waitingSince !== null) return;
      waitingSince = now();
      timer = startInterval(() => void check(), UPDATE_CHECK_INTERVAL_MS);
      void check();
    },
    tabsChanged() {
      void check();
    },
  };
}
