/**
 * Background orchestrator for the standalone "Tests" feature (Alt+Q on any website).
 *
 * Pipeline:
 * 1. Toggle: if the card is already open on the tab, abort and close it.
 * 2. Check active connection + consent, and one-time screenshot notice.
 * 3. Hide the card (confirmed paint), capture full-resolution screenshot, show OCR status.
 * 4. Run on-device OCR, structure question + options, crop to question block (24 px margin,
 *    upscaled if small, within 1568 px / 1.15 MP; falls back to full frame).
 * 5. Check strictly in-memory duplicate cache (hash of normalized OCR text + crop size; ~10 entries/tab,
 *    cleared on tab close/navigation; Retry bypasses cache).
 * 6. Call AI with auto-Think when `supportsThink(config)`, image + OCR text (or text-only for non-vision).
 * 7. Validate option labels locally against parsed OCR options; retry ONCE with a corrective instruction.
 * 8. Format and display in the injected card. Zero question text, hashes or answers ever reach storage.
 */
import { connectionIdentity, settingsGate } from '@/src/core/consent';
import { holdWorker } from '@/src/core/keep-alive';
import { isMeetingTabUrl } from '@/src/core/runtime-messages';
import type { TabSurfaceHider } from '@/src/core/surface-hide';
import type {
  GenerateRequest,
  ProviderConfig,
  ProviderError,
  Settings,
  StreamChunk,
} from '@/src/core/contracts';
import { credentialsUnreadable } from '@/src/core/settings-credentials';
import { streamWithContextOverflowRetry, type AttachContextResult, type ContextSnapshot } from '@/src/docs/service';
import { wantsCompactPrompt } from '@/src/engine/compact';
import { checkChoiceAnswer } from '@/src/ocr/choice';
import { ocrLanguages, type OcrClient } from '@/src/ocr/client';
import type { RegionFraction } from '@/src/ocr/preprocess';
import { structureScreenText, type OcrBox } from '@/src/ocr/structure';
import { verifyChoices } from '@/src/ocr/verify-choices';
import { buildTestsPrompt, buildTestsRetryMessages, testsAnswerLanguage } from '@/src/prompts/tests';
import { asProviderFailure, isContextChangedError, ProviderFailure, reconnectFailure } from '@/src/providers/errors';
import { supportsThink } from '@/src/providers/latency-profile';
import { destinationAllowed, destinationOf, type RunDestination } from '@/src/providers/run-destination';
import { ERROR_STRINGS, formatProviderError } from '@/src/ui/i18n/errors';
import { formatModelDisplayName, windowNotice } from '@/src/ui/overlay/model-labels';
import { getProviderDisplayName } from '@/src/ui/provider-names';
import { createTestsCache, digestImageBase64, hashTestQuestion } from './cache';
import type { EncodedTestsCrop } from './crop';
import { formatTestsAnswer } from './format';
import { getTestsStrings } from './i18n';
import type { ParsedTestsAnswer, TestsCardAction, TestsCardMeta, TestsCardState, TestsHideResponse } from './messages';

const MIN_CAPTURE_INTERVAL_MS = 600;
const TESTS_BASE_MAX_TOKENS = 1024;
const DEFAULT_SHORTCUT = 'Alt+Q';

export interface TestsTabInfo {
  id?: number;
  active: boolean;
  windowId: number;
  url?: string;
}

export interface TestsContextProvider {
  snapshot(settings: Settings): Promise<ContextSnapshot>;
  isSnapshotCurrent(snapshot: ContextSnapshot, settings: Settings): Promise<boolean>;
  attach(params: {
    request: GenerateRequest;
    primary: string;
    secondary?: string;
    compact?: boolean;
    config: ProviderConfig;
    settings: Settings;
    expectedSnapshot: ContextSnapshot;
    signal: AbortSignal;
  }): Promise<AttachContextResult>;
}

export interface TestsServiceDeps {
  settings(): Promise<Settings>;
  acknowledged(): Promise<boolean>;
  acknowledge(): Promise<void>;
  shortcut(): Promise<string | null>;
  acceptsImages(config: ProviderConfig): Promise<boolean>;
  tab(tabId: number): Promise<TestsTabInfo | undefined>;
  ensureCard(tabId: number): Promise<boolean>;
  pingCard(tabId: number): Promise<boolean>;
  /** Whether the page still holds the document the card script was injected into. */
  cardLoaded(tabId: number): Promise<boolean>;
  hideCard(tabId: number): Promise<TestsHideResponse | void>;
  /** Hides any other Studios surfaces (meeting overlay in all frames, extra cards) before capture. */
  hideOtherSurfaces?: TabSurfaceHider;
  sendState(tabId: number, state: TestsCardState, meta: TestsCardMeta): Promise<void>;
  closeCard(tabId: number): Promise<void>;
  capture(windowId: number, tabId: number): Promise<string>;
  /** Redacts `redactRect` on the raw capture before BOTH OCR and cropped encoding run. */
  redact?(dataUrl: string, redactRect: RegionFraction): Promise<string>;
  encodeCrop(dataUrl: string, box?: OcrBox, redactRect?: RegionFraction): Promise<EncodedTestsCrop>;
  ocr: OcrClient;
  stream(config: ProviderConfig, request: GenerateRequest, signal: AbortSignal): AsyncIterable<StreamChunk>;
  /** Optional local context-documents assembler running exclusively in the background. */
  context?: TestsContextProvider;
  /** Notifies a meeting tab (Meet/Zoom) that Tests does not run on calls and to use Screen Question instead. */
  notifyMeetingTab?(tabId: number): Promise<void>;
  openSettings(): Promise<boolean>;
  now(): number;
  sleep(ms: number): Promise<void>;
}

interface CachedAnswer {
  answer: ParsedTestsAnswer;
  modelLabel: string;
  contextSourceCount?: number;
}

interface ActiveRun {
  token: number;
  controller: AbortController;
  destination?: RunDestination & { identity: string };
  /** Set when the run answers with context documents: tells the card that they changed. */
  sendContextChanged?: () => Promise<unknown>;
}

function activeConnectionSignature(settings: Pick<Settings, 'provider'>): string | null {
  const provider = settings.provider;
  if (!provider) return null;
  return `${connectionIdentity(provider)}|${provider.model}`;
}

export interface TestsService {
  /** Whether we have injected the Tests card on `tabId` (sender validation for card actions). */
  isActiveTab(tabId: number | undefined): boolean;
  /** Invoked when the user presses the Tests shortcut (Alt+Q) on `tab`. */
  toggle(tab: TestsTabInfo | undefined): Promise<void>;
  /** Invoked when the injected Tests card sends a user action (`close`, `retry`, `notice-*`, `open-settings`). */
  handleAction(tabId: number, action: TestsCardAction['action']): Promise<void>;
  /** Clears in-memory cache and aborts any run when the tab closes. */
  tabRemoved(tabId: number): void;
  /** Call on every load a tab reports: clears in-memory cache and aborts any run once the page is replaced. */
  tabNavigated(tabId: number): Promise<void>;
  /** Reacts to settings changes: aborts revoked/changed-connection runs, clears cache on connection change, invalidates stale notices. */
  onSettingsChanged(settings: Settings): void;
  /** Clears cached answers and aborts in-flight context runs when activation or document set changes. */
  clearContextCache(): void;
  /** Aborts all running test generations and clears cached answers. */
  abortAll(): void;
}

/** Restricted browser internal schemes and meeting tabs where standalone Tests cannot run. */
export function isTestableUrl(url: string | undefined): boolean {
  if (!url || isMeetingTabUrl(url)) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'file:';
  } catch {
    return false;
  }
}

async function collectStream(
  stream: AsyncIterable<StreamChunk>,
  signal: AbortSignal,
): Promise<{ text: string; model?: string; contextSourceCount?: number; fast?: boolean; error?: ProviderError }> {
  let text = '';
  let model: string | undefined;
  let contextSourceCount: number | undefined;
  try {
    for await (const chunk of stream) {
      if (signal.aborted) return { text: '', error: { code: 'aborted', message: 'Aborted' } };
      if (chunk.type === 'error') return { text, model, contextSourceCount, error: chunk.error };
      if (chunk.type === 'text') {
        text += chunk.text;
        if (chunk.model) model = chunk.model;
        if (chunk.contextSourceCount !== undefined) contextSourceCount = chunk.contextSourceCount;
      } else if (chunk.type === 'done') {
        if (chunk.model) model = chunk.model;
        if (chunk.contextSourceCount !== undefined) contextSourceCount = chunk.contextSourceCount;
        return text.trim() ? { text, model, contextSourceCount, fast: chunk.fallback === 'window' } : { text: '', error: new ProviderFailure('server').error };
      }
    }
    return text.trim() ? { text, model, contextSourceCount } : { text: '', error: new ProviderFailure('server').error };
  } catch (cause) {
    return { text, model, contextSourceCount, error: asProviderFailure(cause, signal).error };
  }
}

export function createTestsService(deps: TestsServiceDeps): TestsService {
  const activeTabs = new Set<number>();
  const runs = new Map<number, ActiveRun>();
  const pendingNotices = new Map<number, string>();
  const cardDestinations = new Map<number, string>();
  const cache = createTestsCache<CachedAnswer>();
  let lastConnectionSig: string | null | undefined;
  let nextToken = 1;
  let lastCapture = -Infinity;

  const cancelRun = (tabId: number) => {
    const existing = runs.get(tabId);
    if (!existing) return;
    existing.controller.abort();
    runs.delete(tabId);
  };

  /** Forgets the card's run, open notice and bound recipient. */
  const resetCard = (tabId: number) => {
    cancelRun(tabId);
    pendingNotices.delete(tabId);
    cardDestinations.delete(tabId);
  };

  const forgetTab = (tabId: number) => {
    resetCard(tabId);
    activeTabs.delete(tabId);
    cache.clearTab(tabId);
  };

  const buildMeta = async (settings: Settings): Promise<TestsCardMeta> => ({
    language: settings.language,
    shortcut: (await deps.shortcut().catch(() => null)) || DEFAULT_SHORTCUT,
    animations: settings.animations,
  });

  const sendNoProvider = (tabId: number, meta: TestsCardMeta) =>
    deps.sendState(tabId, { kind: 'error', error: 'no-provider' }, meta);

  /** Asks to confirm sending the screenshot to `provider`, and binds the card to that recipient. */
  const showNotice = (tabId: number, provider: ProviderConfig, meta: TestsCardMeta) => {
    const destination = connectionIdentity(provider);
    pendingNotices.set(tabId, destination);
    cardDestinations.set(tabId, destination);
    return deps.sendState(tabId, { kind: 'notice', serviceName: getProviderDisplayName(provider.id) }, meta);
  };

  const runCapture = async (
    tabId: number,
    { bypassCache, expectedDestination }: { bypassCache: boolean; expectedDestination?: string },
  ) => {
    cancelRun(tabId);
    pendingNotices.delete(tabId);
    const token = nextToken++;
    const controller = new AbortController();
    const { signal } = controller;
    const runEntry: ActiveRun = { token, controller };
    runs.set(tabId, runEntry);
    const isCurrent = () => !signal.aborted && runs.get(tabId)?.token === token;
    const releaseWorker = holdWorker();

    try {
      const settings = await deps.settings();
      if (!isCurrent()) return;
      const meta = await buildMeta(settings);
      const provider = settings.provider;
      if (settingsGate(settings) !== 'active' || !provider?.model.trim()) {
        await sendNoProvider(tabId, meta);
        return;
      }
      const boundDestination = { ...destinationOf(provider), identity: connectionIdentity(provider) };
      const acknowledged = await deps.acknowledged();
      if (!isCurrent()) return;
      if (!acknowledged || (expectedDestination && expectedDestination !== boundDestination.identity)) {
        deps.ocr.warm(ocrLanguages(settings.language));
        await showNotice(tabId, provider, meta);
        return;
      }
      runEntry.destination = boundDestination;
      cardDestinations.set(tabId, boundDestination.identity);
      lastConnectionSig = activeConnectionSignature(settings);
      // Take ONE verified context snapshot at run start for cache lookup, packing, and write validation.
      const contextSnapshot: ContextSnapshot | null = deps.context
        ? await deps.context.snapshot(settings).catch(() => null)
        : null;
      if (!isCurrent()) return;
      // Documents changed (paused, switched, edited or turned off) while this answer was prepared:
      // say so and offer Retry instead of leaving the card on "thinking".
      const sendContextChanged = (modelLabel?: string) =>
        deps.sendState(
          tabId,
          {
            kind: 'error', error: 'provider-error', message: getTestsStrings(settings.language).context.changed,
            ...(modelLabel ? { modelLabel } : {}),
          },
          meta,
        );
      if (contextSnapshot?.active) runEntry.sendContextChanged = sendContextChanged;
      const providerMessage = (error: ProviderError) =>
        formatProviderError(error, ERROR_STRINGS[settings.language], { providerId: provider.id, includeDetail: false });
      if (credentialsUnreadable(provider)) {
        const message = providerMessage(reconnectFailure().error);
        await deps.sendState(tabId, { kind: 'error', error: 'provider-error', message }, meta);
        return;
      }

      // Throttle wait runs BEFORE tab validation so switching tabs during the wait cannot capture another tab.
      const wait = lastCapture + MIN_CAPTURE_INTERVAL_MS - deps.now();
      if (wait > 0) await deps.sleep(wait);
      if (!isCurrent()) return;

      // Hide our card before taking the screenshot and confirm its layout box cleared (fail closed).
      const hideRes = await deps.hideCard(tabId);
      if (!isCurrent()) return;
      const hideConfirmed = hideRes === undefined ? true : hideRes.confirmed;
      const redactRect = !hideConfirmed ? hideRes?.rect : undefined;
      if (!hideConfirmed && !redactRect) {
        await deps.sendState(tabId, { kind: 'error', error: 'ocr-failed' }, meta);
        return;
      }

      // Re-verify the target tab immediately BEFORE and AFTER captureVisibleTab.
      const before = await deps.tab(tabId);
      if (!isCurrent()) return;
      if (!before?.active || !isTestableUrl(before.url)) {
        await deps.sendState(tabId, { kind: 'error', error: 'ocr-failed' }, meta);
        return;
      }

      const otherSurfaces = deps.hideOtherSurfaces
        ? await deps.hideOtherSurfaces(tabId, redactRect !== undefined)
        : { confirmed: true, restore: async () => {} };
      if (!isCurrent()) {
        await otherSurfaces.restore().catch(() => {});
        return;
      }
      if (!otherSurfaces.confirmed) {
        await deps.sendState(tabId, { kind: 'error', error: 'ocr-failed' }, meta);
        return;
      }

      lastCapture = deps.now();
      let dataUrl: string;
      try {
        dataUrl = await deps.capture(before.windowId, tabId);
      } catch {
        if (!isCurrent()) return;
        await deps.sendState(tabId, { kind: 'error', error: 'ocr-failed' }, meta);
        return;
      } finally {
        await otherSurfaces.restore().catch(() => {});
      }
      if (!isCurrent()) return;

      const after = await deps.tab(tabId);
      if (!isCurrent()) return;
      if (!after?.active || after.windowId !== before.windowId || after.url !== before.url) {
        // Discard the image: another tab or navigation appeared during captureVisibleTab.
        await deps.sendState(tabId, { kind: 'error', error: 'ocr-failed' }, meta);
        return;
      }

      // Show OCR phase immediately while Tesseract reads the full-resolution screenshot.
      await deps.sendState(tabId, { kind: 'working', phase: 'ocr' }, meta);
      let cleanUrl: string | null = dataUrl;
      if (redactRect) {
        cleanUrl = deps.redact ? await deps.redact(dataUrl, redactRect).catch(() => null) : null;
        if (!isCurrent()) return;
        if (deps.redact && !cleanUrl) {
          await deps.sendState(tabId, { kind: 'error', error: 'ocr-failed' }, meta);
          return;
        }
      }
      // OCR always runs on a confirmed card-free or redacted frame, never on an unredacted capture.
      const initial = cleanUrl
        ? await deps.ocr.read(cleanUrl, undefined, ocrLanguages(settings.language))
        : null;
      if (!isCurrent()) return;

      const withImage = await deps.acceptsImages(provider).catch(() => true);
      if (!isCurrent()) return;
      const ocrResult = !withImage && initial && cleanUrl
        ? await verifyChoices(initial, cleanUrl, deps.ocr, ocrLanguages(settings.language))
        : initial;
      const structured = ocrResult ? structureScreenText(ocrResult.lines) : undefined;
      const screenText = structured?.text;
      if (!isCurrent()) return;

      const modelLabel = formatModelDisplayName(provider.model, provider.cachedModels?.models);

      if (!screenText && !withImage) {
        await deps.sendState(tabId, { kind: 'error', error: 'no-text-no-vision', modelLabel }, meta);
        return;
      }

      const cropped = withImage
        ? await (cleanUrl
            ? deps.encodeCrop(cleanUrl, structured?.box)
            : deps.encodeCrop(dataUrl, structured?.box, redactRect)
          ).catch(() => undefined)
        : undefined;
      if (!isCurrent()) return;

      if (!cropped && !screenText) {
        await deps.sendState(tabId, { kind: 'error', error: 'ocr-failed', modelLabel }, meta);
        return;
      }

      const resolvedLang = testsAnswerLanguage(screenText, settings.language, settings.answerLanguage).language;
      const cropSize = cropped
        ? cropped.cropSize
        : structured?.box
          ? {
              width: Math.max(1, Math.round(structured.box.x1 - structured.box.x0)),
              height: Math.max(1, Math.round(structured.box.y1 - structured.box.y0)),
            }
          : { width: 0, height: 0 };

      const imageDigest = cropped ? await digestImageBase64(cropped.image.data) : undefined;
      if (!isCurrent()) return;

      const contextScope = contextSnapshot?.scope ?? 'off';
      const cacheKey = screenText
        ? hashTestQuestion(
            screenText,
            cropSize,
            `${provider.id}:${provider.model}:${resolvedLang}:${cropped ? 'v' : 't'}:${contextScope}`,
            imageDigest,
          )
        : undefined;

      if (cacheKey && !bypassCache) {
        const cached = cache.get(tabId, cacheKey);
        if (cached) {
          // Verify snapshot is still live before serving a cached hit (rejects off->A->off or A->B during capture).
          if (deps.context && contextSnapshot) {
            const liveSettings = await deps.settings();
            if (!isCurrent()) return;
            if (!(await deps.context.isSnapshotCurrent(contextSnapshot, liveSettings))) {
              cache.clearAll();
              await sendContextChanged(modelLabel);
              return;
            }
          }
          await deps.sendState(tabId, { kind: 'answer', ...cached }, meta);
          return;
        }
      }

      const activeContextSummary =
        contextSnapshot?.active && contextSnapshot.setName && contextSnapshot.docCount > 0
          ? { name: contextSnapshot.setName, docCount: contextSnapshot.docCount }
          : null;

      await deps.sendState(
        tabId,
        {
          kind: 'working',
          phase: 'thinking',
          modelLabel,
          ocrDone: Boolean(screenText),
          ...(activeContextSummary
            ? { contextName: activeContextSummary.name, contextDocCount: activeContextSummary.docCount }
            : {}),
        },
        meta,
      );

      const useThink = supportsThink(provider);
      const compact = wantsCompactPrompt(provider);
      const messages = buildTestsPrompt({
        language: settings.language,
        answerLanguage: settings.answerLanguage,
        ...(screenText ? { screenText } : {}),
        image: Boolean(cropped),
        ...(compact ? { compact: true } : {}),
      });

      // Re-verify consent, active destination identity, AND context snapshot right before calling the AI provider.
      const preAiSettings = await deps.settings();
      if (!isCurrent()) return;
      if (
        settingsGate(preAiSettings) !== 'active' ||
        !preAiSettings.provider ||
        connectionIdentity(preAiSettings.provider) !== boundDestination.identity
      ) {
        return;
      }
      if (deps.context && contextSnapshot) {
        if (!(await deps.context.isSnapshotCurrent(contextSnapshot, preAiSettings))) {
          if (isCurrent()) await sendContextChanged(modelLabel);
          return;
        }
      }

      const baseRequest: GenerateRequest = {
        messages,
        model: provider.model,
        answerLanguage: resolvedLang,
        // Keep base cap at 1024; provider builders raise it for the model that actually answers (Think or Fast reasoning)
        // so non-Think fallback models (e.g. Gemma) never inherit 16384.
        maxTokens: TESTS_BASE_MAX_TOKENS,
        expectedDestination: boundDestination.identity,
        ...(useThink ? { answerMode: 'think' as const } : {}),
        ...(cropped ? { images: [cropped.image], ...(screenText ? { imageOptional: true } : {}) } : {}),
      };

      const testsPrimary = screenText?.question.trim() ?? '';
      const testsSecondary = screenText?.options.map((o) => o.text.trim()).filter(Boolean).join(' ') ?? '';
      const attachContext = async (request: GenerateRequest, liveSettings: Settings): Promise<AttachContextResult> =>
        deps.context && contextSnapshot?.active && testsPrimary
          ? deps.context.attach({
              request,
              primary: testsPrimary,
              ...(testsSecondary ? { secondary: testsSecondary } : {}),
              compact,
              config: provider,
              settings: liveSettings,
              expectedSnapshot: contextSnapshot,
              signal,
            })
          : { request, baseRequest: request, sourceCount: 0, attached: false };
      const attached = await attachContext(baseRequest, preAiSettings);
      if (!isCurrent()) return;

      const beforeAttempt =
        deps.context && contextSnapshot
          ? async () => {
              if (!isCurrent()) return false;
              const live = await deps.settings();
              if (!isCurrent()) return false;
              if (
                settingsGate(live) !== 'active' ||
                !live.provider ||
                connectionIdentity(live.provider) !== boundDestination.identity
              ) {
                return false;
              }
              return deps.context!.isSnapshotCurrent(contextSnapshot, live);
            }
          : undefined;

      const ask = (prepared: AttachContextResult) => collectStream(
        streamWithContextOverflowRetry(
          prepared,
          (attempt) => deps.stream(provider, attempt, signal),
          signal,
          { beforeAttempt },
        ),
        signal,
      );

      const first = await ask(attached);
      if (!isCurrent()) return;

      if (first.error) {
        if (isContextChangedError(first.error)) {
          await sendContextChanged(modelLabel);
        } else if (first.error.reason === 'vision-unsupported') {
          await deps.sendState(tabId, { kind: 'error', error: 'no-text-no-vision', modelLabel }, meta);
        } else {
          const message = providerMessage(first.error);
          await deps.sendState(tabId, { kind: 'error', error: 'provider-error', message, modelLabel }, meta);
        }
        return;
      }

      let finalText = first.text.trim();
      let fast = first.fast;
      let finalModel = first.model;
      let finalContextSourceCount = first.contextSourceCount;

      // Local validation: every named option label must exist in the parsed OCR options.
      // Otherwise retry ONCE with a corrective instruction, re-packing evidence for the larger prompt
      // (and never restoring evidence if the first attempt dropped it).
      // A model that got the screenshot saw the options itself: an answer that still does not match is shown, since
      // our reading may be the wrong one. It is not cached.
      let matched = true;
      if (screenText?.options.length && !checkChoiceAnswer(finalText, screenText, ocrResult?.lines)) {
        const usedEvidence = Boolean(attached.attached && finalContextSourceCount && finalContextSourceCount > 0);
        const retryWithoutDocs = buildTestsRetryMessages(
          baseRequest.messages, finalText, screenText, resolvedLang, Boolean(cropped),
        );
        const retryBaseReq: GenerateRequest = { ...baseRequest, messages: retryWithoutDocs };
        let retryAttached: AttachContextResult;
        if (usedEvidence) {
          const retrySettings = await deps.settings();
          if (!isCurrent()) return;
          retryAttached = await attachContext(retryBaseReq, retrySettings);
          if (!isCurrent()) return;
        } else {
          retryAttached = {
            request: retryBaseReq,
            baseRequest: retryBaseReq,
            sourceCount: 0,
            attached: false,
          };
        }
        const retry = await ask(retryAttached);
        if (!isCurrent()) return;
        if (isContextChangedError(retry.error)) {
          await sendContextChanged(modelLabel);
          return;
        }
        matched = !retry.error && checkChoiceAnswer(retry.text.trim(), screenText, ocrResult?.lines);
        if (!matched && !cropped) {
          const message = retry.error
            ? providerMessage(retry.error)
            : getTestsStrings(settings.language).errors.invalidChoice;
          await deps.sendState(tabId, { kind: 'error', error: 'provider-error', message, modelLabel }, meta);
          return;
        }
        // A failed or empty retry leaves the first answer.
        if (!retry.error && retry.text.trim()) {
          finalText = retry.text.trim();
          fast = retry.fast;
          if (retry.model) finalModel = retry.model;
          finalContextSourceCount = retry.contextSourceCount;
        }
      }

      const finalModelLabel = (finalModel
        ? formatModelDisplayName(finalModel, provider.cachedModels?.models)
        : modelLabel) + (fast ? ' · ' + windowNotice[settings.language] : '');
      const result: CachedAnswer = {
        answer: formatTestsAnswer(finalText, resolvedLang, screenText),
        modelLabel: finalModelLabel,
        ...(finalContextSourceCount && finalContextSourceCount > 0 ? { contextSourceCount: finalContextSourceCount } : {}),
      };

      // Reject stale cache writes and stale UI answers if activation/generation/revision changed while AI ran.
      if (deps.context && contextSnapshot) {
        const postAiSettings = await deps.settings();
        if (!isCurrent()) return;
        if (!(await deps.context.isSnapshotCurrent(contextSnapshot, postAiSettings))) {
          if (isCurrent()) await sendContextChanged(finalModelLabel);
          return;
        }
      }

      if (cacheKey && matched) cache.set(tabId, cacheKey, result);
      await deps.sendState(tabId, { kind: 'answer', ...result }, meta);
    } finally {
      releaseWorker();
      if (runs.get(tabId)?.token === token) runs.delete(tabId);
    }
  };

  return {
    isActiveTab(tabId) {
      return tabId !== undefined && activeTabs.has(tabId);
    },

    async toggle(tab) {
      const tabId = tab?.id;
      if (tabId === undefined) return;
      if (isMeetingTabUrl(tab?.url)) {
        resetCard(tabId);
        await deps.closeCard(tabId).catch(() => {});
        await deps.notifyMeetingTab?.(tabId).catch(() => {});
        return;
      }
      if (!isTestableUrl(tab?.url)) return;

      // The injected card can outlive an idle MV3 worker and its in-memory activeTabs set.
      if (await deps.pingCard(tabId).catch(() => false)) {
        resetCard(tabId);
        await deps.closeCard(tabId).catch(() => {});
        return;
      }

      const injected = await deps.ensureCard(tabId).catch(() => false);
      if (!injected) return;
      activeTabs.add(tabId);

      const settings = await deps.settings();
      const meta = await buildMeta(settings);
      const provider = settings.provider;
      if (settingsGate(settings) !== 'active' || !provider?.model.trim()) {
        pendingNotices.delete(tabId);
        cardDestinations.delete(tabId);
        await sendNoProvider(tabId, meta);
        return;
      }

      const destination = connectionIdentity(provider);
      cardDestinations.set(tabId, destination);
      lastConnectionSig = activeConnectionSignature(settings);
      const acknowledged = await deps.acknowledged();
      if (!acknowledged) {
        // Warm up OCR lazily while the user reads the one-time notice.
        deps.ocr.warm(ocrLanguages(settings.language));
        await showNotice(tabId, provider, meta);
        return;
      }

      await runCapture(tabId, { bypassCache: false, expectedDestination: destination });
    },

    async handleAction(tabId, action) {
      let recovered = false;
      if (!activeTabs.has(tabId)) {
        // Re-admit a tab after an MV3 worker restart only once pingCard confirms our card is open in frame 0.
        const open = await deps.pingCard(tabId).catch(() => false);
        if (!open) return;
        activeTabs.add(tabId);
        recovered = true;
      }
      switch (action) {
        case 'close':
        case 'notice-cancel':
          resetCard(tabId);
          await deps.closeCard(tabId).catch(() => {});
          return;
        case 'notice-confirm': {
          const expected = pendingNotices.get(tabId);
          if (!expected) {
            if (!recovered) return;
            // Worker restarted while the notice was open and lost its destination binding: re-issue a fresh notice.
            const settings = await deps.settings();
            const meta = await buildMeta(settings);
            const provider = settings.provider;
            if (settingsGate(settings) !== 'active' || !provider?.model.trim()) {
              cardDestinations.delete(tabId);
              await sendNoProvider(tabId, meta);
              return;
            }
            deps.ocr.warm(ocrLanguages(settings.language));
            await showNotice(tabId, provider, meta);
            return;
          }
          const settings = await deps.settings();
          const meta = await buildMeta(settings);
          if (pendingNotices.get(tabId) !== expected) return;
          pendingNotices.delete(tabId);
          const provider = settings.provider;
          if (settingsGate(settings) !== 'active' || !provider?.model.trim()) {
            cardDestinations.delete(tabId);
            await sendNoProvider(tabId, meta);
            return;
          }
          const currentDest = connectionIdentity(provider);
          if (currentDest !== expected) {
            // Provider or endpoint changed while notice was open: ask again for the new recipient.
            await showNotice(tabId, provider, meta);
            return;
          }
          await deps.acknowledge();
          await runCapture(tabId, { bypassCache: false, expectedDestination: currentDest });
          return;
        }
        case 'retry': {
          const bound = cardDestinations.get(tabId);
          await runCapture(tabId, { bypassCache: true, ...(bound ? { expectedDestination: bound } : {}) });
          return;
        }
        case 'open-settings':
          await deps.openSettings().catch(() => false);
          return;
      }
    },

    tabRemoved(tabId) {
      forgetTab(tabId);
    },

    async tabNavigated(tabId) {
      if (!activeTabs.has(tabId) && !runs.has(tabId)) return;
      // Chrome reports a load for in-page navigation and for frames too: the page and its card survive those.
      if (await deps.cardLoaded(tabId).catch(() => false)) return;
      forgetTab(tabId);
    },

    onSettingsChanged(settings) {
      const nextSig = activeConnectionSignature(settings);
      const connectionChanged = lastConnectionSig !== undefined && nextSig !== lastConnectionSig;
      lastConnectionSig = nextSig;
      if (connectionChanged) cache.clearAll();

      const gateActive = settingsGate(settings) === 'active';
      const activeIdentity = settings.provider ? connectionIdentity(settings.provider) : null;

      // Abort any in-flight Tests run whose destination was revoked or whose connection changed.
      for (const [tabId, entry] of [...runs.entries()]) {
        const revoked = entry.destination ? !destinationAllowed(entry.destination, settings) : !gateActive;
        const switched = connectionChanged || (entry.destination !== undefined && entry.destination.identity !== activeIdentity);
        if (revoked || switched) {
          cancelRun(tabId);
          cardDestinations.delete(tabId);
          void deps.closeCard(tabId).catch(() => {});
        }
      }

      // Invalidate any open one-time notice whose recipient changed or lost consent.
      for (const [tabId, expected] of [...pendingNotices.entries()]) {
        if (!gateActive || activeIdentity !== expected) {
          pendingNotices.delete(tabId);
          cardDestinations.delete(tabId);
          void deps.closeCard(tabId).catch(() => {});
        }
      }

      // Invalidate stale error/answer cards whose bound destination changed or lost consent so Retry cannot target a new provider.
      for (const [tabId, bound] of [...cardDestinations.entries()]) {
        if (!gateActive || activeIdentity !== bound) {
          cardDestinations.delete(tabId);
          void deps.closeCard(tabId).catch(() => {});
        }
      }
    },

    clearContextCache() {
      cache.clearAll();
      for (const [tabId, entry] of [...runs.entries()]) {
        if (!entry.sendContextChanged) continue;
        cancelRun(tabId);
        void entry.sendContextChanged().catch(() => {});
      }
    },

    abortAll() {
      for (const tabId of [...runs.keys()]) cancelRun(tabId);
      pendingNotices.clear();
      cardDestinations.clear();
      cache.clearAll();
    },
  };
}
