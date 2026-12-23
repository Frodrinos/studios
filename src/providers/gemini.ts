import type { AIProvider, ModelInfo, ProviderConfig } from '@/src/core/contracts';
import {
  failureDetail,
  ProviderFailure,
  responseFailure,
} from './errors';
import { parseBaseUrl } from './endpoint';
import { classifyGeminiRateLimit, type GeminiRateLimitInfo } from './gemini-quota';
import { createHttpProvider, fetchProvider, tokenUsage } from './http';
import { imageMessageIndex, withImageFailure } from './images';
import { fastMaxTokens, geminiThinkingConfig, reasoningEndpoints, supportsThink, THINK_MAX_TOKENS } from './latency-profile';
import { modelDescription, modelMetadata } from './model-catalog';

interface GeminiProviderOptions {
  onRateLimit?: (info: GeminiRateLimitInfo) => void;
}

export const GEMINI_PRESET = {
  displayName: 'Gemini',
  baseUrl: reasoningEndpoints.gemini,
  defaultModel: 'gemini-3.8-flash',
} as const;

// Google deprecates sampling controls starting with 3.5 Flash and across Gemini 4.
// https://ai.google.dev/gemini-api/docs/whats-new-gemini-3.6#sampling-parameter-deprecation
const deprecatedSampling = /^gemini-(?:3\.[5-8]-flash|4|helium|flash-latest)(?:-|$)/;

const blockedFinishReasons = new Set([
  'SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII',
  'IMAGE_SAFETY', 'IMAGE_PROHIBITED_CONTENT', 'IMAGE_RECITATION',
  'LANGUAGE', 'ESCALATION', 'PUP_LIMITED_DISABLED',
]);
const failedFinishReasons = new Set([
  'OTHER', 'MALFORMED_RESPONSE', 'MALFORMED_FUNCTION_CALL', 'UNEXPECTED_TOOL_CALL', 'TOO_MANY_TOOL_CALLS',
  'MISSING_THOUGHT_SIGNATURE',
]);

interface GeminiFrame {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  error?: { code?: unknown; status?: unknown; message?: unknown; details?: unknown };
}

interface ModelPage {
  nextPageToken?: string;
  models?: Array<{
    name: string;
    displayName?: string;
    description?: string;
    inputTokenLimit?: number;
    thinking?: boolean;
    supportedGenerationMethods?: string[];
  }>;
}

// These generative IDs can still surface in ListModels after deprecation or shutdown.
// https://aistudio.google.com/docs/deprecations
const retiredGeminiModels = new Set([
  'gemini-2.5-pro', 'gemini-2.5-flash',
  'gemini-3.5-flash', 'gemini-3.7-flash',
  'gemini-3-pro-preview', 'gemini-3.1-flash-lite-preview',
  'gemini-4-argon', // Existing projects are served by gemini-4-carbon; new ones cannot call it.
]);

// These models require billing on the Gemini Developer API.
// https://aistudio.google.com/docs/pricing
export const PAID_ONLY_GEMINI_MODELS = new Set([
  'gemini-4-carbon',
  'gemini-4-argon',
  'gemini-4-neon',
  'gemini-3.1-pro-preview',
]);

const GEMINI_PAID_DESCRIPTION = 'Requires a billing-enabled API key';

export function isPaidOnlyGeminiModel(id: string): boolean {
  return PAID_ONLY_GEMINI_MODELS.has(id.replace(/^models\//, '').trim().toLowerCase());
}

const retiredGeminiFamilies = /^gemini-(?:1(?:\.\d+)?|2\.0)(?:-|$)/;
const retiredGeminiPreviews = /^gemini-2\.5-(?:pro|flash(?:-lite)?)-preview(?:-|$)/;
const specializedModelId = /(?:^|-)(?:embedding|aqa|tts|image|imagen[\d.]*|nano-banana|live|native-audio|omni|transcribe|veo[\d.]*|lyria|robotics|computer-use|decision)(?:-|$)/;
const experimentalModelId = /(?:^|-)exp(?:-|$)/;
const geminiGeneration = /^gemini-(\d+(?:\.\d+)*)(?:-|$)/;
// Stable models whose IDs carry no version. The docs list Helium with Gemini 4, as Hydrogen's successor.
// https://aistudio.google.com/docs/models/gemini-helium
const unnumberedGenerations = new Map([['gemini-helium', '4']]);
const gemmaGeneration = /^gemma-(\d+(?:\.\d+)*)(?:-|$)/;
const flashFamily = /^gemini-(?:\d+(?:\.\d+)*-)?flash(?:-|$)/;
const flashLiteSuffix = /(?:^|-)lite(?:-|$)/;
const previewModelId = /(?:^|-)preview(?:-|$)/;
const versionOrder = new Intl.Collator('en', { numeric: true });

const freeTierUnavailablePattern =
  /not available on (?:the )?free tier|free[- ]tier.*(?:not (?:available|supported|enabled)|unavailable)|billing.*required/i;
const quotaLimitZeroPattern = /\blimit\s*[:=]\s*0\b/i;

function hasZeroQuotaViolation(details: unknown): boolean {
  if (!Array.isArray(details)) return false;
  for (const detail of details) {
    if (!detail || typeof detail !== 'object') continue;
    const violations = (detail as { violations?: unknown }).violations;
    if (!Array.isArray(violations)) continue;
    for (const violation of violations) {
      if (!violation || typeof violation !== 'object') continue;
      const v = violation as { quotaValue?: unknown; description?: unknown };
      if (v.quotaValue === '0' || v.quotaValue === 0) return true;
      if (typeof v.description === 'string' && quotaLimitZeroPattern.test(v.description)) return true;
    }
  }
  return false;
}

function classifyGeminiModelFailure(
  status: number,
  body: unknown,
  modelId: string,
): ProviderFailure | undefined {
  if (!isPaidOnlyGeminiModel(modelId)) return undefined;
  const error = (body as { error?: { status?: unknown; message?: unknown; details?: unknown } } | null)?.error;
  const message = typeof error?.message === 'string' ? error.message : '';
  const isQuotaStatus = status === 429 || error?.status === 'RESOURCE_EXHAUSTED';

  const freeTierBlocked =
    freeTierUnavailablePattern.test(message) ||
    (isQuotaStatus && (quotaLimitZeroPattern.test(message) || hasZeroQuotaViolation(error?.details)));

  if (!freeTierBlocked) return undefined;
  const failure = new ProviderFailure('quota', { reason: 'gemini-paid-model' });
  const detail = failureDetail(status, body);
  if (detail) failure.error.detail = detail;
  return failure;
}

export function createGemini(config: ProviderConfig, options?: GeminiProviderOptions): AIProvider {
  const base = parseBaseUrl(config.baseUrl ?? GEMINI_PRESET.baseUrl).href.replace(/\/+$/, '');
  const headers = config.apiKey ? { 'x-goog-api-key': config.apiKey } : undefined;
  const modelsUrl = `${base}/models`;
  function mapGeminiFailure(status: number, body: unknown, retryAfter: string | null, modelId: string): ProviderFailure | undefined {
    const paidFailure = classifyGeminiModelFailure(status, body, modelId);
    if (paidFailure) return paidFailure;
    const rateLimit = classifyGeminiRateLimit(status, body, retryAfter);
    if (!rateLimit) return undefined;
    options?.onRateLimit?.({ ...rateLimit, model: modelId });
    const failure = responseFailure(status, body, retryAfter);
    if (rateLimit.retryDelayMs !== undefined && failure.error.retryAfterMs === undefined) {
      failure.error.retryAfterMs = rateLimit.retryDelayMs;
    }
    return failure;
  }
  async function loadModelPage(url: string, signal?: AbortSignal) {
    const response = await fetchProvider(url, { headers, signal });
    const page = (await response.json()) as ModelPage | null;
    if (!page || typeof page !== 'object' || Array.isArray(page) ||
        (page.models !== undefined && !Array.isArray(page.models))) {
      throw new ProviderFailure('server');
    }
    return page;
  }

  return createHttpProvider<GeminiFrame>(
    'gemini',
    GEMINI_PRESET.displayName,
    async (signal) => {
      const models: ModelInfo[] = [];
      const url = new URL(modelsUrl);
      const pageTokens = new Set<string>();
      let pageToken: string | undefined;
      do {
        if (pageToken) {
          if (pageTokens.has(pageToken)) throw new ProviderFailure('server');
          pageTokens.add(pageToken);
          url.searchParams.set('pageToken', pageToken);
        }
        const page = await loadModelPage(url.href, signal);
        for (const model of page.models ?? []) {
          if (typeof model?.name !== 'string' || !Array.isArray(model.supportedGenerationMethods) ||
              !model.supportedGenerationMethods.some((method) =>
                method === 'generateContent' || method === 'streamGenerateContent')) continue;
          const id = model.name.replace(/^models\//, '');
          const rawDescription = modelDescription(model.description);
          if (!id || specializedModelId.test(id) || experimentalModelId.test(id) ||
              retiredGeminiModels.has(id) || retiredGeminiFamilies.test(id) || retiredGeminiPreviews.test(id) ||
              /^(?:deprecated|retired|shut down)\b/i.test(rawDescription ?? '')) continue;
          const paidOnly = isPaidOnlyGeminiModel(id);
          const generation = geminiGeneration.exec(id)?.[1] ?? unnumberedGenerations.get(id);
          const gemmaGen = generation ? undefined : gemmaGeneration.exec(id)?.[1];
          const group = generation ? `Gemini ${generation}` : gemmaGen ? `Gemma ${gemmaGen}` : undefined;
          const badges: NonNullable<ModelInfo['badges']> = [];
          if (flashFamily.test(id)) badges.push('fast');
          if (model.thinking === true) badges.push('reasoning');
          if (previewModelId.test(id)) badges.push('preview');
          if (paidOnly) badges.push('paid');
          const description = paidOnly ? GEMINI_PAID_DESCRIPTION : rawDescription;
          models.push({
            ...modelMetadata(id, model.displayName, model.inputTokenLimit),
            ...(group ? { group } : {}),
            ...(badges.length ? { badges } : {}),
            ...(description ? { description } : {}),
          });
        }
        pageToken = page.nextPageToken;
      } while (pageToken);

      const stability = (id: string) => Number(previewModelId.test(id) || id.endsWith('-latest'));
      models.sort((a, b) => stability(a.id) - stability(b.id) ||
        versionOrder.compare(b.group ?? '', a.group ?? '') ||
        Number(unnumberedGenerations.has(b.id)) - Number(unnumberedGenerations.has(a.id)) ||
        versionOrder.compare(a.id, b.id));

      const isFreeStableFlash = (id: string) =>
        !isPaidOnlyGeminiModel(id) && stability(id) === 0 && flashFamily.test(id);
      const recommended =
        models.find(({ id }) => isFreeStableFlash(id) && !flashLiteSuffix.test(id)) ??
        models.find(({ id }) => isFreeStableFlash(id)) ??
        models.find(({ id }) => !isPaidOnlyGeminiModel(id) && flashFamily.test(id));
      if (recommended) {
        recommended.recommended = true;
        return [recommended, ...models.filter((model) => model !== recommended)];
      }
      return models;
    },
    (request, signal) => {
      const rawModelId = (request.model || config.model || GEMINI_PRESET.defaultModel).replace(/^models\//, '');
      const model = encodeURIComponent(rawModelId);
      const think = request.answerMode === 'think' && supportsThink({ ...config, model: rawModelId });
      const system = request.messages.filter((message) => message.role === 'system');
      const turns = request.messages.filter((message) => message.role !== 'system');
      // Leading context block (for implicit prefix caching) and images go before the user turn text.
      const imageTurn = imageMessageIndex(request, turns);
      const contextTurn = request.contextBlock ? turns.findIndex((message) => message.role === 'user') : -1;
      const contents = turns.map((message, index) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [
          ...(index === contextTurn && request.contextBlock ? [{ text: request.contextBlock.text }] : []),
          ...(index === imageTurn ? request.images!.map(({ mimeType, data }) => ({ inlineData: { mimeType, data } })) : []),
          { text: message.content },
        ],
      }));
      return fetchProvider(
        `${base}/models/${model}:streamGenerateContent?alt=sse`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          signal,
          body: JSON.stringify({
            contents,
            systemInstruction: system.length ? { parts: system.map(({ content }) => ({ text: content })) } : undefined,
            generationConfig: {
              maxOutputTokens: think ? THINK_MAX_TOKENS : fastMaxTokens({ ...config, model: rawModelId }, request),
              temperature: base === GEMINI_PRESET.baseUrl && deprecatedSampling.test(rawModelId)
                ? undefined : request.temperature,
              thinkingConfig: base === GEMINI_PRESET.baseUrl ? geminiThinkingConfig(rawModelId, think) : undefined,
            },
          }),
        },
        undefined,
        withImageFailure(request, (status, body, retryAfter) => mapGeminiFailure(status, body, retryAfter, rawModelId)),
      );
    },
    (frame) => {
      const candidate = frame.candidates?.[0];
      const finishReason = candidate?.finishReason ?? '';
      if (frame.promptFeedback?.blockReason || blockedFinishReasons.has(finishReason)) return { blocked: true };
      return {
        text: candidate?.content?.parts?.filter((part) => !part.thought).map((part) => part.text).join(''),
        usage: tokenUsage(frame.usageMetadata?.promptTokenCount, frame.usageMetadata?.candidatesTokenCount),
        reachedTokenLimit: finishReason === 'MAX_TOKENS',
        failed: failedFinishReasons.has(finishReason),
      };
    },
    (signal) => loadModelPage(modelsUrl, signal),
    (status, frame, request) =>
      mapGeminiFailure(status, frame, null, request.model || config.model || GEMINI_PRESET.defaultModel),
  );
}
