import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import {
  createShadowRootUi,
  type ShadowRootContentScriptUi,
} from 'wxt/utils/content-script-ui/shadow-root';
import './styles.css';
import { registerOverlayFonts } from './fonts';
import { OverlayApp } from './OverlayApp';
import type { OverlayController } from './types';
import type { OverlaySettingsStore } from '@/src/ui/settings-store';


/** Above Meet's call UI, which sits in positioned layers with positive z-indexes. */
export const OVERLAY_Z_INDEX = 2147483646;

/**
 * Stacking for the shadow host. WXT starts the shadow CSS with `:host{all:initial !important}`, and an
 * important rule inside a shadow tree beats the host's inline style, so the `zIndex`/`position` WXT sets
 * inline on the host never apply: the overlay ends up at `z-index: auto`, painted under Meet's call UI.
 * Declaring the host box again after the reset (same tree, later rule) restores it.
 */
export const OVERLAY_HOST_CSS =
  `:host{display:block!important;position:relative!important;width:0!important;height:0!important;` +
  `overflow:visible!important;z-index:${OVERLAY_Z_INDEX}!important;}`;

/**
 * Mounts the Suflyor answer overlay into Google Meet inside an isolated Shadow DOM.
 * Requires `cssInjectionMode: 'ui'` on the hosting content script.
 */
export async function mountOverlay(
  ctx: ContentScriptContext,
  controller: OverlayController,
  /** The Meet content script passes the remote store (it cannot read storage.local). */
  settingsStore: OverlaySettingsStore,
): Promise<ShadowRootContentScriptUi<Root>> {
  let unregisterFonts: (() => void) | null = null;
  const ui = await createShadowRootUi(ctx, {
    name: 'suflyor-overlay',
    position: 'overlay',
    anchor: 'body',
    css: OVERLAY_HOST_CSS,
    isolateEvents: true,
    onMount(uiContainer) {
      unregisterFonts = registerOverlayFonts(document);
      const root = createRoot(uiContainer);
      root.render(createElement(OverlayApp, { controller, settingsStore }));
      return root;
    },
    onRemove(root) {
      root?.unmount();
      unregisterFonts?.();
      unregisterFonts = null;
    },
  });

  ui.mount();
  return ui;
}
