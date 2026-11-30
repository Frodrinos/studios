/**
 * Content-script side of the settings port (the background side is `src/core/settings-bridge.ts`).
 * Imports only pure settings helpers (no WXT storage), keeping `@wxt-dev/storage` and its lock and
 * merge dependencies out of the Meet content bundle.
 */
import type {
  ContentSettingsPatch,
  PublicSettings,
  Settings,
  SettingsPatch,
  SettingsPortRequest,
  SettingsPortResponse,
} from './contracts';
import { applySettingsPatch, normalizePublicSettings, sanitizeContentPatch } from './settings-pure';

interface PortEvent<Listener> {
  addListener(listener: Listener): void;
  removeListener(listener: Listener): void;
}

/** The subset of `chrome.runtime.Port` the settings and generate ports use. */
export interface BridgePort {
  onMessage: PortEvent<(message: unknown) => void>;
  onDisconnect: PortEvent<() => void>;
  postMessage(message: unknown): void;
  disconnect(): void;
}

export interface SettingsBackend<S = Settings, Patch = SettingsPatch> {
  get(): Promise<S>;
  update(patch: Patch): Promise<S>;
  watch(listener: (settings: S) => void): () => void;
}

/** What the Meet content script gets: settings without secrets, and only content patches. */
export type RemoteSettingsStore = SettingsBackend<PublicSettings, ContentSettingsPatch> & {
  /** Reconnects now if the port is down, so the background sends the latest settings. */
  refresh(): void;
  dispose(): void;
};

export interface RemoteSettingsStoreOptions {
  /** How long a watched store stays disconnected before it reconnects on its own. Default 2 minutes. */
  reconnectDelayMs?: number;
}

const DEFAULT_RECONNECT_DELAY_MS = 2 * 60 * 1000;

/**
 * Content side. An idle port does not keep the MV3 service worker alive, so the port drops each time
 * the worker stops (about every 30 s in a quiet call). Reconnecting at once would restart the worker
 * every time; instead the store reconnects on the next `get`/`update`, on `refresh()` (the background
 * sends `suflyor/settings-changed` after every change), or after `reconnectDelayMs`.
 */
export function createRemoteSettingsStore(
  connect: () => BridgePort,
  options: RemoteSettingsStoreOptions = {},
): RemoteSettingsStore {
  const reconnectDelayMs = options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS;
  const listeners = new Set<(settings: PublicSettings) => void>();
  let latest: PublicSettings | null = null;
  let waiters: Array<(settings: PublicSettings) => void> = [];
  let port: BridgePort | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const cancelReconnect = () => {
    if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
  };

  const onMessage = (value: unknown) => {
    const message = value as Partial<SettingsPortResponse> | null;
    if (message?.type !== 'settings' || !message.settings) return;
    latest = normalizePublicSettings(message.settings);
    const pending = waiters;
    waiters = [];
    for (const resolve of pending) resolve(latest);
    for (const listener of listeners) listener(latest);
  };
  const onDisconnect = () => {
    port = null;
    if (disposed) return;
    if (waiters.length > 0) ensurePort();
    else if (listeners.size > 0 && reconnectTimer === undefined) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined;
        if (!disposed && listeners.size > 0) ensurePort();
      }, reconnectDelayMs);
    }
  };
  const ensurePort = (): BridgePort => {
    if (port) return port;
    cancelReconnect();
    const next = connect();
    next.onMessage.addListener(onMessage);
    next.onDisconnect.addListener(onDisconnect);
    port = next;
    return next;
  };

  return {
    get() {
      ensurePort();
      if (latest) return Promise.resolve(latest);
      return new Promise((resolve) => waiters.push(resolve));
    },
    async update(patch) {
      const request: SettingsPortRequest = { type: 'update', patch: sanitizeContentPatch(patch) };
      ensurePort().postMessage(request);
      const base = latest ?? (await this.get());
      latest = normalizePublicSettings(applySettingsPatch(base, request.patch));
      return latest;
    },
    watch(listener) {
      listeners.add(listener);
      ensurePort();
      return () => listeners.delete(listener);
    },
    refresh() {
      if (!disposed) ensurePort();
    },
    dispose() {
      disposed = true;
      cancelReconnect();
      listeners.clear();
      waiters = [];
      port?.disconnect();
      port = null;
    },
  };
}
