import type {
  AIProvider,
  GenerateRequest,
  ModelInfo,
  ProviderConfig,
  ProviderError,
  StreamChunk,
} from '@/src/core/contracts';
import { CONTEXT_CHANGED_ERROR, ProviderFailure } from './errors';
import { isPaidOnlyGeminiModel } from './gemini';
import { supportsThink } from './latency-profile';
import {
  createGeminiAllFreeExhaustedError,
  getGeminiQuota,
  markGeminiModelExhausted,
  nextPacificMidnightMs,
  normalizeGeminiModelId,
  type GeminiRateLimitInfo,
} from './gemini-quota';

export {
  emptyGeminiQuotaSnapshot,
  getActiveExhaustedGeminiModels,
  getGeminiQuota,
  markGeminiModelExhausted,
  watchGeminiQuota,
  type GeminiQuotaSnapshot,
} from './gemini-quota';

export const GEMINI_CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
const GEMINI_MAX_RETRY_WAIT_MS = 10_000;
const CATALOG_REFRESH_TIMEOUT_MS = 15_000;
const STATIC_FREE_CATALOG: ModelInfo[] = [
  'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-helium', 'gemini-4-hydrogen',
  'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemma-4-31b-it',
].map((id) => ({ id, label: id }));

function parseVersionTuple(version: string): number[] {
  return version.split('.').map((part) => Number(part) || 0);
}

function compareVersionDesc(a: string, b: string): number {
  const pa = parseVersionTuple(a);
  const pb = parseVersionTuple(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

const STABLE_FLASH_RE = /^gemini-(\d+(?:\.\d+)*)-flash$/i;
const HYDROGEN_RE = /^gemini-(\d+(?:\.\d+)*)-hydrogen$/i;
const STABLE_FLASH_LITE_RE = /^gemini-(\d+(?:\.\d+)*)-flash-lite$/i;
const GEMMA_TEXT_RE = /^gemma-(\d+(?:\.\d+)*)(?:-|$)/i;
const GEMMA_PARAMS_RE = /(?:^|-)(\d+(?:\.\d+)?)b(?:-|$)/i;
const NON_TEXT_GEMMA_RE = /(?:^|-)(?:embedding|vision|audio|tts|image|shield|codegemma|paligemma)(?:-|$)/i;

function isEligibleFreeCatalogModel(model: ModelInfo): boolean {
  const id = normalizeGeminiModelId(model.id);
  if (!id || isPaidOnlyGeminiModel(id)) return false;
  if (model.badges?.includes('paid')) return false;
  return true;
}

/** Whether answers may move to another free Gemini model: the setting is on and the chosen model is not paid. */
export function usesGeminiFallback(config: ProviderConfig): boolean {
  return config.id === 'gemini' && config.autoFallback !== false && !isPaidOnlyGeminiModel(config.model);
}

// Restrict fallback to free text models in the catalog. A paid selection stays on that model.
// Helium goes right before Hydrogen, which it replaces. Flash stays first: Google does not publish
// per-model free limits, so nothing shows that Helium would leave more free requests.
// https://aistudio.google.com/docs/whats-new-gemini-helium
export function buildGeminiFallbackChain(
  selectedModel: string,
  catalog: ReadonlyArray<ModelInfo>,
): string[] {
  const selected = normalizeGeminiModelId(selectedModel);
  if (!selected) return [];
  if (isPaidOnlyGeminiModel(selected)) return [selected];

  const freeIds = catalog
    .filter(isEligibleFreeCatalogModel)
    .map((model) => normalizeGeminiModelId(model.id));

  const stableFlash: Array<{ id: string; version: string }> = [];
  const hydrogen: Array<{ id: string; version: string }> = [];
  const flashLite: Array<{ id: string; version: string }> = [];
  const gemma4: Array<{ id: string; version: string; paramsB: number; isIt: boolean }> = [];

  for (const id of freeIds) {
    const flashMatch = STABLE_FLASH_RE.exec(id);
    if (flashMatch) {
      stableFlash.push({ id, version: flashMatch[1]! });
      continue;
    }
    const hydrogenMatch = HYDROGEN_RE.exec(id);
    if (hydrogenMatch) {
      hydrogen.push({ id, version: hydrogenMatch[1]! });
      continue;
    }
    const liteMatch = STABLE_FLASH_LITE_RE.exec(id);
    if (liteMatch) {
      flashLite.push({ id, version: liteMatch[1]! });
      continue;
    }
    const gemmaMatch = GEMMA_TEXT_RE.exec(id);
    if (gemmaMatch && !NON_TEXT_GEMMA_RE.test(id)) {
      const major = parseVersionTuple(gemmaMatch[1]!)[0] ?? 0;
      if (major >= 4) {
        const paramMatch = GEMMA_PARAMS_RE.exec(id);
        const paramsB = paramMatch ? Number(paramMatch[1]) : 0;
        const isIt = /(?:^|-)it(?:-|$)/i.test(id);
        gemma4.push({ id, version: gemmaMatch[1]!, paramsB, isIt });
      }
    }
  }

  stableFlash.sort((a, b) => compareVersionDesc(a.version, b.version) || a.id.localeCompare(b.id));
  hydrogen.sort((a, b) => compareVersionDesc(a.version, b.version) || a.id.localeCompare(b.id));
  flashLite.sort((a, b) => compareVersionDesc(a.version, b.version) || a.id.localeCompare(b.id));
  gemma4.sort(
    (a, b) =>
      compareVersionDesc(a.version, b.version) ||
      b.paramsB - a.paramsB ||
      Number(b.isIt) - Number(a.isIt) ||
      a.id.localeCompare(b.id),
  );

  const ordered = [
    selected,
    ...stableFlash.map((m) => m.id),
    ...freeIds.filter((id) => id.toLowerCase() === 'gemini-helium'),
    ...hydrogen.map((m) => m.id),
    ...flashLite.map((m) => m.id),
    ...(gemma4[0] ? [gemma4[0].id] : []),
  ];

  const seen = new Set<string>();
  const chain: string[] = [];
  for (const id of ordered) {
    const key = id.toLowerCase();
    if (seen.has(key) || isPaidOnlyGeminiModel(id)) continue;
    seen.add(key);
    chain.push(id);
  }
  return chain;
}

export function formatGeminiShortModelName(modelId: string): string {
  const id = normalizeGeminiModelId(modelId);
  const gemmaMatch = /^gemma-(\d+(?:\.\d+)*)-(\d+(?:\.\d+)?)b(?:-it)?$/i.exec(id);
  if (gemmaMatch) {
    return `Gemma ${gemmaMatch[1]} ${gemmaMatch[2]}B`;
  }
  const stripped = id.replace(/^gemini-/i, '');
  const parts = stripped.split('-').filter(Boolean);
  const formatted: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const token = parts[i]!;
    const next = parts[i + 1];
    if (token.toLowerCase() === 'flash' && next?.toLowerCase() === 'lite') {
      formatted.push('Flash-Lite');
      i++;
      continue;
    }
    if (/^\d+(?:\.\d+)*$/.test(token)) {
      formatted.push(token);
    } else if (/^\d+(?:\.\d+)?b$/i.test(token)) {
      formatted.push(token.toUpperCase());
    } else {
      formatted.push(token[0]!.toUpperCase() + token.slice(1).toLowerCase());
    }
  }
  return formatted.join(' ') || id;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

interface GeminiFallbackRunnerDeps {
  createProvider: (
    config: ProviderConfig,
    onRateLimit: (info: GeminiRateLimitInfo) => void,
  ) => AIProvider;
  saveCatalog?: (models: ModelInfo[], fetchedAt: number) => Promise<void>;
  /** Re-verifies context/session liveness right before each model attempt. */
  beforeAttempt?: () => Promise<boolean>;
  /**
   * Optionally re-packs context for the actual candidate model/mode before each attempt. The returned
   * `contextSourceCount` (0 when no documents fit) is stamped on that attempt's chunks, so the chip
   * always describes what this attempt really sent.
   */
  prepareAttempt?: (
    candidateModel: string,
    candidateRequest: GenerateRequest,
  ) => Promise<{ request: GenerateRequest; contextSourceCount: number } | null>;
}

const pendingCatalogs = new Set<string>();

function refreshGeminiCatalog(config: ProviderConfig, provider: AIProvider, deps: GeminiFallbackRunnerDeps): void {
  const { saveCatalog } = deps;
  if (!saveCatalog) return;
  const connection = JSON.stringify([config.baseUrl, config.apiKey, config.savedAt]);
  if (pendingCatalogs.has(connection)) return;
  pendingCatalogs.add(connection);
  const fetchedAt = Date.now();

  // Use a separate timeout so answer cancellation does not cancel a shared refresh.
  void (async () => {
    const fetched = await provider.listModels(AbortSignal.timeout(CATALOG_REFRESH_TIMEOUT_MS));
    if (fetched.length > 0) await saveCatalog(fetched, fetchedAt);
  })().catch(() => {}).finally(() => {
    pendingCatalogs.delete(connection);
  });
}

export async function* streamGeminiWithFallback(
  config: ProviderConfig,
  request: Omit<GenerateRequest, 'model'>,
  signal: AbortSignal,
  deps: GeminiFallbackRunnerDeps,
): AsyncIterable<StreamChunk> {
  const selectedModel = normalizeGeminiModelId(config.model);
  let lastRateLimit: GeminiRateLimitInfo | undefined;
  const readRateLimit = (): GeminiRateLimitInfo | undefined => lastRateLimit;
  const provider = deps.createProvider(config, (info) => {
    lastRateLimit = info;
  });

  if (signal.aborted) return;
  const cached = config.cachedModels;
  const cacheFresh = Boolean(cached?.models.length && Date.now() - cached.fetchedAt < GEMINI_CATALOG_TTL_MS);
  const catalog = cached?.models.length ? cached.models : STATIC_FREE_CATALOG;
  if (!cacheFresh) refreshGeminiCatalog(config, provider, deps);
  const chain = buildGeminiFallbackChain(selectedModel, catalog);
  const quotaSnapshot = await getGeminiQuota();
  if (signal.aborted) return;

  const exhausted: Record<string, number> = { ...quotaSnapshot.exhausted };
  const candidates = chain.filter((id) => !((exhausted[id] ?? 0) > Date.now()));

  if (candidates.length === 0) {
    yield { type: 'error', error: createGeminiAllFreeExhaustedError() };
    return;
  }

  let lastError: ProviderError | undefined;

  for (const candidate of candidates) {
    if (signal.aborted) return;
    const isFallback = candidate.toLowerCase() !== selectedModel.toLowerCase();
    let retriedMinuteLimit = false;

    while (!signal.aborted) {
      if (deps.beforeAttempt && !(await deps.beforeAttempt())) {
        yield { type: 'error', error: { ...CONTEXT_CHANGED_ERROR } };
        return;
      }
      lastRateLimit = undefined;
      let emittedText = false;
      let retrySameCandidate = false;
      let tryNextCandidate = false;

      let candidateRequest: GenerateRequest = {
        ...request,
        model: candidate,
        ...(request.answerMode === 'think' && !supportsThink({ ...config, model: candidate })
          ? { answerMode: undefined }
          : {}),
      };
      let attemptSources: { contextSourceCount: number } | Record<string, never> = {};
      if (deps.prepareAttempt) {
        const prepared = await deps.prepareAttempt(candidate, candidateRequest);
        if (!prepared || signal.aborted) {
          yield { type: 'error', error: { ...CONTEXT_CHANGED_ERROR } };
          return;
        }
        candidateRequest = prepared.request;
        attemptSources = { contextSourceCount: prepared.contextSourceCount };
      }

      for await (const chunk of provider.stream(candidateRequest, signal)) {
        if (signal.aborted) return;

        if (chunk.type === 'text') {
          if (chunk.text.length > 0) emittedText = true;
          yield { ...chunk, model: candidate, fallback: isFallback, ...attemptSources };
          continue;
        }

        if (chunk.type === 'done') {
          yield { ...chunk, model: candidate, fallback: isFallback, ...attemptSources };
          return;
        }

        if (emittedText) {
          // Keep a displayed answer on one model.
          yield chunk;
          return;
        }

        const rateLimit = readRateLimit();
        if (rateLimit?.kind === 'per-day') {
          const now = Date.now();
          exhausted[candidate] = nextPacificMidnightMs(now);
          await markGeminiModelExhausted(candidate, now);
          lastError = chunk.error;
          tryNextCandidate = true;
          break;
        }

        if (rateLimit?.kind === 'per-minute') {
          if (
            !retriedMinuteLimit &&
            rateLimit.retryDelayMs !== undefined &&
            rateLimit.retryDelayMs <= GEMINI_MAX_RETRY_WAIT_MS
          ) {
            retriedMinuteLimit = true;
            await abortableSleep(rateLimit.retryDelayMs, signal);
            if (signal.aborted) return;
            retrySameCandidate = true;
            break;
          }
          lastError = chunk.error;
          tryNextCandidate = true;
          break;
        }

        // A bundled or cached catalog can still list a retired model.
        if (!cacheFresh && isFallback && /^HTTP 404\b/.test(chunk.error.detail ?? '')) {
          lastError = chunk.error;
          tryNextCandidate = true;
          break;
        }

        yield chunk;
        return;
      }

      if (retrySameCandidate) continue;
      if (tryNextCandidate) break;

      yield { type: 'error', error: new ProviderFailure('server').error };
      return;
    }
  }

  if (signal.aborted) return;
  const currentNow = Date.now();
  const allExhausted = chain.length > 0 && chain.every((id) => (exhausted[id] ?? 0) > currentNow);
  if (allExhausted) {
    yield { type: 'error', error: createGeminiAllFreeExhaustedError(currentNow) };
    return;
  }
  yield { type: 'error', error: lastError ?? new ProviderFailure('rate-limit').error };
}
