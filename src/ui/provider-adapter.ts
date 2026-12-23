import { browser } from '#imports';
import type { CreateProvider, ModelInfo, ProviderConfig, ProviderId } from '@/src/core/contracts';
import type { ChatGptRefreshResponse, ExtensionAuthMessage } from '@/src/core/runtime-messages';
import { getSettings } from '@/src/core/settings';
import {
  CHATGPT_PRESET,
  GEMINI_PRESET,
  OPENAI_COMPATIBLE_PRESETS,
  createProvider,
} from '@/src/providers';
import { ANTHROPIC_PRESET } from '@/src/providers/anthropic-preset';
import {
  getBackgroundAuthState,
  watchBackgroundAuthState,
  type AuthProviderKind,
  type BackgroundAuthState,
} from '@/src/providers/auth-controller';
import {
  getChatGptAccountInfo,
  markChatGptWelcomeSeen,
  type ChatGptAccountInfo,
} from '@/src/providers/chatgpt-auth';
import { CHROME_AI_MODELS, CHROME_AI_PRESET } from '@/src/providers/chrome-ai';
import { deleteConnection, type DeleteConnectionResult } from '@/src/providers/connections';
import { parseBaseUrl } from '@/src/providers/endpoint';
import { ProviderFailure } from '@/src/providers/errors';
import { signInWithOpenRouter } from '@/src/providers/openrouter-auth';
import { OPENROUTER_PRESET } from '@/src/providers/openrouter-preset';
import { ensureHostPermission, ensureHostPermissions } from '@/src/providers/permissions';

export interface ProviderPreset {
  id: ProviderId;
  name: string;
  needsApiKey: boolean;
  needsBaseUrl: boolean;
  defaultBaseUrl?: string;
  defaultModel: string;
  apiKeyPlaceholder?: string;
  supportsOAuth?: boolean;
  fallbackModels: ReadonlyArray<ModelInfo>;
}

const m = (
  id: string,
  label: string,
  meta?: Omit<ModelInfo, 'id' | 'label'>,
): ModelInfo => ({ id, label, ...meta });

const PROVIDER_PRESETS: ReadonlyArray<ProviderPreset> = [
  {
    id: 'chatgpt',
    name: CHATGPT_PRESET.displayName,
    needsApiKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: CHATGPT_PRESET.baseUrl,
    defaultModel: CHATGPT_PRESET.defaultModel,
    supportsOAuth: true,
    // https://github.com/openai/codex/blob/main/codex-rs/models-manager/models.json
    fallbackModels: [
      m('gpt-6-luna', 'GPT-6 Luna', { group: 'ChatGPT', recommended: true, badges: ['fast'], contextTokens: 272_000 }),
      m('gpt-6.3-astra', 'GPT-6.3 Astra', { group: 'ChatGPT', badges: ['reasoning'], contextTokens: 272_000 }),
      m('gpt-6.2-sol', 'GPT-6.2 Sol', { group: 'ChatGPT', badges: ['reasoning'], contextTokens: 500_000 }),
      m('gpt-6.1-terra', 'GPT-6.1 Terra', { group: 'ChatGPT', contextTokens: 500_000 }),
    ],
  },
  {
    id: 'gemini',
    name: GEMINI_PRESET.displayName,
    needsApiKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: GEMINI_PRESET.baseUrl,
    defaultModel: GEMINI_PRESET.defaultModel,
    apiKeyPlaceholder: 'AIza…',
    fallbackModels: [
      m('gemini-3.8-flash', 'Gemini 3.8 Flash', { group: 'Gemini 3.8', recommended: true, badges: ['fast'], contextTokens: 1_048_576 }),
      m('gemini-helium', 'Gemini Helium', { group: 'Gemini 4', contextTokens: 1_048_576 }),
      m('gemini-4-hydrogen', 'Gemini 4 Hydrogen', { group: 'Gemini 4', contextTokens: 1_048_576 }),
      m('gemini-3.6-flash', 'Gemini 3.6 Flash', { group: 'Gemini 3.6', badges: ['fast'], contextTokens: 1_048_576 }),
      m('gemini-3.1-pro-preview', 'Gemini 3.1 Pro Preview', { group: 'Gemini 3.1', badges: ['reasoning', 'preview', 'paid'], contextTokens: 1_048_576 }),
    ],
  },
  {
    id: 'openrouter',
    name: OPENAI_COMPATIBLE_PRESETS.openrouter.displayName,
    needsApiKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: OPENAI_COMPATIBLE_PRESETS.openrouter.baseUrl,
    defaultModel: OPENROUTER_PRESET.defaultModel,
    supportsOAuth: true,
    fallbackModels: OPENROUTER_PRESET.fallbackModels,
  },
  {
    id: 'anthropic',
    name: ANTHROPIC_PRESET.displayName,
    needsApiKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: ANTHROPIC_PRESET.baseUrl,
    defaultModel: ANTHROPIC_PRESET.defaultModel,
    apiKeyPlaceholder: 'sk-ant-…',
    fallbackModels: ANTHROPIC_PRESET.fallbackModels,
  },
  {
    id: 'openai',
    name: OPENAI_COMPATIBLE_PRESETS.openai.displayName,
    needsApiKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: OPENAI_COMPATIBLE_PRESETS.openai.baseUrl,
    // https://developers.openai.com/api/docs/models
    defaultModel: 'gpt-6-luna',
    fallbackModels: [
      m('gpt-6-luna', 'GPT-6 Luna', { group: 'GPT-6', recommended: true, badges: ['fast'], contextTokens: 1_050_000 }),
      m('gpt-6.1-terra', 'GPT-6.1 Terra', { group: 'GPT-6.1', contextTokens: 1_050_000 }),
      m('gpt-6.2-sol', 'GPT-6.2 Sol', { group: 'GPT-6.2', badges: ['reasoning'], contextTokens: 1_050_000 }),
      m('gpt-6.3-astra', 'GPT-6.3 Astra', { group: 'GPT-6.3', badges: ['reasoning'], contextTokens: 1_050_000 }),
    ],
  },
  {
    id: 'groq',
    name: OPENAI_COMPATIBLE_PRESETS.groq.displayName,
    needsApiKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: OPENAI_COMPATIBLE_PRESETS.groq.baseUrl,
    // GPT-OSS replaces the Llama models that Groq shut down: https://console.groq.com/docs/deprecations
    defaultModel: 'openai/gpt-oss-120b',
    fallbackModels: [
      m('openai/gpt-oss-120b', 'GPT-OSS 120B', { group: 'OpenAI', recommended: true, badges: ['fast', 'reasoning'], contextTokens: 131_072 }),
      m('openai/gpt-oss-20b', 'GPT-OSS 20B', { group: 'OpenAI', badges: ['fast', 'reasoning'], contextTokens: 131_072 }),
      m('qwen/qwen3.8-27b', 'Qwen 3.8 27B', { group: 'Qwen', badges: ['reasoning'], contextTokens: 131_072 }),
    ],
  },
  {
    id: 'deepseek',
    name: OPENAI_COMPATIBLE_PRESETS.deepseek.displayName,
    needsApiKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: OPENAI_COMPATIBLE_PRESETS.deepseek.baseUrl,
    // https://api-docs.deepseek.com/quick_start/pricing
    defaultModel: 'deepseek-flash',
    fallbackModels: [
      m('deepseek-flash', 'DeepSeek Flash', { group: 'DeepSeek', recommended: true, badges: ['fast'], contextTokens: 1_000_000 }),
      m('deepseek-v4-pro', 'DeepSeek V4 Pro', { group: 'DeepSeek', badges: ['reasoning'], contextTokens: 1_000_000 }),
    ],
  },
  {
    id: 'ollama',
    name: OPENAI_COMPATIBLE_PRESETS.ollama.displayName,
    needsApiKey: false,
    needsBaseUrl: true,
    defaultBaseUrl: OPENAI_COMPATIBLE_PRESETS.ollama.baseUrl,
    defaultModel: 'llama3.2',
    fallbackModels: [
      m('llama3.2', 'Llama 3.2', { group: 'Local', recommended: true, badges: ['free'] }),
      m('qwen2.5:7b', 'Qwen 2.5 7B', { group: 'Local', badges: ['free'] }),
    ],
  },
  {
    id: 'openai-compatible',
    name: OPENAI_COMPATIBLE_PRESETS['openai-compatible'].displayName,
    needsApiKey: false,
    needsBaseUrl: true,
    defaultBaseUrl: OPENAI_COMPATIBLE_PRESETS['openai-compatible'].baseUrl,
    defaultModel: 'gpt-4o-mini',
    fallbackModels: [],
  },
  {
    id: 'chrome-ai',
    name: CHROME_AI_PRESET.displayName,
    needsApiKey: false,
    needsBaseUrl: false,
    defaultModel: CHROME_AI_PRESET.defaultModel,
    fallbackModels: CHROME_AI_MODELS,
  },
];

export const OTHER_PROVIDER_PRESETS: ReadonlyArray<ProviderPreset> = PROVIDER_PRESETS.filter(
  (preset) => preset.id !== 'chatgpt',
);

export function getProviderPreset(id: ProviderId): ProviderPreset {
  return PROVIDER_PRESETS.find((p) => p.id === id) ?? PROVIDER_PRESETS[0]!;
}

/** The connection's endpoint for host permission requests, or null when it is not a valid URL. */
export function resolveProviderBaseUrl(config: ProviderConfig): string | null {
  const candidate = config.baseUrl?.trim() || getProviderPreset(config.id).defaultBaseUrl;
  if (!candidate) return null;
  try {
    return parseBaseUrl(candidate).href;
  } catch {
    return null;
  }
}

/** How long a key check or a model list may take before the connection counts as failed. */
export const PROVIDER_CHECK_TIMEOUT_MS = 30_000;
/** A custom server checks its key with a one-token answer and can load the model for it first. */
export const OWN_SERVER_CHECK_TIMEOUT_MS = 300_000;

export interface ProviderUiAdapter {
  createProvider: CreateProvider;
  ensureHostPermission(baseUrl: string): Promise<boolean>;
  ensureHostPermissions(baseUrls: readonly string[]): Promise<boolean>;
  startBackgroundSignIn(provider: AuthProviderKind, options?: { newAccount?: boolean }): Promise<void>;
  getBackgroundAuthState(): Promise<BackgroundAuthState>;
  watchBackgroundAuthState(listener: (state: BackgroundAuthState) => void): () => void;
  clearBackgroundAuthState(): Promise<void>;
  signInWithOpenRouter(): Promise<{ apiKey: string }>;
  getChatGptAccountInfo(): Promise<ChatGptAccountInfo>;
  markChatGptWelcomeSeen(): Promise<void>;
  ensureFreshChatGptConfig(config: ProviderConfig): Promise<ProviderConfig>;
  deleteConnection(id: ProviderId): Promise<DeleteConnectionResult>;
}

export const defaultProviderAdapter: ProviderUiAdapter = {
  createProvider,
  ensureHostPermission,
  ensureHostPermissions,
  async startBackgroundSignIn(provider, options) {
    const message: ExtensionAuthMessage = {
      type: 'suflyor/auth-start',
      provider,
      ...(options?.newAccount ? { newAccount: true } : {}),
    };
    await browser.runtime.sendMessage(message);
  },
  getBackgroundAuthState,
  watchBackgroundAuthState,
  async clearBackgroundAuthState() {
    const message: ExtensionAuthMessage = { type: 'suflyor/auth-clear-status' };
    const response = await browser.runtime.sendMessage(message) as { ok?: boolean } | undefined;
    if (!response?.ok) throw new ProviderFailure('unknown');
  },
  signInWithOpenRouter,
  getChatGptAccountInfo,
  markChatGptWelcomeSeen,
  deleteConnection,
  async ensureFreshChatGptConfig(config) {
    const message: ExtensionAuthMessage = { type: 'suflyor/chatgpt-refresh' };
    const result: ChatGptRefreshResponse | undefined = await browser.runtime.sendMessage(message);
    if (!result) throw new ProviderFailure('network');
    if (!result.ok) throw new ProviderFailure(result.error.code, result.error);
    const saved = (await getSettings()).connections.chatgpt;
    if (!saved) throw new ProviderFailure('auth');
    return { ...saved, model: config.model };
  },
};
