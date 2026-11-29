type ReasoningEffort = 'none' | 'minimal' | 'low';
type ThinkingConfig = { thinkingBudget: number } | { thinkingLevel: 'MINIMAL' | 'LOW' };

// Only documented text model IDs receive overrides. Some similarly named variants reject them.
// https://developers.openai.com/api/docs/guides/reasoning
const openAiEfforts = new Map<string, ReasoningEffort>([
  ['o1', 'low'], ['o3', 'low'], ['o3-mini', 'low'], ['o4-mini', 'low'],
  ['gpt-5', 'minimal'], ['gpt-5-mini', 'minimal'], ['gpt-5-nano', 'minimal'],
  ['gpt-5.1', 'none'], ['gpt-5.2', 'none'], ['gpt-5.4', 'none'],
  ['gpt-5.4-mini', 'none'], ['gpt-5.4-nano', 'none'], ['gpt-5.5', 'none'],
  ['gpt-5.6-sol', 'none'], ['gpt-5.6-terra', 'none'], ['gpt-5.6-luna', 'none'],
  ['gpt-6-sol', 'none'], ['gpt-6-luna', 'none'], ['gpt-6-astra', 'low'],
  ['gpt-6.1-terra', 'none'], ['gpt-6.1-sol', 'low'],
  ['gpt-6.2-astra', 'low'], ['gpt-6.2-sol', 'low'],
]);

export function openAiReasoningEffort(model: string): ReasoningEffort | undefined {
  return openAiEfforts.get(model.trim().toLowerCase().replace(/-\d{4}-\d{2}-\d{2}$/, ''));
}

// https://aistudio.google.com/docs/thinking
const geminiThinking = new Map<string, ThinkingConfig>([
  ['gemini-2.5-pro', { thinkingBudget: 128 }],
  ['gemini-2.5-flash', { thinkingBudget: 0 }],
  ['gemini-2.5-flash-lite', { thinkingBudget: 0 }],
  ['gemini-3-flash-preview', { thinkingLevel: 'MINIMAL' }],
  ['gemini-3.1-flash-lite', { thinkingLevel: 'MINIMAL' }],
  ['gemini-3.1-flash-lite-preview', { thinkingLevel: 'MINIMAL' }],
  ['gemini-3.5-flash-lite', { thinkingLevel: 'MINIMAL' }],
  ['gemini-3.6-flash', { thinkingLevel: 'MINIMAL' }],
  ['gemini-3-pro-preview', { thinkingLevel: 'LOW' }],
  ['gemini-3.1-pro-preview', { thinkingLevel: 'LOW' }],
  ['gemini-3.8-flash', { thinkingLevel: 'LOW' }],
  ['gemini-4-carbon', { thinkingLevel: 'LOW' }],
  ['gemini-4-argon', { thinkingLevel: 'LOW' }],
  ['gemini-4-neon', { thinkingLevel: 'LOW' }],
  ['gemini-4-hydrogen', { thinkingLevel: 'LOW' }],
]);

export function geminiThinkingConfig(model: string): ThinkingConfig | undefined {
  return geminiThinking.get(model.replace(/^models\//, '').trim().toLowerCase());
}

export function anthropicModelFamily(model: string): string {
  return model.trim().toLowerCase().replace(/-\d{8}$/, '');
}

export function anthropicLatencyProfile(model: string): {
  thinking?: { type: 'disabled' } | { type: 'between_tools' };
  output_config?: { effort: 'low' };
} {
  const output_config = { effort: 'low' } as const;
  switch (anthropicModelFamily(model)) {
    case 'claude-haiku-5-5': return { thinking: { type: 'disabled' }, output_config };
    case 'claude-sonnet-5-5': return { thinking: { type: 'between_tools' }, output_config };
    case 'claude-opus-5-5': return { output_config };
    default: return {};
  }
}
