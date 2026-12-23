/**
 * Model-aware token budget selector for Context documents.
 *
 * Table (Captions):
 * | Window                                  | Fast whole | Think whole | Fast excerpts | Think excerpts |
 * | >= 128k                                 |      8,000 |      20,000 |         3,000 |          6,000 |
 * | 16k .. <128k                            |      3,000 |       6,000 |         1,500 |          3,000 |
 * | <16k / compact / Chrome AI / unk local  |      never |       never |           400 |            600 |
 *
 * Screen and Tests: 0.75x these caps, after subtracting the image charge (2,048 tokens) and
 * base prompt / output reserve so the question, options, transcript or screenshot are never cut.
 */
import type { ProviderConfig } from '@/src/core/contracts';
import { wantsCompactPrompt } from '@/src/engine/compact';
import { FAST_REASONING_TOKENS, reasonsInFast, supportsThink, THINK_MAX_TOKENS } from '@/src/providers/latency-profile';
import type { ContextBudget, ContextBudgetTier, RetrievalPath } from './types';

const IMAGE_TOKEN_CHARGE = 2048;
const DEFAULT_OUTPUT_RESERVE = 1024;
const SCREEN_TESTS_MULTIPLIER = 0.75;

const OFFICIAL_DEFAULT_WINDOWS: Partial<Record<ProviderConfig['id'], number>> = {
  gemini: 1_000_000,
  anthropic: 200_000,
  openai: 128_000,
  chatgpt: 128_000,
  groq: 128_000,
  deepseek: 1_000_000, // https://api-docs.deepseek.com/quick_start/pricing
  openrouter: 32_000,
};

/**
 * Resolves the model's context window without performing any network/catalog fetch:
 * 1. Cached model catalog (`config.cachedModels`)
 * 2. Official provider preset defaults (never inherited on custom/overridden endpoints)
 * 3. Conservative 4,096-token fallback
 */
export function resolveContextWindow(config: ProviderConfig, modelOverride?: string): {
  windowTokens: number;
  unknownLocal: boolean;
} {
  if (config.id === 'chrome-ai') {
    return { windowTokens: 4_096, unknownLocal: true };
  }
  const modelId = (modelOverride ?? config.model).trim();
  const cached = config.cachedModels?.models.find((m) => m.id === modelId);
  if (typeof cached?.contextTokens === 'number' && Number.isFinite(cached.contextTokens) && cached.contextTokens > 0) {
    return { windowTokens: cached.contextTokens, unknownLocal: false };
  }
  if (config.id === 'ollama' || config.id === 'openai-compatible' || config.baseUrl?.trim()) {
    return { windowTokens: 4_096, unknownLocal: true };
  }
  const preset = OFFICIAL_DEFAULT_WINDOWS[config.id];
  if (preset) {
    return { windowTokens: preset, unknownLocal: false };
  }
  return { windowTokens: 4_096, unknownLocal: true };
}

export interface SelectBudgetInput {
  config: ProviderConfig;
  modelOverride?: string;
  path: RetrievalPath;
  mode: 'fast' | 'think';
  /** Estimated tokens of the existing system + user base messages. */
  basePromptTokens?: number;
  /** True when an image screenshot is attached to this attempt. */
  hasImage?: boolean;
  /** Output token cap for this attempt. */
  maxOutputTokens?: number;
  /** Explicit compact override. */
  compact?: boolean;
}

/** Computes whole-document and excerpt token caps for one model attempt. */
export function selectContextBudget(input: SelectBudgetInput): ContextBudget {
  const { config, modelOverride, path, mode } = input;
  const effectiveModel = (modelOverride ?? config.model).trim();
  const effectiveConfig: ProviderConfig = effectiveModel ? { ...config, model: effectiveModel } : config;
  const { windowTokens, unknownLocal } = resolveContextWindow(effectiveConfig, effectiveModel);
  const compact = input.compact === true || wantsCompactPrompt(effectiveConfig) || config.id === 'chrome-ai';

  let tier: ContextBudgetTier;
  let wholeDocCapTokens: number;
  let excerptCapTokens: number;

  if (compact || unknownLocal || windowTokens < 16_000) {
    tier = 'small';
    wholeDocCapTokens = 0;
    excerptCapTokens = mode === 'think' ? 600 : 400;
  } else if (windowTokens >= 128_000) {
    tier = 'large';
    wholeDocCapTokens = mode === 'think' ? 20_000 : 8_000;
    excerptCapTokens = mode === 'think' ? 6_000 : 3_000;
  } else {
    tier = 'standard';
    wholeDocCapTokens = mode === 'think' ? 6_000 : 3_000;
    excerptCapTokens = mode === 'think' ? 3_000 : 1_500;
  }

  // Screen and Tests: 0.75x caps.
  if (path === 'screen' || path === 'tests') {
    wholeDocCapTokens = Math.floor(wholeDocCapTokens * SCREEN_TESTS_MULTIPLIER);
    excerptCapTokens = Math.floor(excerptCapTokens * SCREEN_TESTS_MULTIPLIER);
  }

  // Never cut the question, options, transcript, screenshot or output reserve to make room.
  // OpenAI-compatible Think attempts request up to THINK_MAX_TOKENS (16,384); reserve the full
  // requested output cap on combined-window providers so context never overflows the model window.
  const baseTokens = Math.max(0, input.basePromptTokens ?? 0);
  const imageCharge = input.hasImage ? IMAGE_TOKEN_CHARGE : 0;
  const separateInputCeiling = config.id === 'anthropic' || config.id === 'gemini';
  const requestsThinkOutputCap = mode === 'think' && supportsThink(effectiveConfig);
  // Fast asks for extra output where the model still reasons (`fastMaxTokens`). In a small window that extra
  // takes only what the documents leave, so it is not reserved here.
  const fastReasoning = tier !== 'small' && reasonsInFast(effectiveConfig) ? FAST_REASONING_TOKENS : 0;
  const outputReserve = separateInputCeiling
    ? 0
    : requestsThinkOutputCap
      ? Math.max(input.maxOutputTokens ?? DEFAULT_OUTPUT_RESERVE, THINK_MAX_TOKENS)
      : (input.maxOutputTokens ?? DEFAULT_OUTPUT_RESERVE) + fastReasoning;
  const safetyMargin = Math.max(256, Math.round(windowTokens * 0.1));
  const availableRoom = Math.max(0, windowTokens - baseTokens - imageCharge - outputReserve - safetyMargin);

  // On small vision windows with an image, omit documents if room is too tight.
  if (availableRoom < 120) {
    return { windowTokens, tier, wholeDocCapTokens: 0, excerptCapTokens: 0 };
  }

  return {
    windowTokens,
    tier,
    wholeDocCapTokens: Math.min(wholeDocCapTokens, availableRoom),
    excerptCapTokens: Math.min(excerptCapTokens, availableRoom),
  };
}
