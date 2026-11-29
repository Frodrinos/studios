import type { ProviderId } from '@/src/core/contracts';

/** Provider names without importing the providers, so the popup's Status view stays small. */
const PROVIDER_DISPLAY_NAMES: Readonly<Record<ProviderId, string>> = {
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  openrouter: 'OpenRouter',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  groq: 'Groq',
  deepseek: 'DeepSeek',
  ollama: 'Ollama',
  'openai-compatible': 'OpenAI-compatible',
  'chrome-ai': 'Chrome built-in AI',
};

export function getProviderDisplayName(id: ProviderId): string {
  return PROVIDER_DISPLAY_NAMES[id];
}
