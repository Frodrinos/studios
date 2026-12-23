import type { ModelInfo } from '@/src/core/contracts';

// https://openrouter.ai/api/v1/models
export const OPENROUTER_PRESET = {
  defaultModel: 'anthropic/claude-sonnet-5.6',
  // Also the order in which a new connection looks for a replacement when its catalog lacks the default.
  fallbackModels: [
    { id: 'anthropic/claude-sonnet-5.6', label: 'Claude Sonnet 5.6', group: 'Anthropic', recommended: true, contextTokens: 1_000_000 },
    { id: 'anthropic/claude-haiku-5.5', label: 'Claude Haiku 5.5', group: 'Anthropic', badges: ['fast'], contextTokens: 1_000_000 },
    { id: 'openai/gpt-6-luna', label: 'GPT-6 Luna', group: 'OpenAI', badges: ['fast'], contextTokens: 1_050_000 },
    { id: 'google/gemini-helium', label: 'Gemini Helium', group: 'Google', contextTokens: 1_048_576 },
    { id: 'google/gemini-3.8-flash', label: 'Gemini 3.8 Flash', group: 'Google', badges: ['fast'], contextTokens: 1_048_576 },
  ] satisfies ModelInfo[],
} as const;
