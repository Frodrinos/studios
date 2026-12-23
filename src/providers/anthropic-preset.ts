import type { ModelInfo } from '@/src/core/contracts';

// https://platform.claude.com/docs/en/about-claude/models/overview
export const ANTHROPIC_PRESET = {
  displayName: 'Anthropic',
  baseUrl: 'https://api.anthropic.com',
  defaultModel: 'claude-haiku-5-5',
  fallbackModels: [
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', recommended: true, badges: ['fast'] },
    { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', recommended: true },
    { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', recommended: true, badges: ['reasoning'] },
  ] satisfies ModelInfo[],
} as const;
