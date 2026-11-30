import type {
  ContentSettingsPatch,
  ProviderConfig,
  ProviderId,
  PublicSettings,
  Settings,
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
import { applySettingsPatch } from '@/src/core/settings-pure';

export type SettingsStoreAdapter = SettingsBackend;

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

export const defaultSettingsStore: SettingsStoreAdapter = {
  get: getSettings,
  update: updateSettings,
  watch: watchSettings,
};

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
