import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import {
  createShadowRootUi,
  type ShadowRootContentScriptUi,
} from 'wxt/utils/content-script-ui/shadow-root';
import './styles.css';
import { registerOverlayFonts } from './fonts';
import { keepAboveFullscreen } from './fullscreen';
import { OverlayApp } from './OverlayApp';
import type { OverlayController } from './types';
import type { MeetingPlatform } from '@/src/core/contracts';
import type { OverlaySettingsStore } from '@/src/ui/settings-store';

export { keepAboveFullscreen };

/** Above Meet's call UI, which sits in positioned layers with positive z-indexes. */
export const OVERLAY_Z_INDEX = 2147483646;

/**
 * Stacking for the shadow host. WXT starts the shadow CSS with `:host{all:initial !important}`, and an
 * important rule inside a shadow tree beats the host's inline style, so the `zIndex`/`position` WXT sets
 * inline on the host never apply: the overlay ends up at `z-index: auto`, painted under Meet's call UI.
 * Declaring the host box again after the reset (same tree, later rule) restores it. The host is also a popover
 * (see `keepAboveFullscreen`): the browser's popover box (inset, margin, border, padding, background) is undone
 * here too, so the host stays an empty 0×0 box whose fixed-position content places itself.
 */
export const OVERLAY_HOST_CSS =
  `:host{display:block!important;position:relative!important;width:0!important;height:0!important;` +
  `overflow:visible!important;z-index:${OVERLAY_Z_INDEX}!important;inset:auto!important;margin:0!important;` +
  `border:0!important;padding:0!important;background:transparent!important;}` +
  `:host([data-sf-hidden="true"]){display:none!important;visibility:hidden!important;}`;

/**
 * Mounts the answer overlay into the meeting page inside an isolated Shadow DOM.
 * Requires `cssInjectionMode: 'ui'` on the hosting content script.
 */
export async function mountOverlay(
  ctx: ContentScriptContext,
  controller: OverlayController,
  /** The meeting content script passes the remote store (it cannot read storage.local). */
  settingsStore: OverlaySettingsStore,
  platform: MeetingPlatform = 'meet',
): Promise<ShadowRootContentScriptUi<Root>> {
  let unregisterFonts: (() => void) | null = null;
  let stopFullscreen: (() => void) | null = null;
  const ui = await createShadowRootUi(ctx, {
    name: 'suflyor-overlay',
    position: 'overlay',
    anchor: 'body',
    css: OVERLAY_HOST_CSS,
    isolateEvents: true,
    onMount(uiContainer) {
      // Page scripts must not be able to activate capture, confirmation or retry via .click().
      uiContainer.addEventListener('click', (event) => {
        if (!event.isTrusted) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }, true);
      unregisterFonts = registerOverlayFonts(document);
      const root = createRoot(uiContainer);
      root.render(createElement(OverlayApp, { controller, settingsStore, platform }));
      return root;
    },
    onRemove(root) {
      stopFullscreen?.();
      stopFullscreen = null;
      root?.unmount();
      unregisterFonts?.();
      unregisterFonts = null;
    },
  });

  ui.mount();
  stopFullscreen = keepAboveFullscreen(ui.shadowHost);
  return ui;
}
