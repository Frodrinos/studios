import { settingsGate } from './consent';
import type { Settings } from './contracts';
import { MEET_TABS, ZOOM_CONTENT_MATCHES } from './runtime-messages';
import { getOverlayStrings } from '@/src/ui/i18n/overlay';
import { updateNoticeText, type UpdateNoticeText } from '@/src/ui/overlay/update-notice';

export interface UpdateNoticeTabDeps {
  queryTabs(urls: string[]): Promise<Array<{ id?: number }>>;
  inject(tabId: number, text: UpdateNoticeText, position: { x: number; y: number }): Promise<unknown>;
}

/**
 * An update orphans the content script in every meeting tab that is already open: its overlay is gone
 * and it can no longer reach the extension. A script that dies during a call shows a notice itself;
 * this covers the other tabs, including ones that join a call later, so none goes silent.
 */
export async function showUpdateNoticeInMeetingTabs(settings: Settings, deps: UpdateNoticeTabDeps): Promise<number> {
  if (settingsGate(settings) !== 'active') return 0;
  const urls = settings.platform === 'zoom' ? [...ZOOM_CONTENT_MATCHES] : [MEET_TABS];
  const tabs = await deps.queryTabs(urls).catch(() => []);
  const text = updateNoticeText(getOverlayStrings(settings.language, settings.platform));
  const position = { x: settings.overlay.x, y: settings.overlay.y };
  let shown = 0;
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    // A tab can close or lack access (e.g. Zoom without its permission). Skip it.
    if (await deps.inject(tab.id, text, position).then(() => true, () => false)) shown++;
  }
  return shown;
}
