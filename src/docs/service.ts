/**
 * Background-only Context documents assembly service.
 *
 * - Keeps at most ONE active set index cached in memory and verifies current IDB revision
 *   before serving either cached or cold-loaded chunks (immune to lost invalidation messages).
 * - Never writes or reconciles activation state on reads.
 * - Captures an atomic `ContextSnapshot` (binding `{ setId, revision, generation, confirmedConnection }`)
 *   so cache keys, prompt packing, and every provider attempt share the exact same live state.
 * - Never returns raw filenames across boundaries (only `sourceCount: number`).
 */
import { connectionIdentity, settingsGate } from '@/src/core/consent';
import type { GenerateRequest, ProviderConfig, Settings, StreamChunk } from '@/src/core/contracts';
import { CONTEXT_CHANGED_ERROR, isContextOverflowError } from '@/src/providers/errors';
import { buildContextEnvelope, contextGuard, estimateContextTokens } from '@/src/prompts/context';
import { getContextActivation, getContextGeneration } from './activation';
import { selectContextBudget } from './budgets';
import type { KeywordQuestion, KeywordRequester } from './keywords';
import { buildSetIndex, isLogistics, previousTurnFor, retrieve } from './retrieval';
import type { DocsStore } from './store';
import type { LoadedSetIndex } from './types';

export const CONTEXT_PACKING_VERSION = 2;
const MAX_CACHED_KEYWORDS = 50;
const MAX_ASKED_UTTERANCES = 500;
/** Final hard character ceiling on attached envelope + guard (shrinks or drops both together). */
export const MAX_FINAL_CONTEXT_CHARS = 20_000 * 4;

export type BackgroundContextQuery =
  | {
      path: 'answer';
      automatic?: boolean;
      utteranceId?: string;
      primary: string;
      secondary?: string;
      topic?: string;
      compact?: boolean;
    }
  | {
      path: 'screen';
      primary: string;
      secondary?: string;
      topic?: string;
      compact?: boolean;
    }
  | {
      path: 'tests';
      primary: string;
      secondary?: string;
      compact?: boolean;
    };

/** Immutable point-in-time snapshot of document context state (covers both active and off states). */
export interface ContextSnapshot {
  active: boolean;
  setId?: string;
  setName?: string;
  revision?: number;
  generation: number;
  confirmedConnection?: string;
  docCount: number;
  scope: string;
}

export interface AttachContextResult {
  request: GenerateRequest;
  baseRequest: GenerateRequest;
  /** Number of unique context files included in the prompt envelope (no raw filenames cross boundaries). */
  sourceCount: number;
  attached: boolean;
  snapshot?: ContextSnapshot;
}

export interface DocsContextService {
  invalidate(setId?: string): void;
  /** Takes a single verified snapshot (reads live activation, generation, and IDB revision; never writes). */
  getSnapshot(settings: Pick<Settings, 'provider' | 'consents'>): Promise<ContextSnapshot>;
  /** Verifies that `snapshot` is still current (same generation, activation, IDB revision, and destination). */
  isSnapshotCurrent(
    snapshot: ContextSnapshot,
    settings: Pick<Settings, 'provider' | 'consents'>,
  ): Promise<boolean>;
  getCacheScope(settings: Pick<Settings, 'provider' | 'consents'>): Promise<string>;
  getActiveSummary(
    settings: Pick<Settings, 'provider' | 'consents'>,
  ): Promise<{ setId: string; name: string; docCount: number } | null>;
  attachContext(params: {
    request: GenerateRequest;
    query: BackgroundContextQuery;
    config: ProviderConfig;
    settings: Pick<Settings, 'provider' | 'consents'>;
    modelOverride?: string;
    expectedSnapshot?: ContextSnapshot;
    signal?: AbortSignal;
  }): Promise<AttachContextResult>;
}

function appendSystemGuard(messages: GenerateRequest['messages'], guard: string): GenerateRequest['messages'] {
  const sysIdx = messages.findIndex((m) => m.role === 'system');
  if (sysIdx < 0) {
    return [{ role: 'system', content: guard }, ...messages];
  }
  return messages.map((m, i) => (i === sysIdx ? { ...m, content: `${m.content}\n\n${guard}` } : m));
}

function stripContextFields(request: GenerateRequest): GenerateRequest {
  const copy = { ...request };
  delete copy.contextQuery;
  delete copy.contextBlock;
  return copy;
}

export function createDocsContextService(
  store: DocsStore,
  deps: { requestKeywords?: KeywordRequester } = {},
): DocsContextService {
  const indexCache = new Map<string, { revision: number; index: LoadedSetIndex }>();
  // In memory only: one entry per question, set revision and connection.
  const keywordCache = new Map<string, string[]>();
  // The one question each caption has already sent for keywords, whatever became of the request.
  const askedByUtterance = new Map<string, KeywordQuestion>();

  /**
   * Loads the index for `setId` ONLY if the live IndexedDB set revision matches `expectedRevision`.
   * Checks live IDB revision even on warm cache hits so a lost invalidation message can never serve stale data.
   */
  async function loadVerifiedIndex(setId: string, expectedRevision: number): Promise<LoadedSetIndex | null> {
    const liveSet = await store.getSet(setId).catch(() => null);
    if (!liveSet || liveSet.revision !== expectedRevision) {
      indexCache.delete(setId);
      return null;
    }

    const cached = indexCache.get(setId);
    if (cached && cached.revision === expectedRevision) {
      return cached.index;
    }

    const payload = await store.getSetChunksForIndex(setId).catch(() => null);
    if (!payload || payload.set.revision !== expectedRevision) {
      indexCache.delete(setId);
      return null;
    }
    const index = buildSetIndex(payload.chunks, {
      setId: payload.set.id,
      setName: payload.set.name,
      revision: payload.set.revision,
    });
    // Keep only the active set in RAM.
    indexCache.clear();
    indexCache.set(setId, { revision: payload.set.revision, index });
    return index;
  }

  async function resolveValidActivation(
    settings: Pick<Settings, 'provider' | 'consents'>,
    config?: ProviderConfig,
  ) {
    if (settingsGate(settings) !== 'active') return null;
    const activeProvider = settings.provider ?? config;
    if (!activeProvider) return null;
    const activation = await getContextActivation();
    if (!activation || !activation.enabled || activation.needsConfirm) return null;
    if (activation.confirmedConnection !== connectionIdentity(activeProvider)) return null;
    return activation;
  }

  async function getSnapshot(settings: Pick<Settings, 'provider' | 'consents'>): Promise<ContextSnapshot> {
    const [activation, generation] = await Promise.all([
      resolveValidActivation(settings),
      getContextGeneration(),
    ]);
    if (!activation) {
      return { active: false, generation, docCount: 0, scope: 'off' };
    }
    const liveSet = await store.getSet(activation.setId).catch(() => null);
    if (!liveSet || liveSet.revision !== activation.revision) {
      indexCache.delete(activation.setId);
      return { active: false, generation, docCount: 0, scope: 'off' };
    }
    const actGen = activation.generation ?? generation;
    return {
      active: true,
      setId: activation.setId,
      setName: liveSet.name,
      revision: liveSet.revision,
      generation: actGen,
      confirmedConnection: activation.confirmedConnection,
      docCount: activation.enabledDocCount,
      scope: `${activation.setId}:r${liveSet.revision}:g${actGen}:p${CONTEXT_PACKING_VERSION}`,
    };
  }

  async function isSnapshotCurrent(
    snapshot: ContextSnapshot,
    settings: Pick<Settings, 'provider' | 'consents'>,
  ): Promise<boolean> {
    const [activation, currentGen] = await Promise.all([
      resolveValidActivation(settings),
      getContextGeneration(),
    ]);
    if (!snapshot.active) {
      // Off snapshot stays valid only while context remains off AND generation did not advance (catches off -> A -> off).
      return !activation && currentGen === snapshot.generation;
    }
    if (!activation) return false;
    if (activation.setId !== snapshot.setId) return false;
    if (activation.revision !== snapshot.revision) return false;
    if ((activation.generation ?? currentGen) !== snapshot.generation) return false;
    if (activation.confirmedConnection !== snapshot.confirmedConnection) return false;
    const liveSet = await store.getSet(snapshot.setId).catch(() => null);
    if (!liveSet || liveSet.revision !== snapshot.revision) {
      indexCache.delete(snapshot.setId);
      return false;
    }
    return true;
  }

  return {
    invalidate(setId) {
      if (setId) indexCache.delete(setId);
      else indexCache.clear();
      keywordCache.clear();
    },

    getSnapshot,
    isSnapshotCurrent,

    async getCacheScope(settings) {
      const snap = await getSnapshot(settings);
      return snap.scope;
    },

    async getActiveSummary(settings) {
      const snap = await getSnapshot(settings);
      if (!snap.active || !snap.setId || !snap.setName || snap.docCount === 0) return null;
      return {
        setId: snap.setId,
        name: snap.setName,
        docCount: snap.docCount,
      };
    },

    async attachContext({ request, query, config, settings, modelOverride, expectedSnapshot, signal }) {
      const baseRequest = stripContextFields(request);
      const without = (snapshot?: ContextSnapshot): AttachContextResult =>
        ({ request: baseRequest, baseRequest, sourceCount: 0, attached: false, ...(snapshot ? { snapshot } : {}) });
      if (signal?.aborted) return without();
      // Blank/whitespace queries are never allowed to attach documents (including full mode).
      if (!query.primary.trim() || (query.path === 'answer' && query.automatic && isLogistics(query.primary))) {
        return without();
      }

      if (expectedSnapshot && !expectedSnapshot.active) {
        return without(expectedSnapshot);
      }

      const snap = await getSnapshot(settings);
      if (signal?.aborted) return without();
      if (!snap.active || !snap.setId || snap.revision === undefined) {
        return without(snap);
      }
      if (
        expectedSnapshot &&
        (snap.setId !== expectedSnapshot.setId ||
          snap.revision !== expectedSnapshot.revision ||
          snap.generation !== expectedSnapshot.generation ||
          snap.confirmedConnection !== expectedSnapshot.confirmedConnection)
      ) {
        return without();
      }

      const index = await loadVerifiedIndex(snap.setId, snap.revision);
      if (signal?.aborted) return without();
      if (!index || index.chunks.length === 0) {
        return without(snap);
      }

      // Re-check snapshot didn't change while loading chunks from IndexedDB.
      if (!(await isSnapshotCurrent(snap, settings))) {
        return without();
      }

      const mode = baseRequest.answerMode === 'think' ? 'think' : 'fast';
      const basePromptTokens = estimateContextTokens(baseRequest.messages.map((m) => m.content).join('\n'));
      const budget = selectContextBudget({
        config,
        modelOverride,
        path: query.path,
        mode,
        basePromptTokens,
        hasImage: Boolean(baseRequest.images?.length),
        maxOutputTokens: baseRequest.maxTokens,
        compact: query.compact,
      });

      if (budget.excerptCapTokens <= 0 && budget.wholeDocCapTokens <= 0) {
        return without(snap);
      }

      const compact = Boolean(query.compact || budget.tier === 'small');
      const guard = contextGuard(query.path, { compact });

      let keywords: string[] | undefined;
      const packForCap = (excerptCap: number, wholeDocCap: number) => {
        const res = retrieve(
          index,
          {
            path: query.path,
            primary: query.primary,
            secondary: query.secondary,
            keywords,
            topic: 'topic' in query ? query.topic : undefined,
            mode,
            wholeDocCapTokens: wholeDocCap,
            compact,
          },
          excerptCap,
        );
        if (res.mode === 'none' && !res.manifest?.length) return null;
        const envMode = res.mode === 'full' ? 'full' : 'excerpts';
        const env = buildContextEnvelope({
          mode: envMode,
          setName: index.setName || snap.setName || '',
          docs: res.docs,
          ...(res.manifest?.length ? { manifest: res.manifest } : {}),
        });
        return { result: res, envelope: env };
      };

      let packed = packForCap(budget.excerptCapTokens, budget.wholeDocCapTokens);

      // Nothing matched: ask the same AI for search terms and search once more, still on this device.
      if (
        deps.requestKeywords && query.path === 'answer' && !compact && config.id !== 'chrome-ai' &&
        budget.excerptCapTokens > 0 && !isLogistics(query.primary) && (!packed || packed.result.mode === 'none')
      ) {
        const previousTurn = previousTurnFor(query.primary, query.secondary);
        const question: KeywordQuestion = {
          question: query.primary.trim().replace(/\s+/g, ' '), ...(previousTurn ? { previousTurn } : {}),
        };
        const keyFor = (asked: KeywordQuestion) =>
          JSON.stringify([snap.confirmedConnection, snap.setId, snap.revision, asked.question, asked.previousTurn]);
        const asked = query.utteranceId ? askedByUtterance.get(query.utteranceId) : undefined;
        let found = keywordCache.get(keyFor(question));
        // The caption grew, or the user asked for an answer to all of it: its earlier keywords still apply.
        if (!found && asked && question.question.includes(asked.question)) found = keywordCache.get(keyFor(asked));
        // One request per caption, and none for a repeated attempt of the same answer (`expectedSnapshot`).
        if (!found && query.utteranceId && !asked && !expectedSnapshot) {
          askedByUtterance.set(query.utteranceId, question);
          if (askedByUtterance.size > MAX_ASKED_UTTERANCES) askedByUtterance.delete(askedByUtterance.keys().next().value!);
          found = await deps.requestKeywords(question, config, signal ?? new AbortController().signal)
            .catch(() => null) ?? undefined;
          if (signal?.aborted || !(await isSnapshotCurrent(snap, settings))) {
            return without();
          }
          if (found) {
            keywordCache.set(keyFor(question), found);
            if (keywordCache.size > MAX_CACHED_KEYWORDS) keywordCache.delete(keywordCache.keys().next().value!);
          }
        }
        if (found?.length) {
          keywords = found;
          const second = packForCap(budget.excerptCapTokens, 0);
          if (second?.result.mode === 'excerpts') packed = second;
          else keywords = undefined;
        }
      }
      if (!packed) {
        return without(snap);
      }

      // Final character ceiling on assembled context + guard: shrink via tighter excerpt budget,
      // or drop BOTH evidence and guard together if it still exceeds the ceiling.
      if (packed.envelope.length + guard.length > MAX_FINAL_CONTEXT_CHARS) {
        const roomChars = MAX_FINAL_CONTEXT_CHARS - guard.length;
        if (roomChars < 256) {
          return without(snap);
        }
        const shrunkCap = Math.min(budget.excerptCapTokens, Math.floor(roomChars / 4));
        packed = packForCap(shrunkCap, 0);
        if (packed && packed.envelope.length + guard.length > MAX_FINAL_CONTEXT_CHARS) {
          packed = packForCap(Math.floor(shrunkCap * 0.6), 0);
        }
        if (!packed || packed.envelope.length + guard.length > MAX_FINAL_CONTEXT_CHARS) {
          return without(snap);
        }
      }

      const { result, envelope } = packed;

      const enriched: GenerateRequest = {
        ...baseRequest,
        messages: appendSystemGuard(baseRequest.messages, guard),
        contextBlock: { text: envelope, cacheable: result.cacheable },
      };

      const sourceCount =
        result.sources.length > 0
          ? new Set(result.sources).size
          : result.docs.length > 0
            ? new Set(result.docs.map((d) => d.title)).size
            : result.manifest?.length ?? 0;

      return {
        request: enriched,
        baseRequest,
        sourceCount,
        attached: true,
        snapshot: snap,
      };
    },
  };
}

/**
 * Streams a generation with attached document context.
 * - Re-verifies `options.beforeAttempt` BEFORE every provider attempt (initial and overflow retry)
 *   so a pause, deactivation, set edit, or connection switch between attempts aborts cleanly.
 * - On a confirmed pre-stream context overflow (`context-overflow` or `chrome-ai-prompt-too-long`),
 *   retries at most once with `baseRequest` (without documents or source count).
 */
export async function* streamWithContextOverflowRetry(
  attached: AttachContextResult,
  open: (attempt: GenerateRequest) => AsyncIterable<StreamChunk>,
  signal: AbortSignal,
  options?: { beforeAttempt?: () => Promise<boolean> },
): AsyncIterable<StreamChunk> {
  if (options?.beforeAttempt && !(await options.beforeAttempt())) {
    yield { type: 'error', error: { ...CONTEXT_CHANGED_ERROR } };
    return;
  }

  if (!attached.attached) {
    yield* open(attached.request);
    return;
  }

  let emittedText = false;
  let retryWithoutDocs = false;
  // An attempt that re-packed its own context (e.g. a Fast fallback model) reports its own count;
  // otherwise the chunk carries the count that was attached. Zero means no chip.
  const withSources = <T extends { contextSourceCount?: number }>(chunk: T): T => {
    const count = chunk.contextSourceCount ?? attached.sourceCount;
    const { contextSourceCount: _ignored, ...rest } = chunk;
    return (count > 0 ? { ...rest, contextSourceCount: count } : rest) as T;
  };

  for await (const chunk of open(attached.request)) {
    if (signal.aborted) return;
    if (chunk.type === 'text') {
      if (chunk.text.length > 0) emittedText = true;
      yield withSources(chunk);
      continue;
    }
    if (chunk.type === 'done') {
      yield withSources(chunk);
      return;
    }
    if (!emittedText && isContextOverflowError(chunk.error)) {
      retryWithoutDocs = true;
      break;
    }
    yield chunk;
    return;
  }

  if (!retryWithoutDocs || signal.aborted) return;
  if (options?.beforeAttempt && !(await options.beforeAttempt())) {
    yield { type: 'error', error: { ...CONTEXT_CHANGED_ERROR } };
    return;
  }

  for await (const chunk of open(attached.baseRequest)) {
    if (signal.aborted) return;
    yield chunk;
    if (chunk.type === 'done' || chunk.type === 'error') return;
  }
}
