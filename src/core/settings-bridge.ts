/**
 * Background side of the settings port for the Meet content script, which must not read
 * storage.local (it holds API keys). `serveSettingsPort` sends `PublicSettings` on connect and on
 * every change, and applies sanitized `ContentSettingsPatch`es. The content side is
 * `createRemoteSettingsStore` in `src/core/remote-settings-store.ts`.
 */
import type { ActiveContextSummary, Settings, SettingsPortRequest, SettingsPortResponse } from './contracts';
import type { BridgePort, SettingsBackend } from './remote-settings-store';
import { getSettings, updateSettings, watchSettings } from './settings';
import { sanitizeContentPatch, toPublicSettings } from './settings-pure';

export type { SettingsBackend };

export interface ContextActivationBridge {
  get(): Promise<ActiveContextSummary | null>;
  watch(listener: (summary: ActiveContextSummary | null) => void): () => void;
  setEnabled(enabled: boolean): Promise<void>;
}

const storageBackend: SettingsBackend = { get: getSettings, update: updateSettings, watch: watchSettings };

/**
 * Background side. Call for every SETTINGS_PORT connection from a trusted sender. With `allowed`, nothing is
 * sent or applied until it resolves to true.
 */
export function serveSettingsPort(
  port: BridgePort,
  backend: SettingsBackend = storageBackend,
  contextBridge?: ContextActivationBridge,
  allowed?: () => Promise<boolean>,
): void {
  let closed = false;
  let latestSettings: Settings | undefined;
  let latestContext: ActiveContextSummary | null = null;
  let permitted = !allowed;

  const send = () => {
    if (closed || !permitted || !latestSettings) return;
    const message: SettingsPortResponse = {
      type: 'settings',
      settings: toPublicSettings(latestSettings, latestContext),
    };
    try {
      port.postMessage(message);
    } catch {
      close();
    }
  };
  let sentChange = false;
  let contextChange = false;
  const unwatch = backend.watch((settings) => {
    sentChange = true;
    latestSettings = settings;
    send();
  });
  const unwatchContext = contextBridge?.watch((summary) => {
    contextChange = true;
    latestContext = summary;
    send();
  });
  const access = allowed?.().catch(() => false);
  const onMessage = (value: unknown) => {
    if (permitted) apply(value);
    else void access?.then((ok) => { if (ok) apply(value); });
  };
  const apply = (value: unknown) => {
    const message = value as Partial<SettingsPortRequest> | null;
    if (closed || message?.type !== 'update') return;
    const { contextEnabled, ...settingsPatch } = sanitizeContentPatch(message.patch);
    if (typeof contextEnabled === 'boolean' && contextBridge) {
      void contextBridge.setEnabled(contextEnabled).catch(() => {});
    }
    if (Object.keys(settingsPatch).length > 0) void backend.update(settingsPatch).catch(() => {});
  };
  const close = () => {
    if (closed) return;
    closed = true;
    unwatch();
    unwatchContext?.();
    port.onMessage.removeListener(onMessage);
    port.onDisconnect.removeListener(close);
  };
  port.onMessage.addListener(onMessage);
  port.onDisconnect.addListener(close);
  void access?.then((ok) => {
    if (!ok) return close();
    permitted = true;
    send();
  });
  const initialContext = contextBridge ? contextBridge.get().catch(() => null) : Promise.resolve(null);
  void Promise.all([backend.get(), initialContext]).then(([settings, summary]) => {
    if (!contextChange) latestContext = summary;
    if (!sentChange) {
      latestSettings = settings;
      send();
    } else if (!contextChange && summary !== null) {
      send();
    }
  }, () => {});
}
