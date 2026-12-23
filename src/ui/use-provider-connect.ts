import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModelInfo, ProviderConfig, ProviderError, ProviderId, Settings } from '@/src/core/contracts';
import type { AuthProviderKind, BackgroundAuthState } from '@/src/providers/auth-controller';
import { AUTH_TIMEOUT_MS, CHATGPT_SIGNIN_ORIGINS } from '@/src/providers/chatgpt-auth';
import { CHROME_AI_MODEL } from '@/src/providers/chrome-ai';
import { asProviderFailure, ProviderFailure } from '@/src/providers/errors';
import { initialModel } from '@/src/providers/model-catalog';
import { OPENAI_COMPATIBLE_PRESETS } from '@/src/providers/openai-compatible';
import { API_KEY_REQUIRED, type UiStrings } from '@/src/ui/i18n';
import {
  getProviderPreset,
  OWN_SERVER_CHECK_TIMEOUT_MS,
  PROVIDER_CHECK_TIMEOUT_MS,
  resolveProviderBaseUrl,
  type ProviderUiAdapter,
} from '@/src/ui/provider-adapter';
import {
  normalizeSettings,
  type ConnectionStoreAdapter,
  type SettingsStoreAdapter,
} from '@/src/ui/settings-store';

export type OAuthNotice = 'idle' | 'busy' | 'ok' | 'error';

export type ProviderConnectResult =
  | { ok: true; settings: Settings; config: ProviderConfig; models: ModelInfo[] }
  | { ok: false; reason: 'permission-denied' }
  | { ok: false; reason: 'error'; error: ProviderError };

interface AuthSucceededInfo {
  provider: AuthProviderKind;
  isFirstSignIn: boolean;
  fromWatch: boolean;
  settings: Settings;
}

export interface UseProviderConnectOptions {
  settingsStore: SettingsStoreAdapter;
  connectionStore: ConnectionStoreAdapter;
  providerAdapter: ProviderUiAdapter;
  onAuthPending?: (provider: AuthProviderKind) => void;
  onAuthError?: (provider: AuthProviderKind) => void;
  onAuthSucceeded?: (info: AuthSucceededInfo) => void;
}

export function mapChatGptAuthError(code: string, strings: UiStrings): string {
  const copy = strings.settings.chatgpt.errors;
  if (code in copy) return copy[code as keyof typeof copy];
  return copy.failed;
}

/**
 * Connecting a provider, for Settings and onboarding: ChatGPT and OpenRouter sign-in (run by the
 * background), saving Chrome built-in AI, and check-then-save for API keys.
 */
export function useProviderConnect({
  settingsStore,
  connectionStore,
  providerAdapter,
  onAuthPending,
  onAuthError,
  onAuthSucceeded,
}: UseProviderConnectOptions) {
  const [chatGptSigningIn, setChatGptSigningIn] = useState(false);
  const [chatGptErrorCode, setChatGptErrorCode] = useState<string | null>(null);
  const [oauthNotice, setOauthNotice] = useState<OAuthNotice>('idle');

  const onAuthPendingRef = useRef(onAuthPending);
  const onAuthErrorRef = useRef(onAuthError);
  const onAuthSucceededRef = useRef(onAuthSucceeded);
  useEffect(() => {
    onAuthPendingRef.current = onAuthPending;
    onAuthErrorRef.current = onAuthError;
    onAuthSucceededRef.current = onAuthSucceeded;
  }, [onAuthPending, onAuthError, onAuthSucceeded]);

  useEffect(() => {
    let active = true;
    let pendingTimeout: ReturnType<typeof setTimeout> | undefined;
    let receivedAuthUpdate = false;

    const applyAuthState = (authState: BackgroundAuthState, fromWatch: boolean) => {
      clearTimeout(pendingTimeout);
      if (authState.status === 'pending') {
        if (authState.provider === 'chatgpt') {
          const markInterrupted = () => {
            setChatGptSigningIn(false);
            setChatGptErrorCode('interrupted');
            onAuthErrorRef.current?.('chatgpt');
          };
          const remaining = AUTH_TIMEOUT_MS - (Date.now() - authState.startedAt);
          if (remaining <= 0) {
            markInterrupted();
            return;
          }
          setChatGptSigningIn(true);
          setChatGptErrorCode(null);
          onAuthPendingRef.current?.('chatgpt');
          pendingTimeout = setTimeout(markInterrupted, remaining);
        } else {
          setOauthNotice('busy');
          onAuthPendingRef.current?.('openrouter');
        }
        return;
      }

      if (authState.status === 'succeeded') {
        if (authState.provider === 'chatgpt') {
          setChatGptSigningIn(false);
          setChatGptErrorCode(null);
        } else {
          setOauthNotice('ok');
        }
        void settingsStore.get().then((fresh) => {
          if (!active) return;
          onAuthSucceededRef.current?.({
            provider: authState.provider,
            isFirstSignIn: Boolean(authState.isFirstSignIn),
            fromWatch,
            settings: normalizeSettings(fresh),
          });
        });
        return;
      }

      if (authState.status === 'error') {
        // The stored error outlives the attempt: show it when the popup reopens, not on every later visit.
        if (!fromWatch && Date.now() - authState.updatedAt >= AUTH_TIMEOUT_MS) return;
        if (authState.provider === 'chatgpt') {
          setChatGptSigningIn(false);
          setChatGptErrorCode(authState.code);
          onAuthErrorRef.current?.('chatgpt');
        } else {
          setOauthNotice('error');
          onAuthErrorRef.current?.('openrouter');
        }
        return;
      }

      setChatGptSigningIn(false);
      setOauthNotice((prev) => (prev === 'busy' ? 'idle' : prev));
    };

    void providerAdapter.getBackgroundAuthState().then((state) => {
      if (active && !receivedAuthUpdate) applyAuthState(state, false);
    });
    const unsub = providerAdapter.watchBackgroundAuthState((state) => {
      if (active) {
        receivedAuthUpdate = true;
        applyAuthState(state, true);
      }
    });

    return () => {
      active = false;
      clearTimeout(pendingTimeout);
      unsub();
    };
  }, [providerAdapter, settingsStore]);

  const startChatGptSignIn = useCallback(async (): Promise<boolean> => {
    // Chrome grants permissions only during a user gesture: request before the first await.
    const permissionPromise = providerAdapter.ensureHostPermissions(CHATGPT_SIGNIN_ORIGINS);
    setChatGptErrorCode(null);
    if (!(await permissionPromise)) {
      setChatGptErrorCode('permission-denied');
      return false;
    }
    setChatGptSigningIn(true);
    try {
      await providerAdapter.startBackgroundSignIn('chatgpt');
      return true;
    } catch {
      setChatGptSigningIn(false);
      setChatGptErrorCode('failed');
      return false;
    }
  }, [providerAdapter]);

  const cancelChatGptSignIn = useCallback(async (): Promise<void> => {
    try {
      await providerAdapter.clearBackgroundAuthState();
      setChatGptErrorCode(null);
    } catch {
      setChatGptErrorCode('failed');
    } finally {
      setChatGptSigningIn(false);
    }
  }, [providerAdapter]);

  const startOpenRouterSignIn = useCallback(async (): Promise<{
    ok: boolean;
    permissionDenied?: boolean;
  }> => {
    // Chrome grants permissions only during a user gesture: request before the first await.
    const permissionPromise = providerAdapter.ensureHostPermission(
      OPENAI_COMPATIBLE_PRESETS.openrouter.baseUrl,
    );
    setOauthNotice('busy');
    if (!(await permissionPromise)) {
      setOauthNotice('error');
      return { ok: false, permissionDenied: true };
    }
    try {
      await providerAdapter.startBackgroundSignIn('openrouter');
      return { ok: true };
    } catch {
      setOauthNotice('error');
      return { ok: false };
    }
  }, [providerAdapter]);

  const saveConnection = useCallback(
    async (config: ProviderConfig, activate: boolean, markOnboardingDone: boolean): Promise<Settings> => {
      const saved = normalizeSettings(await connectionStore.saveConnection(config, { activate }));
      return markOnboardingDone && !saved.onboardingDone
        ? normalizeSettings(await settingsStore.update({ onboardingDone: true }))
        : saved;
    },
    [connectionStore, settingsStore],
  );

  const connectProvider = useCallback(
    async ({
      providerId,
      apiKey,
      baseUrl: rawBaseUrl = '',
      activate,
      markOnboardingDone = false,
      onChecking,
    }: {
      providerId: ProviderId;
      apiKey: string;
      baseUrl?: string;
      activate: boolean;
      markOnboardingDone?: boolean;
      onChecking?: () => void;
    }): Promise<ProviderConnectResult> => {
      const preset = getProviderPreset(providerId);
      const trimmedKey = apiKey.trim();
      const trimmedUrl =
        rawBaseUrl.trim() || (preset.needsBaseUrl ? (preset.defaultBaseUrl ?? '') : '');
      const config: ProviderConfig = {
        id: preset.id,
        model: preset.defaultModel,
        ...(trimmedKey ? { apiKey: trimmedKey } : {}),
        ...(preset.needsBaseUrl && trimmedUrl ? { baseUrl: trimmedUrl } : {}),
      };
      const resolvedBaseUrl = resolveProviderBaseUrl(config);
      if (preset.needsApiKey && !trimmedKey) {
        return {
          ok: false,
          reason: 'error',
          error: { code: 'bad-request', reason: 'api-key-required', message: API_KEY_REQUIRED },
        };
      }
      if (!resolvedBaseUrl) {
        return {
          ok: false,
          reason: 'error',
          error: new ProviderFailure('bad-request', { reason: 'invalid-base-url' }).error,
        };
      }

      // Chrome grants permissions only during a user gesture: request before the first await.
      const permissionPromise = providerAdapter.ensureHostPermission(resolvedBaseUrl);
      onChecking?.();
      if (!(await permissionPromise)) {
        return { ok: false, reason: 'permission-denied' };
      }

      try {
        const provider = providerAdapter.createProvider(config);
        const validation = await provider.validate(AbortSignal.timeout(
          preset.needsBaseUrl ? OWN_SERVER_CHECK_TIMEOUT_MS : PROVIDER_CHECK_TIMEOUT_MS,
        ));
        if (!validation.ok) {
          return { ok: false, reason: 'error', error: validation.error };
        }

        let modelToSave = config.model;
        let cachedModels: ProviderConfig['cachedModels'];
        let fetchedModels: ModelInfo[] = [];
        try {
          const fetched = await provider.listModels(AbortSignal.timeout(PROVIDER_CHECK_TIMEOUT_MS));
          if (fetched.length > 0) {
            fetchedModels = fetched;
            if (config.id === 'gemini' || config.id === 'openrouter') {
              cachedModels = { models: fetched, fetchedAt: Date.now() };
            }
            modelToSave = fetched.find((m) => m.recommended)?.id ?? initialModel(preset, fetched);
          }
        } catch {
          // Without a model list, keep the preset's default model.
        }

        const savedConfig: ProviderConfig = {
          ...config,
          model: modelToSave,
          ...(cachedModels ? { cachedModels } : {}),
        };
        const settings = await saveConnection(savedConfig, activate, markOnboardingDone);
        return { ok: true, settings, config: savedConfig, models: fetchedModels };
      } catch (cause) {
        return { ok: false, reason: 'error', error: asProviderFailure(cause).error };
      }
    },
    [providerAdapter, saveConnection],
  );

  const connectChromeAi = useCallback(
    async ({
      activate,
      markOnboardingDone = false,
    }: {
      activate: boolean;
      markOnboardingDone?: boolean;
    }): Promise<{ settings: Settings; config: ProviderConfig }> => {
      const config: ProviderConfig = { id: 'chrome-ai', model: CHROME_AI_MODEL };
      return { settings: await saveConnection(config, activate, markOnboardingDone), config };
    },
    [saveConnection],
  );

  const clearChatGptError = useCallback(() => setChatGptErrorCode(null), []);
  const resetOAuthNotice = useCallback(() => setOauthNotice('idle'), []);

  return {
    chatGptSigningIn,
    chatGptErrorCode,
    oauthNotice,
    startChatGptSignIn,
    cancelChatGptSignIn,
    startOpenRouterSignIn,
    connectProvider,
    connectChromeAi,
    clearChatGptError,
    resetOAuthNotice,
  };
}
