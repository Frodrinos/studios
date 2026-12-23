import type {
  AnswerEvent,
  AnswerOrchestrator,
  CaptionsStatus,
  MeetingAdapter,
  PublicSettings,
  Utterance,
} from '@/src/core/contracts';
import {
  createAnswerOrchestrator,
  createQuestionDetector,
  createUtteranceAssembler,
  type AnswerTransport,
} from '@/src/engine';
import type { PipelineTrace } from '@/src/meet/debug-trace';
import { buildAnswerPrompt, buildScreenPrompt } from '@/src/prompts';

/** One gated run of the caption pipeline: observer, assembler, detector and orchestrator. */
export interface PipelineSession {
  orchestrator: AnswerOrchestrator;
  /** Stops the caption observer and every answer, and drops the transcript. */
  stop(): void;
}

export interface PipelineSessionDeps {
  adapter: MeetingAdapter;
  transport: AnswerTransport;
  getSettings(): PublicSettings;
  tracer: PipelineTrace;
  onAnswer(event: AnswerEvent): void;
  onUtterance(utterance: Utterance): void;
  onCaptions(status: CaptionsStatus): void;
}

let nextSessionId = 1;

export function startPipelineSession(deps: PipelineSessionDeps): PipelineSession {
  const { adapter, tracer } = deps;
  const trace = tracer.log;
  // The background knows a caption by its id alone, for all tabs and calls together.
  const assembler = createUtteranceAssembler({ idPrefix: `utt-${crypto.randomUUID()}` });
  // The local user's name goes to the detector and the prompt only, never to traces.
  const localUserName = () => adapter.localUserName();
  const detector = createQuestionDetector({
    ignoreSelf: () => deps.getSettings().ignoreSelf,
    sensitivity: () => deps.getSettings().sensitivity,
    localUserName,
  });
  const orchestrator = createAnswerOrchestrator({
    detector: {
      detect(utterance, transcript) {
        const candidate = detector.detect(utterance, transcript);
        if (utterance.final || candidate) {
          trace('detector', {
            final: utterance.final, text: tracer.text(utterance.text),
            question: candidate ? tracer.text(candidate.question) : null, confidence: candidate?.confidence ?? null,
          });
        }
        return candidate;
      },
    },
    buildPrompt: buildAnswerPrompt,
    buildScreenPrompt,
    idPrefix: `s${nextSessionId++}-ans`,
    transport: deps.transport,
    getSettings: deps.getSettings,
    getTranscript: (windowMs) => assembler.transcript(windowMs),
    getLocalUserName: localUserName,
  });
  const unsubscribeAnswers = orchestrator.onAnswer(deps.onAnswer);
  const unsubscribeUtterances = assembler.onUtterance((utterance) => {
    deps.onUtterance(utterance);
    if (utterance.final) {
      trace('utterance', { speaker: tracer.name(utterance.speaker), isSelf: utterance.isSelf, text: tracer.text(utterance.text) });
    }
    orchestrator.handleUtterance(utterance);
  });
  const stopAdapter = adapter.start((event) => {
    if (event.type === 'status') trace('captions', event.status);
    else if (event.type === 'segment') {
      trace('segment', { speaker: tracer.name(event.segment.speaker), isSelf: event.segment.isSelf, text: tracer.text(event.segment.text) });
    }
    assembler.push(event);
    if (event.type === 'status') deps.onCaptions(event.status);
  });
  return {
    orchestrator,
    stop() {
      stopAdapter();
      unsubscribeUtterances();
      // The visible answer ends as cancelled in the overlay; nothing else of the session is kept.
      orchestrator.cancel();
      unsubscribeAnswers();
      orchestrator.dispose();
      assembler.dispose();
    },
  };
}

/** Logs each generation's start and its final chunk when the trace is on. */
export function traceTransport(transport: AnswerTransport, tracer: PipelineTrace): AnswerTransport {
  if (!tracer.enabled) return transport;
  return async function* (request, signal) {
    // Only counts: the trace never carries prompt text or image data.
    tracer.log('generate start', {
      model: request.model, messages: request.messages.length, ...(request.images ? { images: request.images.length } : {}),
    });
    for await (const chunk of transport(request, signal)) {
      if (chunk.type !== 'text') tracer.log('generate chunk', chunk);
      yield chunk;
    }
  };
}
