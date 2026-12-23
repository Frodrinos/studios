import { browser } from 'wxt/browser';

/** Below the 30 s idle timeout of an MV3 service worker. */
const PING_INTERVAL_MS = 20_000;
/** Longer than two Tests attempts with five silent minutes each. A backstop so that no hold lasts for good. */
const MAX_HOLD_MS = 30 * 60_000;

/**
 * Keeps the service worker alive while an answer is on its way. Chrome stops a worker after 30 s
 * without extension events or API calls, and bytes that arrive from `fetch` do not count.
 * Returns the function that ends the hold.
 */
export function holdWorker(): () => void {
  const ping = async () => {
    await browser.runtime.getPlatformInfo();
  };
  const interval = setInterval(() => void ping().catch(() => {}), PING_INTERVAL_MS);
  const limit = setTimeout(() => clearInterval(interval), MAX_HOLD_MS);
  return () => {
    clearInterval(interval);
    clearTimeout(limit);
  };
}
