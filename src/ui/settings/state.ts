import type { ProviderError } from '@/src/core/contracts';

export type CheckState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'ok' }
  | { kind: 'error'; error: ProviderError };

export type SaveState = 'idle' | 'saved' | 'error';
