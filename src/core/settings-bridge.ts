/**
 * Background side of the settings port for the Meet content script, which must not read
 * storage.local (it holds API keys). `serveSettingsPort` sends `PublicSettings` on connect and on
 * every change, and applies sanitized `ContentSettingsPatch`es. The content side is
 * `createRemoteSettingsStore` in `src/core/remote-settings-store.ts`.
 */
import type { Settings, SettingsPortRequest, SettingsPortResponse } from './contracts';
import type { BridgePort, SettingsBackend } from './remote-settings-store';
import { getSettings, updateSettings, watchSettings } from './settings';
import { sanitizeContentPatch, toPublicSettings } from './settings-pure';

export type { SettingsBackend };

const storageBackend: SettingsBackend = { get: getSettings, update: updateSettings, watch: watchSettings };

/** Background side. Call for every SETTINGS_PORT connection from a trusted sender. */
export function serveSettingsPort(port: BridgePort, backend: SettingsBackend = storageBackend): void {
  let closed = false;
  const send = (settings: Settings) => {
    if (closed) return;
    const message: SettingsPortResponse = { type: 'settings', settings: toPublicSettings(settings) };
    try {
      port.postMessage(message);
    } catch {
      close();
    }
  };
  let sentChange = false;
  const unwatch = backend.watch((settings) => {
    sentChange = true;
    send(settings);
  });
  const onMessage = (value: unknown) => {
    const message = value as Partial<SettingsPortRequest> | null;
    if (closed || message?.type !== 'update') return;
    const patch = sanitizeContentPatch(message.patch);
    if (Object.keys(patch).length > 0) void backend.update(patch).catch(() => {});
  };
  const close = () => {
    if (closed) return;
    closed = true;
    unwatch();
    port.onMessage.removeListener(onMessage);
    port.onDisconnect.removeListener(close);
  };
  port.onMessage.addListener(onMessage);
  port.onDisconnect.addListener(close);
  void backend.get().then((settings) => {
    if (!sentChange) send(settings);
  }, () => {});
}
