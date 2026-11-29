import type { ProviderConfig, Settings } from './contracts';
import { openSecret, sealSecret, type EncryptedSecret } from './secret-storage';
import { listConnections } from './settings-pure';

type Credentials = Pick<ProviderConfig, 'apiKey' | 'refreshToken'>;
type StoredConfig = ProviderConfig & { encryptedCredentials?: EncryptedSecret };
/** Credentials that could not be decrypted stay sealed under this key, so the next write keeps them. */
const UNREADABLE = Symbol('Unreadable credentials');
type ReadableConfig = ProviderConfig & { [UNREADABLE]?: EncryptedSecret };

export function credentialsUnreadable(config: ProviderConfig): boolean {
  return UNREADABLE in config;
}

export function hasPlaintextCredentials(settings: Partial<Settings>): boolean {
  return [settings.provider, ...Object.values(settings.connections ?? {})].some(
    (config) => typeof config?.apiKey === 'string' || typeof config?.refreshToken === 'string',
  );
}

function mapConnections(settings: Settings, map: (config: ProviderConfig) => Promise<ProviderConfig>): Promise<Settings> {
  return Promise.all(listConnections(settings).map(map)).then((configs) => {
    const connections = Object.fromEntries(configs.map((config) => [config.id, config]));
    const provider = settings.provider ? connections[settings.provider.id] ?? null : null;
    return { ...settings, provider, connections };
  });
}

export function decryptSettings(settings: Settings): Promise<Settings> {
  return mapConnections(settings, async (stored: StoredConfig): Promise<ReadableConfig> => {
    const { encryptedCredentials, ...config } = stored;
    if (encryptedCredentials === undefined) return config;
    delete config.apiKey;
    delete config.refreshToken;
    const credentials = await openSecret<Credentials>(`connection:${config.id}`, encryptedCredentials);
    return credentials ? { ...config, ...credentials } : { ...config, [UNREADABLE]: encryptedCredentials };
  });
}

export function encryptSettings(settings: Settings): Promise<Settings> {
  return mapConnections(settings, async (stored: ReadableConfig): Promise<StoredConfig> => {
    const { apiKey, refreshToken, [UNREADABLE]: unreadable, ...config } = stored;
    if (typeof apiKey === 'string' || typeof refreshToken === 'string') {
      const encryptedCredentials = await sealSecret(`connection:${config.id}`, { apiKey, refreshToken });
      return { ...config, encryptedCredentials };
    }
    return unreadable === undefined ? config : { ...config, encryptedCredentials: unreadable };
  });
}
