import type { AIProvider, ProviderConfig } from '@/src/core/contracts';
import { credentialsUnreadable } from '@/src/core/settings-credentials';
import { createAnthropic } from './anthropic';
import { createChatGpt, type ChatGptProviderOptions } from './chatgpt';
import { createChromeAi } from './chrome-ai';
import { ProviderFailure, reconnectFailure } from './errors';
import { createGemini } from './gemini';
import type { GeminiRateLimitInfo } from './gemini-quota';
import { createOpenAICompatible, isOpenAICompatible } from './openai-compatible';

export { CHATGPT_PRESET } from './chatgpt';
export { GEMINI_PRESET } from './gemini';
export { OPENAI_COMPATIBLE_PRESETS } from './openai-compatible';

interface CreateProviderOptions extends ChatGptProviderOptions {
  onGeminiRateLimit?: (info: GeminiRateLimitInfo) => void;
}

export function createProvider(config: ProviderConfig, options?: CreateProviderOptions): AIProvider {
  if (credentialsUnreadable(config)) throw reconnectFailure();
  if (config.id === 'chatgpt') return createChatGpt(config, options);
  if (config.id === 'anthropic') return createAnthropic(config);
  if (config.id === 'gemini') {
    return createGemini(config, options?.onGeminiRateLimit ? { onRateLimit: options.onGeminiRateLimit } : undefined);
  }
  if (isOpenAICompatible(config.id)) return createOpenAICompatible({ ...config, id: config.id });
  if (config.id === 'chrome-ai') return createChromeAi();
  throw new ProviderFailure('bad-request');
}
