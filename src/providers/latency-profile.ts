import type { GenerateRequest, ProviderConfig } from '@/src/core/contracts';
import { isLoopbackHostname, parseBaseUrl } from './endpoint';

type ReasoningEffort = 'none' | 'minimal' | 'low';
type ThinkingConfig = { thinkingBudget: number } | { thinkingLevel: 'MINIMAL' | 'LOW' | 'HIGH' | 'XHIGH' };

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
  ['gpt-6.3-astra', 'low'],
]);

function stripIsoDate(model: string): string {
  return model.replace(/-\d{4}-\d{2}-\d{2}$/, '');
}

export function openAiReasoningEffort(model: string): ReasoningEffort | undefined {
  return openAiEfforts.get(stripIsoDate(model.trim().toLowerCase()));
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
  // Saved connections can still name these. They answer as 3.6 Flash, 3.8 Flash and the newest Flash.
  // https://ai.google.dev/gemini-api/docs/deprecations
  ['gemini-3.5-flash', { thinkingLevel: 'LOW' }],
  ['gemini-3.7-flash', { thinkingLevel: 'LOW' }],
  ['gemini-flash-latest', { thinkingLevel: 'LOW' }],
  ['gemini-4-carbon', { thinkingLevel: 'LOW' }],
  ['gemini-4-argon', { thinkingLevel: 'LOW' }],
  ['gemini-4-neon', { thinkingLevel: 'LOW' }],
  ['gemini-4-hydrogen', { thinkingLevel: 'LOW' }],
  ['gemini-helium', { thinkingLevel: 'MINIMAL' }],
]);

export function geminiThinkingConfig(model: string, think = false): ThinkingConfig | undefined {
  const id = model.trim().toLowerCase().replace(/^models\//, '');
  const fast = geminiThinking.get(id);
  if (think && id === 'gemini-helium') return { thinkingLevel: 'XHIGH' }; // Defaults to high.
  if (!think || !fast) return fast;
  return 'thinkingBudget' in fast ? { thinkingBudget: 4096 } : { thinkingLevel: 'HIGH' };
}

export function anthropicModelFamily(model: string): string {
  return model.trim().toLowerCase().replace(/-\d{8}$/, '');
}

// https://platform.claude.com/docs/en/build-with-claude/effort
// https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration#thinking-types-by-model
export function anthropicLatencyProfile(model: string, think = false): {
  thinking?: { type: 'disabled' | 'between_tools' | 'adaptive' };
  output_config?: { effort: 'low' | 'high' };
} {
  const output_config = { effort: think ? 'high' : 'low' } as const;
  switch (anthropicModelFamily(model)) {
    // Thinking is always on: turning it off returns 400, so effort is the only control.
    case 'claude-fable-5-2':
    case 'claude-fable-5-1':
    case 'claude-fable-5':
    case 'claude-opus-5-6':
    case 'claude-opus-5-5':
    case 'claude-sonnet-5-6': return { output_config };
    // Thinking is on when the field is omitted.
    case 'claude-sonnet-5-5': return think ? { output_config } : { thinking: { type: 'between_tools' }, output_config };
    case 'claude-haiku-5-5':
    case 'claude-opus-5':
    case 'claude-sonnet-5': return think ? { output_config } : { thinking: { type: 'disabled' }, output_config };
    // Thinking is off when the field is omitted.
    case 'claude-opus-4-8':
    case 'claude-opus-4-7':
    case 'claude-opus-4-6':
    case 'claude-sonnet-4-6': return think ? { thinking: { type: 'adaptive' }, output_config } : { output_config };
    default: return {};
  }
}

// https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
// https://github.com/openai/codex/blob/main/codex-rs/models-manager/models.json
const planModels = new Set([
  'gpt-5.5', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna',
  'gpt-6-sol', 'gpt-6-luna', 'gpt-6-astra', 'gpt-6.1-sol', 'gpt-6.1-terra',
  'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.3-astra',
]);

// https://openrouter.ai/docs/guides/best-practices/reasoning-tokens
// https://openrouter.ai/api/v1/models — known high-effort IDs for older cached catalogs, with the least
// effort the catalog lists for Fast: 'none' is rejected where reasoning is mandatory.
const routerModels = new Map<string, ReasoningEffort | undefined>([
  ['openai/gpt-oss-20b', 'low'], ['openai/gpt-oss-120b', 'low'],
  ['openai/gpt-5', undefined], ['openai/gpt-5-mini', undefined],
  ['openai/gpt-5.4', undefined], ['openai/gpt-5.5', undefined],
  ['openai/gpt-6-luna', 'none'], ['openai/gpt-6.1-terra', 'none'],
  ['openai/gpt-6.2-sol', 'low'], ['openai/gpt-6.2-astra', 'low'], ['openai/gpt-6.3-astra', 'low'],
  ['google/gemini-3.8-flash', 'low'], ['google/gemini-helium', 'minimal'], ['google/gemini-4-neon', 'low'],
  ['anthropic/claude-haiku-5.5', 'none'],
  ['anthropic/claude-sonnet-5.5', 'low'], ['anthropic/claude-sonnet-5.6', 'low'],
  ['anthropic/claude-opus-5.5', 'low'], ['anthropic/claude-opus-5.6', 'low'],
  ['anthropic/claude-fable-5.2', 'low'],
]);

export function openRouterFastEffort(model: string): ReasoningEffort | undefined {
  return routerModels.get(model.trim().toLowerCase());
}

// These Groq reasoning models default to raw inline <think> tags when reasoning_format is omitted,
// even in Fast mode. GPT-OSS models on Groq separate reasoning natively and do not take reasoning_format.
// https://console.groq.com/docs/reasoning
const groqInlineReasoningModels = new Set([
  'qwen/qwen3.8-27b', 'qwen/qwen3-32b', 'minimaxai/minimax-m2.7', 'meta-models/muse-spark-open',
]);

export function groqReasoningFormat(model: string): 'hidden' | undefined {
  return groqInlineReasoningModels.has(model.trim().toLowerCase()) ? 'hidden' : undefined;
}

// GPT-OSS and Muse Spark always reason, so Fast asks for the least they accept. Qwen can turn reasoning off,
// which only keyword requests do.
// https://console.groq.com/docs/reasoning · https://docs.ollama.com/capabilities/thinking
export function hostedFastEffort(model: string, auxiliary: boolean): 'none' | 'low' | undefined {
  if (!/^qwen\//i.test(model.trim())) return 'low';
  return auxiliary ? 'none' : undefined;
}

// Share these with request builders so a proxy never inherits the preset's capabilities.
export const reasoningEndpoints = {
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  groq: 'https://api.groq.com/openai/v1',
  deepseek: 'https://api.deepseek.com',
};

export function isOfficialEndpoint(id: keyof typeof reasoningEndpoints, baseUrl?: string): boolean {
  const raw = baseUrl?.trim();
  if (!raw) return true;
  try {
    return parseBaseUrl(raw).href.replace(/\/+$/, '') === reasoningEndpoints[id];
  } catch {
    return false;
  }
}

export function supportsThink(config: ProviderConfig | null): boolean {
  if (!config) return false;
  const { id, model, baseUrl } = config;
  const normalized = model.trim().toLowerCase();
  if (Object.hasOwn(reasoningEndpoints, id) &&
      !isOfficialEndpoint(id as keyof typeof reasoningEndpoints, baseUrl)) return false;
  switch (id) {
    case 'openai': return Boolean(openAiReasoningEffort(model));
    case 'chatgpt': return planModels.has(stripIsoDate(normalized));
    case 'anthropic': return Boolean(anthropicLatencyProfile(model).output_config);
    case 'gemini': return Boolean(geminiThinkingConfig(model, true));
    case 'openrouter':
      return config.cachedModels?.models.find((entry) => entry.id.trim().toLowerCase() === normalized)?.highEffort
        ?? routerModels.has(normalized);
    // https://console.groq.com/docs/reasoning
    case 'groq': return [
      'openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'meta-models/muse-spark-open',
    ].includes(normalized);
    // https://api-docs.deepseek.com/quick_start/pricing
    // https://api-docs.deepseek.com/guides/thinking_mode — high is already the default.
    case 'deepseek': return ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-pro'].includes(normalized);
    // /v1/chat/completions maps reasoning_effort to native think. Allow any local loopback port
    // (OLLAMA_HOST / SSH tunnels) but reject remote overrides, which may be non-Ollama proxies.
    // https://docs.ollama.com/api/openai-compatibility · https://ollama.com/library/gpt-oss
    case 'ollama': {
      const raw = baseUrl?.trim();
      if (raw) {
        try {
          if (!isLoopbackHostname(parseBaseUrl(raw).hostname)) return false;
        } catch {
          return false;
        }
      }
      return /^gpt-oss(?::(?:latest|20b|120b))?$/.test(normalized);
    }
    default: return false;
  }
}

// Reasoning shares the output limit with the visible answer. Apply per attempt, since
// Gemini can retry on a different model and the content script cannot raise its own cap.
export const THINK_MAX_TOKENS = 16_384;

// Fast reasoning is short, but it still comes out of the same limit before the visible answer.
export const FAST_REASONING_TOKENS = 4096;

/**
 * Whether the model still reasons with the parameters Fast sends it. Unknown models and custom endpoints count
 * as no. ChatGPT is left out because its requests have no output limit.
 */
export function reasonsInFast(config: ProviderConfig): boolean {
  const { id, model, baseUrl } = config;
  if (Object.hasOwn(reasoningEndpoints, id) &&
      !isOfficialEndpoint(id as keyof typeof reasoningEndpoints, baseUrl)) return false;
  switch (id) {
    case 'openai': return (openAiReasoningEffort(model) ?? 'none') !== 'none';
    // Effort alone in both modes means thinking cannot be turned off.
    case 'anthropic': return supportsThink(config) &&
      !anthropicLatencyProfile(model).thinking && !anthropicLatencyProfile(model, true).thinking;
    case 'gemini': {
      const thinking = geminiThinkingConfig(model);
      return Boolean(thinking) && !(thinking && 'thinkingBudget' in thinking && thinking.thinkingBudget === 0);
    }
    case 'openrouter': {
      const normalized = model.trim().toLowerCase();
      const listed = config.cachedModels?.models.find((entry) => entry.id.trim().toLowerCase() === normalized);
      return openRouterFastEffort(model) !== 'none' &&
        (supportsThink(config) || listed?.badges?.includes('reasoning') === true);
    }
    case 'groq': return supportsThink(config) || groqReasoningFormat(model) !== undefined;
    case 'ollama': return supportsThink(config);
    default: return false;
  }
}

/**
 * The output limit to send in Fast: the visible answer's own cap, plus room for reasoning where the model still
 * reasons. `room` is what the context window has left; only the extra shrinks to fit it. Keyword requests set
 * a cap that already covers reasoning.
 */
export function fastMaxTokens(
  config: ProviderConfig, request: Pick<GenerateRequest, 'maxTokens' | 'auxiliary'>, room = Infinity,
): number | undefined {
  const { maxTokens, auxiliary } = request;
  if (maxTokens === undefined || auxiliary || !reasonsInFast(config)) return maxTokens;
  return Math.max(maxTokens, Math.min(maxTokens + FAST_REASONING_TOKENS, room));
}
