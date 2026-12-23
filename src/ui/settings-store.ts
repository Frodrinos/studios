import type {
  ContentSettingsPatch,
  ProviderConfig,
  ProviderId,
  PublicSettings,
  Settings,
  SettingsEdit,
  SettingsPatch,
} from '@/src/core/contracts';
import {
  activateConnection,
  getDefaultSettings,
  getSettings,
  grantConsent,
  listConnections,
  normalizeSettings,
  removeConnection,
  saveConnection,
  setConnectionModel,
  updateConnection,
  updateSettings,
  watchSettings,
  withdrawConsent,
} from '@/src/core/settings';
import type { SettingsBackend } from '@/src/core/remote-settings-store';
import type { ExtensionAuthMessage } from '@/src/core/runtime-messages';
import { applySettingsPatch } from '@/src/core/settings-pure';

export type SettingsStoreAdapter = SettingsBackend & {
  /** Hands edits a closing page can no longer save to the background, after its writes still under way. */
  flush?(edits: SettingsEdit[]): void;
};

export interface ConnectionStoreAdapter {
  saveConnection(config: ProviderConfig, options?: { activate?: boolean }): Promise<Settings>;
  activateConnection(id: ProviderId, model?: string): Promise<Settings>;
  setConnectionModel(id: ProviderId, model: string): Promise<Settings>;
  updateConnection(
    id: ProviderId,
    patch: Partial<Omit<ProviderConfig, 'id' | 'savedAt'>>,
  ): Promise<Settings>;
  removeConnection(id: ProviderId): Promise<Settings>;
  grantConsent(id: ProviderId): Promise<Settings>;
  withdrawConsent(id: ProviderId | 'all'): Promise<Settings>;
}

/** The overlay reads display settings only: Meet passes the remote store, which has no secrets. */
export interface OverlaySettingsStore {
  get(): Promise<Settings | PublicSettings>;
  update(patch: ContentSettingsPatch): Promise<unknown>;
  watch(listener: (settings: Settings | PublicSettings) => void): () => void;
}

/** Calls `run` when the page is hidden or closed. A closing toolbar popup only fires `visibilitychange`. */
export function onPageHidden(run: () => void): () => void {
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') run();
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', run);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', run);
  };
}

/**
 * The settings store of extension pages. A write takes several steps, and a page that closes in between
 * loses it, so topic and transparency writes still under way are sent to the background as well.
 */
export function createPageSettingsStore(
  backend: SettingsBackend,
  send: (edits: SettingsEdit[]) => void,
): SettingsStoreAdapter & Required<Pick<SettingsStoreAdapter, 'flush'>> {
  /** The values on screen: the last stored ones with the writes under way on top. */
  let known: { meetingTopic: string; opacity: number } | null = null;
  const writing = new Set<SettingsEdit[]>();
  const show = (edit: SettingsEdit) => {
    if (known) known = { ...known, [edit.field]: edit.to };
  };
  const see = (settings: Settings): Settings => {
    known = { meetingTopic: settings.meetingTopic, opacity: settings.overlay.opacity };
    [...writing].flat().forEach(show);
    return settings;
  };
  const editsOf = ({ meetingTopic, overlay }: SettingsPatch): SettingsEdit[] => {
    if (!known) return [];
    const edits: SettingsEdit[] = [];
    if (meetingTopic !== undefined) edits.push({ field: 'meetingTopic', from: known.meetingTopic, to: meetingTopic });
    if (overlay?.opacity !== undefined) edits.push({ field: 'opacity', from: known.opacity, to: overlay.opacity });
    edits.forEach(show);
    return edits;
  };
  return {
    get: async () => see(await backend.get()),
    async update(patch) {
      const edits = editsOf(patch);
      writing.add(edits);
      const updated = await backend.update(patch).finally(() => writing.delete(edits));
      return see(updated);
    },
    watch: (listener) => backend.watch((settings) => listener(see(settings))),
    flush(edits) {
      const unsaved = [...writing].flat().concat(edits);
      writing.clear();
      if (unsaved.length > 0) send(unsaved);
    },
  };
}

const pageSettingsStore = createPageSettingsStore(
  { get: getSettings, update: updateSettings, watch: watchSettings },
  (edits) => {
    const message: ExtensionAuthMessage = { type: 'suflyor/settings-edits', edits };
    void browser.runtime.sendMessage(message).catch(() => {});
  },
);
onPageHidden(() => pageSettingsStore.flush([]));

export const defaultSettingsStore: SettingsStoreAdapter = pageSettingsStore;

export const defaultConnectionStore: ConnectionStoreAdapter = {
  saveConnection,
  activateConnection,
  setConnectionModel,
  updateConnection,
  removeConnection,
  grantConsent,
  withdrawConsent,
};

export { applySettingsPatch, getDefaultSettings, listConnections, normalizeSettings };
