/**
 * Zoom access can be taken away in Chrome while a call is open. The content script already in the page
 * keeps running then, so the background tells it to stop and refuses whatever it still asks for.
 */
import { isZoomUrl } from '@/src/core/runtime-messages';

export interface ZoomAccessGuardDeps {
  hasAccess(): Promise<boolean>;
  /** Every open tab: Chrome hides the URLs of Zoom tabs once access is gone. */
  tabIds(): Promise<number[]>;
  /** Tells the Zoom content scripts of a tab to stop. Other tabs ignore it. */
  stopTab(tabId: number): void;
  /** Aborts the answers running for Zoom pages. */
  abortAnswers(): void;
}

export interface ZoomAccessGuard {
  /** False for a Zoom page without access; its tab is then told to stop, in case it missed the first call. */
  allows(sender: { url?: string; tab?: { id?: number } } | undefined): Promise<boolean>;
  /** Call for every removed permission. */
  permissionsRemoved(): Promise<void>;
}

export function createZoomAccessGuard(deps: ZoomAccessGuardDeps): ZoomAccessGuard {
  return {
    async allows(sender) {
      if (!isZoomUrl(sender?.url) || (await deps.hasAccess())) return true;
      if (sender?.tab?.id !== undefined) deps.stopTab(sender.tab.id);
      return false;
    },
    async permissionsRemoved() {
      if (await deps.hasAccess()) return;
      deps.abortAnswers();
      for (const tabId of await deps.tabIds()) deps.stopTab(tabId);
    },
  };
}
