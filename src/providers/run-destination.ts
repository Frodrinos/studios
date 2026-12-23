import { consentDestination, consentState } from '@/src/core/consent';
import type { ProviderConfig, ProviderId, Settings } from '@/src/core/contracts';
import type { ChatGptConnection } from './chatgpt-accounts';

/** The connection and recipient a running answer was started for. */
export interface RunDestination {
  providerId: ProviderId;
  destinationKey: string;
  savedAt: number | undefined;
  chatGptClientId: string | undefined;
}

export function destinationOf(config: ProviderConfig): RunDestination {
  return {
    providerId: config.id,
    destinationKey: consentDestination(config).key,
    savedAt: config.savedAt,
    chatGptClientId: config.id === 'chatgpt' ? (config as ChatGptConnection).chatGptClientId : undefined,
  };
}

/** Whether the settings still hold the same connection, to the same recipient, with consent. */
export function destinationAllowed(
  destination: RunDestination,
  settings: Pick<Settings, 'connections' | 'consents'>,
): boolean {
  const saved = settings.connections[destination.providerId];
  if (!saved) return false;
  if (saved.savedAt !== destination.savedAt) return false;
  if (destination.providerId === 'chatgpt' && (saved as ChatGptConnection).chatGptClientId !== destination.chatGptClientId) {
    return false;
  }
  if (consentDestination(saved).key !== destination.destinationKey) return false;
  return consentState(settings, destination.providerId) === 'granted';
}
