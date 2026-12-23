import {
  SKIP_MARKER, type AnswerEvent, type AnswerOrchestrator, type BuildAnswerPrompt, type BuildScreenPrompt,
  type GenerateRequest, type ProviderError, type ProviderErrorCode, type PublicSettings, type QuestionCandidate,
  type QuestionDetector, type ScreenCapture, type StreamChunk, type TokenUsage, type Utterance,
} from '@/src/core/contracts';
import { PROVIDER_ERROR_MESSAGES } from '@/src/core/provider-error-messages';
import { ANSWER_MAX_TOKENS, detectAnswerLanguage, screenAnswerLanguage } from '@/src/prompts';
import { isDraftRevision, sentenceKey, splitCaption, type CaptionSentence } from './caption-sentences';
import { systemClock, type EngineClock } from './clock';
import { wantsCompactPrompt } from './compact';
import { MIN_ANSWER_CONFIDENCE } from './detector';
import { isClearSelfAnswer } from './detector-words';

export type AnswerTransport = (request: GenerateRequest, signal: AbortSignal) => AsyncIterable<StreamChunk>;

const DEFAULT_SENTENCE_STABILITY_MS = 650;
const DEFAULT_RUN_ON_MS = 6000;
const DEFAULT_SELF_ANSWER_WINDOW_MS = 4500;

export interface AnswerOrchestratorDeps {
  detector: QuestionDetector;
  buildPrompt: BuildAnswerPrompt;
  /** Builds the screen question prompt. Without it `answerScreen` does nothing. */
  buildScreenPrompt?: BuildScreenPrompt;
  transport: AnswerTransport;
  getSettings: () => PublicSettings;
  /** Recent utterances, oldest first (`UtteranceAssembler.transcript`). */
  getTranscript: (windowMs: number) => Utterance[];
  /** The local user's display name (`MeetingAdapter.localUserName`), passed to the prompt. Never logged. */
  getLocalUserName?: () => string | undefined;
  /** Time a sentence must stay unchanged before detecting it in a live caption. Default 650 ms. */
  sentenceStabilityMs?: number;
  /** Minimum age of a growing caption before trying detection without punctuation. Default 6000 ms. */
  runOnMs?: number;
  /** How long an early answer can be withdrawn after it starts. Default 4500 ms. */
  selfAnswerWindowMs?: number;
  /** Prefix for generated answer IDs so multiple sessions in one tab never collide. Default 'ans'. */
  idPrefix?: string;
  clock?: EngineClock;
}

const MAX_ANSWERED_IDS = 500;
const MAX_RETRY_SOURCES = 10;
/** Wrappers models put around the marker: `[SKIP]`, "[SKIP]", **[SKIP]**. */
const SKIP_WRAPPERS = /^[\s`"'“”„«»*_]+/;
const ERROR_MESSAGES: Record<ProviderErrorCode, string> = {
  auth: 'Authentication failed',
  'rate-limit': 'Rate limit exceeded',
  quota: 'Quota exceeded',
  network: 'Network request failed',
  'bad-request': 'Invalid provider request',
  server: 'Provider server error',
  aborted: 'Request aborted',
  unknown: 'Provider request failed',
};

interface AnswerRun {
  id: string;
  controller: AbortController;
  settled: boolean;
  /**
   * False while the run waits behind the answer on screen: it emits nothing until its first text
   * passes the SKIP check, then it supersedes that answer. A SKIP, error or empty reply ends it unseen.
   */
  shown: boolean;
  candidate: QuestionCandidate;
  createdAt: number;
  selfAnswer?: EarlyQuestion;
  /** A screen question: the overlay marks its answer. */
  screen?: boolean;
}

/** What `retry(answerId)` needs to ask the same question again. */
interface RunSource {
  candidate: QuestionCandidate;
  transcript: Utterance[];
}

interface StartOptions {
  selfAnswer?: EarlyQuestion;
  /** The user asked (hotkey, overlay button, retry): replace the answer on screen at once. */
  manual?: boolean;
}

/** The question of an early answer, watched for the speaker answering it themselves. */
interface EarlyQuestion {
  utteranceId: string;
  speaker: string;
  isSelf: boolean;
  sentence: CaptionSentence;
  /** Index of the question sentence in its utterance. */
  index: number;
  /** End of the window in which a self-answer withdraws the early answer. */
  deadline: number;
  /** The question ended its utterance, so the answer may come in the next one. */
  canContinueAfterPause: boolean;
  continuationId?: string;
}

interface ObservedSentence extends CaptionSentence {
  since: number;
  checked: boolean;
}

interface AnsweredUtterance {
  sentences: Set<string>;
  drafts: Map<number, string>;
}

/**
 * Whether the reply so far is SKIP_MARKER, could still become it, or is real text. Case, backticks,
 * quotes and emphasis around the marker do not matter.
 */
function classifySkipPrefix(text: string): 'skip' | 'undecided' | 'text' {
  const core = text.replace(SKIP_WRAPPERS, '').toUpperCase();
  if (core.startsWith(SKIP_MARKER)) return 'skip';
  return SKIP_MARKER.startsWith(core) ? 'undecided' : 'text';
}

/**
 * Coordinates question detection, confidence gating, prompt building, streaming transport,
 * `[SKIP]` prefix buffering, and superseding/cancelling in-flight answers.
 */
export function createAnswerOrchestrator(deps: AnswerOrchestratorDeps): AnswerOrchestrator {
  const clock = deps.clock ?? systemClock;
  const sentenceStabilityMs = deps.sentenceStabilityMs ?? DEFAULT_SENTENCE_STABILITY_MS;
  const runOnMs = deps.runOnMs ?? DEFAULT_RUN_ON_MS;
  const selfAnswerWindowMs = deps.selfAnswerWindowMs ?? DEFAULT_SELF_ANSWER_WINDOW_MS;
  const listeners = new Set<(event: AnswerEvent) => void>();
  let latestRemote: Utterance | undefined;
  let latestSelf: Utterance | undefined;
  const answered = new Map<string, AnsweredUtterance>();
  const sources = new Map<string, RunSource>();
  let live: { utterance: Utterance; sentences: ObservedSentence[] } | undefined;
  let cancelSentenceCheck: (() => void) | undefined;
  /** The answer on screen while it streams. */
  let activeRun: AnswerRun | null = null;
  /** A newer candidate waiting for its first text before it replaces `activeRun`. */
  let pendingRun: AnswerRun | null = null;
  /** An early answer that finished within its self-answer window: it can still be withdrawn. */
  let finishedRun: AnswerRun | null = null;
  const idPrefix = deps.idPrefix ?? 'ans';
  let nextId = 1;
  let disposed = false;

  const emit = (event: AnswerEvent) => {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch (error) {
        console.error('[Studios] answer listener failed', error);
      }
    }
  };

  /** The recent transcript, with `ensure` added when it is not in the window. */
  const getRecentTranscript = (windowMs: number, ensure?: Utterance): Utterance[] => {
    const items = deps.getTranscript(windowMs).map((u) => ({ ...u }));
    if (ensure && !items.some((u) => u.id === ensure.id)) items.push({ ...ensure });
    return items;
  };

  /**
   * Ends a run once. A shown run emits `event` (if any); a pending run ends unseen. When the shown run
   * ends, a waiting candidate takes its place.
   */
  const endRun = (run: AnswerRun, event: AnswerEvent | null, abort: boolean) => {
    if (run.settled) return;
    run.settled = true;
    if (abort) run.controller.abort();
    if (pendingRun === run) {
      pendingRun = null;
      return;
    }
    if (activeRun === run) activeRun = null;
    if (event) emit(event);
    if (pendingRun && !activeRun && !disposed) show(pendingRun);
  };

  /** Puts a run on screen, superseding the answer that streams there now. */
  const show = (run: AnswerRun) => {
    if (pendingRun === run) pendingRun = null;
    const previous = activeRun;
    if (previous && previous !== run) {
      endRun(previous, { type: 'cancelled', answerId: previous.id, reason: 'superseded' }, true);
    }
    if (run.settled || disposed) return;
    run.shown = true;
    activeRun = run;
    emit({
      type: 'start', answerId: run.id, question: { ...run.candidate }, at: run.createdAt,
      ...(run.screen ? { screen: true } : {}),
    });
  };

  const dropPending = () => {
    if (pendingRun) endRun(pendingRun, null, true);
  };

  const abortActive = (reason: 'user' | null) => {
    const run = activeRun;
    if (!run) return;
    endRun(run, reason ? { type: 'cancelled', answerId: run.id, reason } : null, true);
  };

  const forgetSelfAnswer = (run: AnswerRun) => {
    delete run.selfAnswer;
    if (finishedRun === run) finishedRun = null;
  };

  const withdraw = (run: AnswerRun) => {
    const settled = run.settled;
    forgetSelfAnswer(run);
    if (!settled) endRun(run, run.shown ? { type: 'withdrawn', answerId: run.id } : null, true);
    // A finished early answer is already in the overlay history; the event marks it withdrawn there.
    else emit({ type: 'withdrawn', answerId: run.id });
  };

  const checkSelfAnswer = (utterance: Utterance, sentences: CaptionSentence[]) => {
    const watched = new Set([pendingRun, activeRun, finishedRun]);
    for (const run of watched) {
      if (run?.selfAnswer && (!run.settled || run === finishedRun)) checkRunSelfAnswer(run, utterance, sentences);
    }
  };

  const checkRunSelfAnswer = (run: AnswerRun, utterance: Utterance, sentences: CaptionSentence[]) => {
    const question = run.selfAnswer!;
    if (clock.now() > question.deadline || utterance.speaker !== question.speaker || utterance.isSelf !== question.isSelf) {
      forgetSelfAnswer(run);
      return;
    }

    let following: CaptionSentence | undefined;
    if (utterance.id === question.utteranceId && !question.continuationId) {
      const original = sentences[question.index];
      if (!original || sentenceKey(original.text) !== sentenceKey(question.sentence.text) || !original.text.includes('?')) {
        forgetSelfAnswer(run);
        return;
      }
      following = sentences[question.index + 1];
      if (following) question.canContinueAfterPause = false;
    } else if (question.canContinueAfterPause && (!question.continuationId || question.continuationId === utterance.id)) {
      // The assembler can finalize on a short pause in otherwise continuous speech.
      question.continuationId = utterance.id;
      following = sentences[0];
    } else {
      forgetSelfAnswer(run);
      return;
    }

    if (!following) return;
    const complete = utterance.final || following.punctuated;
    const answeredInContext = complete && !following.text.includes('?') && answersItself(
      utterance, question.sentence, following, getRecentTranscript(deps.getSettings().contextWindowMs, utterance),
    );
    if (isClearSelfAnswer(question.sentence.text, following.text, complete) || answeredInContext) {
      rememberSentence(utterance.id, following, utterance.id === question.utteranceId ? question.index + 1 : 0);
      withdraw(run);
    }
  };

  /** The detector no longer sees a question to answer in the question and the sentence after it. */
  const answersItself = (utterance: Utterance, question: CaptionSentence, following: CaptionSentence, transcript: Utterance[]) => {
    const contextual = deps.detector.detect({ ...utterance, text: `${question.text} ${following.text}`, final: true }, transcript);
    return contextual !== null && contextual.confidence < MIN_ANSWER_CONFIDENCE;
  };

  const consumeStream = async (run: AnswerRun, request: GenerateRequest) => {
    let buffer = '';
    let decided = false;
    let chunkModel: string | undefined;
    let chunkFallback: boolean | 'window' | undefined;
    let chunkContextSourceCount: number | undefined;

    const modelFields = () => ({
      ...(chunkModel !== undefined ? { model: chunkModel } : {}),
      ...(chunkFallback !== undefined ? { fallback: chunkFallback } : {}),
      ...(chunkContextSourceCount && chunkContextSourceCount > 0
        ? { contextSourceCount: chunkContextSourceCount }
        : {}),
    });

    const skip = () => endRun(run, { type: 'skipped', answerId: run.id }, true);

    const fail = (error: ProviderError) => {
      // A waiting candidate fails unseen: the answer on screen is worth more than its error.
      if (!run.shown) console.warn(`[Studios] A superseding answer failed (${error.code})`);
      endRun(run, { type: 'error', answerId: run.id, error }, true);
    };

    /** Emits answer text, first putting a waiting run on screen: it has now proven itself. */
    const deliver = (text: string) => {
      if (!run.shown) show(run);
      if (run.settled || disposed) return;
      emit({ type: 'delta', answerId: run.id, text, ...modelFields() });
    };

    const flushBuffer = () => {
      decided = true;
      const text = buffer;
      buffer = '';
      if (text) deliver(text);
    };

    const finishWithDone = (usage?: TokenUsage, firstTokenMs?: number) => {
      if (!decided) {
        if (classifySkipPrefix(buffer) === 'skip') return skip();
        if (buffer.trim()) flushBuffer();
        else decided = true;
      }
      if (run.settled || disposed) return;
      const keepWatching = run.shown && run.selfAnswer !== undefined && clock.now() <= run.selfAnswer.deadline;
      endRun(run, {
        type: 'done', answerId: run.id,
        ...(usage ? { usage } : {}),
        ...(firstTokenMs !== undefined ? { firstTokenMs } : {}),
        at: clock.now(), ...modelFields(),
      }, false);
      if (keepWatching) finishedRun = run;
    };

    try {
      for await (const chunk of deps.transport(request, run.controller.signal)) {
        if (run.settled || disposed) return;
        if (chunk.type !== 'error') {
          if (chunk.model !== undefined) chunkModel = chunk.model;
          if (chunk.fallback !== undefined) chunkFallback = chunk.fallback;
          if (chunk.contextSourceCount !== undefined) chunkContextSourceCount = chunk.contextSourceCount;
        }
        if (chunk.type === 'text') {
          if (!chunk.text) continue;
          if (decided) {
            deliver(chunk.text);
            continue;
          }
          buffer += chunk.text;
          const prefix = classifySkipPrefix(buffer);
          if (prefix === 'skip') return skip();
          if (prefix === 'text') flushBuffer();
        } else if (chunk.type === 'done') {
          return finishWithDone(chunk.usage, chunk.firstTokenMs);
        } else if (chunk.type === 'error') {
          if (chunk.error.code === 'aborted' && run.controller.signal.aborted) return endRun(run, null, false);
          return fail(chunk.error);
        }
      }
      if (!run.settled && !disposed) finishWithDone();
    } catch (error) {
      if (run.settled || disposed) return;
      fail(toProviderError(error));
    }
  };

  const startAnswer = (candidate: QuestionCandidate, settings: PublicSettings, transcript: Utterance[], options: StartOptions = {}) => {
    if (!settings.provider) return;
    dropPending();
    const run: AnswerRun = {
      id: `${idPrefix}-${nextId++}`, controller: new AbortController(), settled: false, shown: false,
      candidate: { ...candidate }, createdAt: clock.now(), ...(options.selfAnswer ? { selfAnswer: options.selfAnswer } : {}),
    };
    sources.set(run.id, { candidate: { ...candidate }, transcript });
    if (sources.size > MAX_RETRY_SOURCES) sources.delete(sources.keys().next().value!);
    // An automatic candidate may be a false positive: it waits until its reply is more than SKIP_MARKER.
    if (activeRun && !options.manual) pendingRun = run;
    else show(run);
    if (run.settled || disposed) return;

    const allowSelfTarget = options.manual || !settings.ignoreSelf;
    const compact = wantsCompactPrompt(settings.provider);
    const contextEnabled = settings.activeContext?.enabled === true;
    const priorUtterances = contextEnabled
      ? transcript
          .filter((u) => u.id !== candidate.utteranceId && u.text.trim())
          .slice(-2)
          .map((u) => u.text.trim())
          .join(' ')
          .slice(0, 1500)
      : '';
    const request: GenerateRequest = {
      messages: deps.buildPrompt({
        question: candidate, transcript, language: settings.language, answerLanguage: settings.answerLanguage,
        style: settings.style, meetingTopic: settings.meetingTopic,
        ...withLocalUserName(deps.getLocalUserName?.()),
        ...(compact ? { compact: true } : {}),
        ...(allowSelfTarget ? { allowSelfTarget: true } : {}),
      }),
      model: settings.provider.model,
      // Resolved exactly like the prompt does, for providers that declare the output language.
      answerLanguage: settings.answerLanguage === 'auto'
        ? detectAnswerLanguage(candidate, transcript, settings.language)
        : settings.answerLanguage,
      maxTokens: ANSWER_MAX_TOKENS[settings.style],
      ...(contextEnabled
        ? {
            contextQuery: {
              path: 'answer' as const,
              ...(!options.manual ? { automatic: true } : {}),
              utteranceId: candidate.utteranceId,
              primary: candidate.question.slice(0, 1500),
              ...(priorUtterances ? { secondary: priorUtterances } : {}),
              ...(settings.meetingTopic.trim() ? { topic: settings.meetingTopic.trim().slice(0, 300) } : {}),
              ...(compact ? { compact: true } : {}),
              ...(allowSelfTarget ? { allowSelfTarget: true } : {}),
            },
          }
        : {}),
    };
    void consumeStream(run, request);
  };

  const rememberSentence = (id: string, sentence: CaptionSentence, index: number) => {
    const key = sentenceKey(sentence.text);
    if (!key) return;
    let record = answered.get(id);
    if (!record) {
      record = { sentences: new Set(), drafts: new Map() };
      answered.set(id, record);
      if (answered.size > MAX_ANSWERED_IDS) answered.delete(answered.keys().next().value!);
    }
    record.sentences.add(key);
    if (!sentence.punctuated) record.drafts.set(index, key);
  };

  const autoAnswer = (utterance: Utterance, sentences: CaptionSentence[], shouldDetect: (index: number) => boolean) => {
    const settings = deps.getSettings();
    if (!settings.autoAnswer || !settings.provider || (settings.ignoreSelf && utterance.isSelf)) return;
    // Without a boundary there is no new sentence to distinguish from an earlier answer.
    if (sentences.length === 1 && !sentences[0]!.punctuated && answered.has(utterance.id)) return;

    const transcript = getRecentTranscript(settings.contextWindowMs, utterance);
    const candidates: QuestionCandidate[] = [];
    let earlyQuestion: EarlyQuestion | undefined;
    for (const [index, sentence] of sentences.entries()) {
      if (!shouldDetect(index)) continue;
      const record = answered.get(utterance.id);
      const key = sentenceKey(sentence.text);
      const draft = record?.drafts.get(index);
      if (!key || record?.sentences.has(key) || (draft && isDraftRevision(key, draft))) continue;
      const previous = sentences[index - 1];
      if (previous && isClearSelfAnswer(previous.text, sentence.text, utterance.final || sentence.punctuated)) continue;
      const candidate = deps.detector.detect(
        { ...utterance, text: sentence.text, final: utterance.final || sentence.complete },
        transcript,
      );
      if (!candidate || candidate.confidence < MIN_ANSWER_CONFIDENCE) continue;

      // Let the detector see an immediate self-answer, while keeping the question slice as the target.
      const following = sentences[index + 1];
      if (sentence.text.includes('?') && following && !following.text.includes('?')) {
        if (isClearSelfAnswer(sentence.text, following.text, utterance.final || following.punctuated)) continue;
        if (answersItself(utterance, sentence, following, transcript)) continue;
      }
      rememberSentence(utterance.id, sentence, index);
      candidates.push(candidate);
      if (!utterance.final && sentence.text.includes('?') && selfAnswerWindowMs > 0) {
        earlyQuestion = {
          utteranceId: utterance.id, speaker: utterance.speaker, isSelf: utterance.isSelf, sentence, index,
          deadline: clock.now() + selfAnswerWindowMs, canContinueAfterPause: !following,
        };
      }
    }
    const first = candidates[0];
    if (!first) return;
    // Questions that qualify together share one answer. It replaces the answer on screen once its reply is real text.
    startAnswer({
      ...first,
      question: candidates.map(({ question }) => question).join(' '),
      confidence: Math.max(...candidates.map(({ confidence }) => confidence)),
      speculative: !utterance.final,
    }, settings, transcript, candidates.length === 1 && earlyQuestion ? { selfAnswer: earlyQuestion } : {});
  };

  const answerLatest = () => {
    if (disposed) return;
    const settings = deps.getSettings();
    if (!settings.provider) return;
    const transcript = getRecentTranscript(settings.contextWindowMs);
    // Someone else's phrase first; with nobody else speaking (a solo test call), the user's own.
    const latest = transcript.findLast(u => !u.isSelf && u.text.trim()) ?? latestRemote ??
      transcript.findLast(u => u.text.trim()) ?? latestSelf;
    if (!latest) return;
    splitCaption(latest.text).forEach((sentence, index) => rememberSentence(latest.id, sentence, index));
    startAnswer(
      { utteranceId: latest.id, question: latest.text.trim().replace(/\s+/g, ' '), speaker: latest.speaker, confidence: 1, speculative: !latest.final },
      settings,
      getRecentTranscript(settings.contextWindowMs, latest),
      { manual: true },
    );
  };

  const answerScreen = ({ image, text, destination }: ScreenCapture) => {
    if (disposed || !deps.buildScreenPrompt || (!image && !text)) return;
    const settings = deps.getSettings();
    if (!settings.provider) return;
    dropPending();
    const transcript = getRecentTranscript(settings.contextWindowMs);
    // The run has no caption target: the overlay shows a screen marker instead of a quoted phrase. It is
    // not kept for retry, since that would keep the image; the overlay retries with a new screenshot.
    const run: AnswerRun = {
      id: `${idPrefix}-${nextId++}`, controller: new AbortController(), settled: false, shown: false,
      candidate: { utteranceId: '', question: '', speaker: '', confidence: 1, speculative: false },
      createdAt: clock.now(), screen: true,
    };
    show(run);
    if (run.settled || disposed) return;
    const compact = wantsCompactPrompt(settings.provider);
    const input = {
      transcript, language: settings.language, answerLanguage: settings.answerLanguage,
      style: settings.style, meetingTopic: settings.meetingTopic,
      ...withLocalUserName(deps.getLocalUserName?.()),
      ...(compact ? { compact: true } : {}),
      ...(text ? { screenText: text } : {}),
      image: image !== undefined,
    };
    const contextEnabled = settings.activeContext?.enabled === true;
    const latestCaption = transcript.findLast((u) => !u.isSelf && u.text.trim())?.text.trim()
      ?? transcript.findLast((u) => u.text.trim())?.text.trim()
      ?? '';
    const screenPrimary = [text?.question?.trim(), latestCaption].filter(Boolean).join(' ').slice(0, 1500);
    const screenOptions = text?.options.map((o) => o.text.trim()).filter(Boolean).join(' ').slice(0, 1500) ?? '';
    void consumeStream(run, {
      messages: deps.buildScreenPrompt(input),
      model: settings.provider.model,
      answerLanguage: screenAnswerLanguage(input).language,
      maxTokens: ANSWER_MAX_TOKENS[settings.style],
      ...(destination ? { expectedDestination: destination } : {}),
      // With the text in the prompt, a model that turns out not to take images still answers from it.
      ...(image ? { images: [image], ...(text ? { imageOptional: true } : {}) } : {}),
      ...(contextEnabled && screenPrimary
        ? {
            contextQuery: {
              path: 'screen' as const,
              primary: screenPrimary,
              ...(screenOptions ? { secondary: screenOptions } : {}),
              ...(settings.meetingTopic.trim() ? { topic: settings.meetingTopic.trim().slice(0, 300) } : {}),
              ...(compact ? { compact: true } : {}),
            },
          }
        : {}),
    });
  };

  const clearSentenceCheck = () => {
    cancelSentenceCheck?.();
    cancelSentenceCheck = undefined;
  };

  const checkLiveSentences = () => {
    clearSentenceCheck();
    if (!live) return;
    const { utterance, sentences } = live;
    const now = clock.now();
    const due = new Set<number>();
    let nextCheck = Infinity;
    for (const [index, sentence] of sentences.entries()) {
      if (!sentence.complete || sentence.checked) continue;
      const remaining = sentence.since + sentenceStabilityMs - now;
      if (remaining <= 0) {
        sentence.checked = true;
        due.add(index);
      } else {
        nextCheck = Math.min(nextCheck, remaining);
      }
    }
    if (Number.isFinite(nextCheck)) cancelSentenceCheck = clock.timeout(checkLiveSentences, nextCheck);
    if (due.size) autoAnswer(utterance, sentences, (index) => due.has(index));
  };

  return {
    handleUtterance(utterance: Utterance) {
      if (disposed) return;
      if (utterance.text.trim()) {
        if (utterance.isSelf) latestSelf = { ...utterance };
        else latestRemote = { ...utterance };
      }
      const sentences = splitCaption(utterance.text);
      checkSelfAnswer(utterance, sentences);
      if (utterance.final) {
        if (live?.utterance.id === utterance.id) {
          clearSentenceCheck();
          live = undefined;
        }
        autoAnswer(utterance, sentences, () => true);
        return;
      }

      const previous = live?.utterance.id === utterance.id ? live : undefined;
      const now = clock.now();
      live = {
        utterance: { ...utterance },
        sentences: sentences.map((sentence, index) => {
          const last = previous?.sentences[index];
          return last?.text === sentence.text
            ? { ...sentence, since: last.since, checked: last.checked }
            : { ...sentence, since: now, checked: false };
        }),
      };
      checkLiveSentences();
      if (previous && utterance.text.length > previous.utterance.text.length &&
          utterance.updatedAt - utterance.startedAt >= runOnMs &&
          sentences.length === 1 && !sentences[0]!.punctuated) {
        autoAnswer(utterance, sentences, () => true);
      }
    },
    answerLatest,
    answerScreen,
    retry(answerId: string) {
      if (disposed) return;
      const source = sources.get(answerId);
      if (!source) return answerLatest();
      startAnswer(source.candidate, deps.getSettings(), source.transcript, { manual: true });
    },
    cancel: () => {
      if (disposed) return;
      dropPending();
      abortActive('user');
    },
    onAnswer(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      disposed = true;
      dropPending();
      abortActive(null);
      clearSentenceCheck();
      live = undefined;
      finishedRun = null;
      listeners.clear();
      answered.clear();
      sources.clear();
    },
  };
}

/** `PromptInput.localUserName` only when the name is known. */
function withLocalUserName(name: string | undefined): { localUserName?: string } {
  const trimmed = name?.trim();
  return trimmed ? { localUserName: trimmed } : {};
}

function toProviderError(error: unknown): ProviderError {
  if (error && typeof error === 'object') {
    const e = error as Partial<ProviderError>;
    if (typeof e.code === 'string' && e.code in ERROR_MESSAGES) {
      const code = e.code as ProviderErrorCode;
      return {
        code,
        message: ERROR_MESSAGES[code],
        ...(typeof e.reason === 'string' && Object.hasOwn(PROVIDER_ERROR_MESSAGES, e.reason) ? { reason: e.reason } : {}),
        ...(typeof e.retryAfterMs === 'number' ? { retryAfterMs: e.retryAfterMs } : {}),
      };
    }
    if (error instanceof Error && error.name === 'AbortError') {
      return { code: 'aborted', message: ERROR_MESSAGES.aborted };
    }
  }
  return { code: 'unknown', message: ERROR_MESSAGES.unknown };
}
