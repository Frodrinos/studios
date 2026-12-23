/**
 * Keeps the Zoom content script registered exactly while the user has picked Zoom and Zoom access is
 * granted. The script is not in the manifest, so installing or updating Studios never asks for Zoom
 * access; the background registers it with `scripting.registerContentScripts` (persisted across browser
 * restarts) and unregisters it when the user returns to Meet or revokes the permission.
 */
import { browser } from '#imports';
import type { MeetingPlatform } from '@/src/core/contracts';
import { ZOOM_CONTENT_MATCHES } from '@/src/core/runtime-messages';
import { hasZoomAccess } from './access';

export const ZOOM_SCRIPT_ID = 'studios-zoom';
/** The bundle WXT builds from `entrypoints/zoom.content`. */
export const ZOOM_SCRIPT_FILE = 'content-scripts/zoom.js';

export interface ZoomRegistrationDeps {
  platform(): Promise<MeetingPlatform>;
  hasAccess(): Promise<boolean>;
  isRegistered(): Promise<boolean>;
  register(): Promise<void>;
  unregister(): Promise<void>;
}

/**
 * Returns a sync function. Calls run one after another, so a settings change and a permission event
 * arriving together cannot register the script twice. A failed step is logged and retried on the next call.
 */
export function createZoomRegistrationSync(deps: ZoomRegistrationDeps): () => Promise<void> {
  let queue: Promise<void> = Promise.resolve();
  const run = async () => {
    try {
      const wanted = (await deps.platform()) === 'zoom' && (await deps.hasAccess());
      const registered = await deps.isRegistered();
      if (wanted && !registered) await deps.register();
      else if (!wanted && registered) await deps.unregister();
    } catch {
      console.warn('[Studios] Could not update the Zoom content script registration');
    }
  };
  return () => (queue = queue.then(run));
}

export function chromeZoomRegistrationDeps(platform: () => Promise<MeetingPlatform>): ZoomRegistrationDeps {
  return {
    platform,
    hasAccess: hasZoomAccess,
    async isRegistered() {
      return (await browser.scripting.getRegisteredContentScripts({ ids: [ZOOM_SCRIPT_ID] })).length > 0;
    },
    async register() {
      await browser.scripting.registerContentScripts([{
        id: ZOOM_SCRIPT_ID,
        js: [ZOOM_SCRIPT_FILE],
        matches: [...ZOOM_CONTENT_MATCHES],
        // The web client can run the meeting in a same-origin iframe (`iframe#webclient`).
        allFrames: true,
        runAt: 'document_idle',
        persistAcrossSessions: true,
      }]);
    },
    async unregister() {
      await browser.scripting.unregisterContentScripts({ ids: [ZOOM_SCRIPT_ID] });
    },
  };
}
