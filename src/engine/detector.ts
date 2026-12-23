import type { DetectorSensitivity, QuestionCandidate, QuestionDetector, Utterance } from '@/src/core/contracts';
import * as W from './detector-words';

/** Candidates at or above this confidence are answered automatically. */
export const MIN_ANSWER_CONFIDENCE = 0.5;

export interface QuestionDetectorOptions {
  /** Ignore utterances spoken by the local user (`utterance.isSelf`). Default `true`. */
  ignoreSelf?: boolean | (() => boolean);
  /**
   * `balanced` (default): the rules decide. `max`: additionally forward every final utterance with at
   * least three content words that is not a pure tech check or greeting; the model's `[SKIP]` decides.
   */
  sensitivity?: DetectorSensitivity | (() => DetectorSensitivity);
  /**
   * The local user's display name when the meeting page shows it. A substantive utterance that addresses
   * the user by first name is forwarded even without other cues. Read on every call; never logged.
   */
  localUserName?: () => string | undefined;
}

const WORD_RE = /[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu;
const MAX_SHORT_SKIP_WORDS = 8;
const MAX_MODE_MIN_CONTENT_WORDS = 3;
const MAX_ELLIPTICAL_WORDS = 7;
const FUZZY_MIN_LENGTH = 5;
/** Verb cues differ from real words by one inserted letter ("навіть" / "назвіть"): substitutions only. */
const FUZZY_VERB_MIN_LENGTH = 6;
const LOGISTICS_QUESTION_CONFIDENCE = 0.45;
const RHETORICAL_PENALTY = 0.35;
/** A question the speaker answers in the same turn stays below the answer threshold. */
const SELF_ANSWERED_CONFIDENCE = 0.4;
const ADDRESSED_CONFIDENCE = 0.65;
/** A weak cue is dropped when a logistics word is this close to it (in tokens). */
const LOGISTICS_DISTANCE = 3;
/** "кушает или спит": at most this many content words after a final "или". */
const MAX_ALTERNATIVE_TAIL = 4;
/** "…где подвох": an interrogative with at most this many content words after it, at the end. */
const MAX_END_QUESTION_TAIL = 2;
/** A narrated or embedded interrogative needs a clause after it ("я записал, где начинается разгон"). */
const MIN_EMBEDDED_TAIL = 2;
const MODAL_WINDOW = 3;

const STRONG_LIST = [...W.STRONG_INTERROGATIVES];
const IMPERATIVE_LIST = [...W.IMPERATIVE_VERBS];
const OPENER_LIST = [...W.QUESTION_OPENERS];
const DAVAI = new Set(['давай', 'давайте'].map(W.foldWord));
const WHO = new Set(['кто', 'хто', 'who'].map(W.foldWord));
const OR = W.foldWord('или');
const UK_OR = W.foldWord('чи');
const DA = W.foldWord('да');
const FROM = W.foldWord('от');
const THAT_UK = new Set(['що', 'шо'].map(W.foldWord));
const BECAUSE_UK = W.foldWord('тому');
const CORRELATIVE_LINKS = new Set(['и', 'і', 'й', 'же'].map(W.foldWord));
const POSSESSIVE_PREPOSITIONS = new Set(['у', 'в'].map(W.foldWord));
const AND_BUT = new Set(['а', 'и', 'і', 'й'].map(W.foldWord));

interface Token {
  norm: string;
  fold: string;
  /** Filler or stuttered repeat: not a content word. */
  filler: boolean;
  /** Content words since the clause start (sentence punctuation, comma, dash or clause link). */
  head: number;
  /** Same, but a comma does not start a clause (subordinate "…, что он"). */
  qHead: number;
  /** The clause started at the utterance start or after sentence punctuation, not after a mid link. */
  qHeadStrong: boolean;
  /** Index of the sentence (split at `.!?;:`). */
  sentence: number;
}

interface Cues {
  tokens: Token[];
  contentCount: number;
  strong: boolean;
  contextual: boolean;
  imperative: boolean;
  weak: number | null;
  yesNo: boolean;
  logistics: boolean;
  /** A `?` that is not only a trailing agreement tag ("…, договорились?"). */
  questionMark: boolean;
  /** The speaker answers their own question in the same turn. */
  selfAnswered: boolean;
  /** A short who / when question about the meeting itself ("Кто ещё не поставил плюс в чате?"). */
  logisticsQuestion: boolean;
}

/**
 * High-recall local rule-based detector for RU / UK / EN questions and imperative tasks.
 * Robust to caption noise: no punctuation, fillers, stutters, RU / UK spelling mix and one-letter
 * slips in longer cue words. Discourse frames tell questions from statements that merely contain an
 * interrogative ("вот как это работает", "я записал, где…") and from questions the speaker answers
 * at once. Rhetorical cues lower confidence so the model (`[SKIP]`) makes the final call.
 */
export function createQuestionDetector(options: QuestionDetectorOptions = {}): QuestionDetector {
  const ignoreSelf = () => (typeof options.ignoreSelf === 'function' ? options.ignoreSelf() : (options.ignoreSelf ?? true));
  const sensitivity = () =>
    typeof options.sensitivity === 'function' ? options.sensitivity() : (options.sensitivity ?? 'balanced');

  return {
    detect(utterance: Utterance, transcript: Utterance[]): QuestionCandidate | null {
      if (ignoreSelf() && utterance.isSelf) return null;
      const raw = utterance.text.trim().replace(/\s+/g, ' ');
      if (!raw) return null;

      if (!/[?？]/.test(raw) && isReportedStatement(raw.toLowerCase())) return null;
      const normalized = W.normalizeForDetector(raw);
      const cues = analyze(normalized);
      if (cues.tokens.length === 0) return null;

      let confidence = scoreQuestion(normalized, cues, transcript.some((u) => u.id !== utterance.id));
      const substantive = cues.contentCount >= MAX_MODE_MIN_CONTENT_WORDS && !isPureSmallTalk(normalized, cues) &&
        !cues.selfAnswered && !cues.logisticsQuestion;
      if (
        !utterance.isSelf && substantive && !cues.logistics && (confidence ?? 0) < ADDRESSED_CONFIDENCE &&
        addressesName(cues.tokens, options.localUserName?.())
      ) {
        confidence = ADDRESSED_CONFIDENCE;
      }
      // A sentence of a caption that is still growing waits for the end of the turn before max mode forwards it.
      if (
        sensitivity() === 'max' && utterance.final && !utterance.isSelf && (confidence ?? 0) < MIN_ANSWER_CONFIDENCE &&
        substantive && !transcript.some((u) => u.id === utterance.id && !u.final)
      ) {
        confidence = MIN_ANSWER_CONFIDENCE;
      }
      if (confidence === null) return null;
      return { utteranceId: utterance.id, question: raw, speaker: utterance.speaker, confidence, speculative: !utterance.final };
    },
  };
}

/** A declarative main clause around an embedded question. Check punctuation
 * before normalization, and leave explicitly marked questions alone. */
function isReportedStatement(raw: string): boolean {
  // Captions often drop the question mark, so anything said after the statement may be a real question.
  if (/[.!;…]\s+\S|, (?:so|but|now|then|но|а|поэтому|тогда|теперь|але|та|тому|тоді|тепер|тож) /u.test(raw)) return false;
  return /^(?:когда|коли|when) [^,.!]+, (?:я|мы|ми|они|вони|i|we|they) (?:покаж|расскаж|розкаж|начн|почн|буд|перейд|will |can )/u.test(raw)
    || /^(?:как|як|почему|чому|что|що|где|де) [^,.!]+, (?:мы|ми|я) (?:уже |вже )?(?:разобра|розібра|обсуди|обговор|рассмотр|розгляну|выясни)/u.test(raw)
    || /^how to .+ (?:is|was) (?:the |a |our )?(?:title|heading|name) of /u.test(raw)
    || /^(?:we|they|i|he|she) (?:asked|explained|discussed|examined) (?:why|how|where|when|what|whether) /u.test(raw)
    || /^(?:today |next )?(?:we|i) (?:will|shall) .+ (?:discussing|explaining|examining) (?:why|how|where|when|what|whether) /u.test(raw);
}

function scoreQuestion(normalized: string, cues: Cues, hasPriorContext: boolean): number | null {
  const { tokens, strong, contextual, imperative, weak, yesNo, logistics, questionMark } = cues;
  const hasContentCue = strong || contextual || imperative;
  const isShort = tokens.length <= MAX_SHORT_SKIP_WORDS;

  // Skip tech checks / small talk only on short utterances without substantive question/task cues.
  if (isShort) {
    if (!strong && !imperative && W.SHORT_TECH_CHECK_PATTERNS.some((re) => re.test(normalized))) return null;
    if (!strong && !imperative && W.SHORT_SMALL_TALK_PATTERNS.some((re) => re.test(normalized))) return null;
  }

  // "Правда?", "Ясно?" as a separate caption sentence: a confirmation tag, not a question.
  if (questionMark && tokens.every((t) => t.filler || W.TAG_WORDS.has(t.fold))) return null;

  const hasRhetorical = isRhetorical(normalized);

  let base: number | null = null;
  if (questionMark) {
    if (hasContentCue || yesNo || weak !== null) base = 0.95;
    else base = isShort && logistics ? LOGISTICS_QUESTION_CONFIDENCE : 0.85;
  } else if (strong) base = 0.82;
  else if (imperative) base = 0.78;
  else if (yesNo) base = 0.75;
  else if (contextual) base = tokens.some((t) => W.QUESTION_OPENERS.has(t.fold)) ? 0.8 : 0.72;
  else if (W.FOLLOW_UP_PATTERNS.some((re) => re.test(normalized))) base = hasPriorContext ? 0.75 : 0.7;
  else if (weak !== null) base = weak;
  else if (hasPriorContext && isEllipticalFollowUp(cues, normalized)) base = 0.6;
  else if (hasRhetorical) base = 0.65;

  if (base === null) return null;

  let confidence = base;
  if (hasRhetorical) confidence -= RHETORICAL_PENALTY;
  if (hasRhetorical && W.ENGLISH_RHETORICAL.test(normalized)) confidence = Math.min(confidence, SELF_ANSWERED_CONFIDENCE);
  if (cues.selfAnswered) confidence = Math.min(confidence, SELF_ANSWERED_CONFIDENCE);
  if (cues.logisticsQuestion) confidence = Math.min(confidence, LOGISTICS_QUESTION_CONFIDENCE);
  return Math.max(0.1, Math.min(1, Math.round(confidence * 100) / 100));
}

/** A rhetorical marker, unless a question or task of its own follows it ("разве это не решает…, поясните, какие…"). */
function isRhetorical(normalized: string): boolean {
  return W.RHETORICAL_PATTERNS.some((re) => {
    const match = re.exec(normalized);
    if (!match) return false;
    const rest = tokenize(normalized.slice(match.index + match[0].length));
    return !rest.some((t, i) => W.IMPERATIVE_VERBS.has(t.fold) || (W.STRONG_INTERROGATIVES.has(t.fold) && !embeddedAt(rest, i)));
  });
}

function analyze(normalized: string): Cues {
  // "…на почту, договорились?": the `?` belongs to the agreement tag, not to the statement.
  const text = normalized.replace(W.AGREEMENT_TAG_RE, '.');
  const cleaned = W.NON_QUESTION_IDIOMS.reduce((s, re) => s.replace(re, ' '), text).replace(/\s+/g, ' ').trim();
  const tokens = tokenize(cleaned);
  const contentCount = tokens.filter((t) => !t.filler).length;
  const isShort = tokens.length <= MAX_SHORT_SKIP_WORDS;
  const techCheck = W.SHORT_TECH_CHECK_PATTERNS.some((re) => re.test(text));
  const logisticsAt = tokens.map((t) => W.LOGISTICS_WORDS.has(t.fold) || hasStem(t.fold, W.LOGISTICS_STEMS));
  const logistics = techCheck || logisticsAt.some(Boolean);
  const hasOpener = tokens.some((t) => W.QUESTION_OPENERS.has(t.fold) || nearMiss(t.fold, OPENER_LIST, true));

  let strong = false;
  let contextual = false;
  let curated = false;
  // [score, token index]; -1 when the cue is not tied to one token.
  const weakCues: Array<[number, number]> = [];
  for (let i = 0; i < tokens.length; i++) {
    if (strongAt(tokens, i) && !embeddedAt(tokens, i)) strong = true;
    const ctx = contextualAt(tokens, i, hasOpener, contentCount);
    if (ctx === 'classic') contextual = true;
    else if (ctx === 'extended') weakCues.push([0.68, i]);
    const imp = imperativeAt(tokens, i);
    if (imp === 'curated') curated = true;
    else if (imp === 'morph') weakCues.push([0.72, i]);
    else if (imp === 'lets') weakCues.push([0.62, i]);
    const modal = modalAt(tokens, i);
    if (modal === 'request') weakCues.push([0.75, i]);
    else if (modal === 'need') weakCues.push([0.6, i]);
    if (addressAt(tokens, i)) weakCues.push([0.6, i]);
    if (experienceAt(tokens, i)) weakCues.push([0.7, i]);
  }
  if (W.ADDRESS_QUESTION_PATTERNS.some((re) => re.test(cleaned))) weakCues.push([0.6, -1]);
  if (asksForDecision(tokens)) weakCues.push([0.72, -1]);
  if (asksIfAlso(tokens)) weakCues.push([0.62, -1]);
  const or = alternativeAt(tokens);
  if (or >= 0) weakCues.push([0.7, or]);
  if (W.MID_FOLLOW_UP_RE.test(cleaned)) weakCues.push([0.62, -1]);

  // Logistics near a weak cue drops it ("подвиньте камеру"); far away it is content ("до записи на диск").
  const nearLogistics = (index: number) =>
    techCheck || (isShort && logistics) || index < 0
      ? logistics
      : logisticsAt.some((hit, j) => hit && Math.abs(j - index) <= LOGISTICS_DISTANCE);
  const weak = weakCues.filter(([, index]) => !nearLogistics(index)).map(([score]) => score);
  const imperative =
    W.IMPERATIVE_PHRASE_PATTERNS.some((re) => re.test(normalized)) || (curated && !(isShort && logistics));
  return {
    tokens,
    contentCount,
    strong,
    contextual,
    imperative,
    weak: weak.length > 0 ? Math.max(...weak) : null,
    yesNo: tokens.some(englishInversionAt) || W.YES_NO_PATTERNS.some((re) => re.test(cleaned)),
    logistics,
    questionMark: text.includes('?'),
    selfAnswered: isSelfAnswered(text),
    logisticsQuestion: isShort && logistics && !imperative && tokens.some((t, i) =>
      W.WHO_WHEN.has(t.fold) || (W.HOW_MANY.has(t.fold) && W.TIME_PREPOSITIONS.has(tokens[i - 1]?.fold ?? ''))),
  };
}

/** English questions invert the subject and auxiliary, even without punctuation in live captions. */
function englishInversionAt(token: Token, i: number, tokens: Token[]): boolean {
  if (!W.ENGLISH_AUXILIARIES.has(token.fold)) return false;
  const subject = tokens[i + 1];
  if (!subject || subject.sentence !== token.sentence) return false;
  // A name can precede a direct request without a comma ("Sam could you …").
  if (token.head !== 0) return token.head === 1 && subject.norm === 'you' && /^(?:can|could|would|will)$/.test(token.norm);
  if (W.ENGLISH_SUBJECTS.has(subject.fold)) return true;
  // Noun subjects need a predicate. Exclude common imperative and fragment openings.
  if (!/^[a-z]/.test(subject.norm) || /^(?:not|be|been|being|just|please)$/.test(subject.norm)) return false;
  if (token.norm === 'have' && /^(?:a|an|some)$/.test(subject.norm)) return false;
  const predicate = tokens[i + 2];
  if (!predicate || predicate.sentence !== token.sentence) return false;
  const hasDeterminer = W.ENGLISH_DETERMINERS.has(subject.fold);
  // Month ("May sales increased") and proper name ("Will Smith joined") are statements with bare nouns.
  if (!hasDeterminer && W.ENGLISH_AMBIGUOUS_AUX.has(token.fold)) return false;
  // Modal and do-support inversions govern a base verb, never a finite past-tense predicate ("Can opener broke").
  if (!hasDeterminer && W.ENGLISH_MODAL_OR_DO.has(token.fold) && isEnglishPastVerb(predicate.norm, predicate.fold)) {
    return false;
  }
  return true;
}

function isEnglishPastVerb(norm: string, fold: string): boolean {
  if (W.ENGLISH_IRREGULAR_PAST.has(fold)) return true;
  return norm.length >= 4 && norm.endsWith('ed') && !W.ENGLISH_BASE_ED_VERBS.has(fold);
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let head = 0;
  let qHead = 0;
  let qHeadStrong = true;
  let sentence = 0;
  let end = 0;
  for (const match of text.matchAll(WORD_RE)) {
    const gap = text.slice(end, match.index);
    end = match.index + match[0].length;
    const prev = tokens.at(-1);
    if (/[.!?;:]/.test(gap)) {
      head = qHead = 0;
      qHeadStrong = true;
      if (prev) sentence++;
    } else if (/[,—–]/.test(gap)) {
      head = 0;
    }
    if (prev && W.CLAUSE_LINKS.has(prev.fold)) {
      if (qHead > 0) qHeadStrong = false;
      head = qHead = 0;
    }
    const fold = W.foldWord(match[0]);
    const filler = W.FILLERS.has(fold) || prev?.fold === fold;
    tokens.push({ norm: match[0], fold, filler, head, qHead, qHeadStrong, sentence });
    if (!filler && !W.CLAUSE_LINKS.has(fold) && !W.QUESTION_OPENERS.has(fold)) {
      head++;
      qHead++;
    }
  }
  return tokens;
}

function nextContent(tokens: Token[], i: number): Token | undefined {
  for (let j = i + 1; j < tokens.length; j++) if (!tokens[j]!.filler) return tokens[j];
  return undefined;
}

function previousContent(tokens: Token[], i: number): Token | undefined {
  for (let j = i - 1; j >= 0; j--) if (!tokens[j]!.filler) return tokens[j];
  return undefined;
}

/** Content words after `i` up to the end of its sentence (fillers and clause links excluded). */
function contentAfter(tokens: Token[], i: number): number {
  let count = 0;
  for (let j = i + 1; j < tokens.length && tokens[j]!.sentence === tokens[i]!.sentence; j++) {
    if (!tokens[j]!.filler && !W.CLAUSE_LINKS.has(tokens[j]!.fold)) count++;
  }
  return count;
}

/** "ачто" → "а" + "что": ASR merged a leading conjunction into the interrogative. */
function mergedInto(fold: string, set: ReadonlySet<string>): boolean {
  return ['а', 'и', 'ну'].some((p) => fold.length >= p.length + 3 && fold.startsWith(p) && set.has(fold.slice(p.length)));
}

function strongAt(tokens: Token[], i: number): boolean {
  const { fold } = tokens[i]!;
  const next = tokens[i + 1]?.fold;
  if (next !== undefined && W.INDEFINITE_PARTICLES.has(next)) return false;
  // "проще, чем кажется": "than" after a comparative.
  if (W.THAN.has(fold) && W.COMPARATIVE_RE.test(previousContent(tokens, i)?.norm ?? '')) return false;
  if (W.STRONG_INTERROGATIVES.has(fold) || mergedInto(fold, W.STRONG_INTERROGATIVES)) return true;
  // ASR split one word in two: "по чему", "от куда", "на віщо".
  if (next !== undefined && W.STRONG_INTERROGATIVES.has(fold + next)) {
    const after = tokens[i + 2]?.fold;
    return after === undefined || !W.INDEFINITE_PARTICLES.has(after);
  }
  return nearMiss(fold, STRONG_LIST);
}

function isInterrogative(tokens: Token[], i: number): boolean {
  const { fold } = tokens[i]!;
  return strongAt(tokens, i) || W.CONTEXTUAL_INTERROGATIVES.has(fold) || mergedInto(fold, W.CONTEXTUAL_INTERROGATIVES);
}

/**
 * An interrogative inside a statement: after a presentative ("вот как это работает"), a correlative
 * ("про то, почему", "тому, кто"), in a narrated clause ("я записал, где начинается разгон") or in a
 * free relative closed by a correlative ("кто платит, тот и выбирает").
 */
function embeddedAt(tokens: Token[], i: number): boolean {
  const prev = tokens[i - 1];
  const { fold } = tokens[i]!;
  if (W.ENGLISH_WH.has(fold)) {
    // Relative and reported clauses ("we know why", "this is where", "we know what is going on") are embedded.
    // Only allow a single vocative name before a direct inverted WH-question ("Chris what do you think").
    const next = tokens[i + 1]?.norm ?? '';
    if (tokens[i]!.head > 0) {
      const prevFold = tokens[i - 1]?.fold ?? '';
      const vocativeDirect = tokens[i]!.head === 1 &&
        !W.ENGLISH_EMBEDDING_HEADS.has(prevFold) &&
        !W.ENGLISH_SUBJECTS.has(prevFold) &&
        (W.QUESTION_AUXILIARIES.has(next) || /^(?:has|have|had)$/.test(next));
      if (!vocativeDirect) return true;
    }
    if ((fold === 'when' || fold === 'what') && /^(?:i|we|you|they|he|she|it)$/.test(next)) return true;
  }
  if (prev) {
    if (W.PRESENTATIVES.has(prev.fold) || (prev.fold === FROM && W.UK_PRESENTATIVE_TARGETS.has(fold))) return true;
    if (W.CORRELATIVES.has(prev.fold)) return true;
    if (W.CORRELATIVE_NOMINATIVES.has(prev.fold) && W.QUESTION_PREPOSITIONS.has(tokens[i - 2]?.fold ?? '')) return true;
  }
  if (WHO.has(fold)) {
    for (let j = i + 2; j < tokens.length - 1 && tokens[j]!.sentence === tokens[i]!.sentence; j++) {
      if (W.CORRELATIVE_ANSWERS.has(tokens[j]!.fold) && CORRELATIVE_LINKS.has(tokens[j + 1]!.fold)) return true;
    }
  }
  return narratedAt(tokens, i);
}

/**
 * The clause opens with a first-person subject or verb and a verb comes before the interrogative,
 * with no negation or asking frame: the speaker reports, they do not ask ("мы уже установили, откуда…").
 */
function narratedAt(tokens: Token[], i: number): boolean {
  let s = i;
  while (s > 0 && tokens[s]!.qHead > 0) s--;
  while (s < i && (tokens[s]!.filler || W.CLAUSE_LINKS.has(tokens[s]!.fold))) s++;
  if (s >= i || contentAfter(tokens, i) < MIN_EMBEDDED_TAIL) return false;
  const start = tokens[s]!;
  const startVerb = start.norm.length >= 4 && W.FIRST_SINGULAR_RE.test(start.norm);
  if (!startVerb && !W.FIRST_PERSON_FRAMES.has(start.fold)) return false;
  let verb = startVerb;
  for (let j = s; j < i; j++) {
    const t = tokens[j]!;
    if (W.NEGATIONS.has(t.fold) || hasStem(t.fold, W.QUESTION_FRAME_STEMS)) return false;
    if (j > s && !t.filler && isVerbLike(t)) verb = true;
  }
  return verb;
}

function isVerbLike(token: Token): boolean {
  const { norm } = token;
  if (W.PREDICATIVES.has(token.fold)) return true;
  return norm.length >= 4 && (
    W.PAST_VERB_RE.test(norm) || W.FIRST_SINGULAR_RE.test(norm) || W.FINITE_VERB_RE.test(norm) || isInfinitive(token)
  );
}

/** Classic: a contextual interrogative in question position. Extended: weaker question-like contexts. */
function contextualAt(tokens: Token[], i: number, hasOpener: boolean, contentCount: number): 'classic' | 'extended' | null {
  const token = tokens[i]!;
  const { fold } = token;
  if (!W.CONTEXTUAL_INTERROGATIVES.has(fold) && !mergedInto(fold, W.CONTEXTUAL_INTERROGATIVES)) return null;
  const next1 = nextContent(tokens, i);
  if (next1 && W.INDEFINITE_PARTICLES.has(next1.fold)) return null;
  if (embeddedAt(tokens, i)) return null;
  // "этот как его бейдж": a hesitation filler, unless a verb follows ("как его развесить").
  if (W.HOW_WORDS.has(fold) && next1 && W.OBJECT_PRONOUNS.has(next1.fold)) {
    const after1 = nextContent(tokens, tokens.indexOf(next1));
    const after2 = after1 && nextContent(tokens, tokens.indexOf(after1));
    if (![after1, after2].some((t) => t !== undefined && isVerbLike(t))) return null;
  }

  if (conditionalVerbAfter(tokens, i)) return 'classic';

  const conjunctionLike = W.CONJUNCTION_LIKE.has(fold);
  // "когда будешь уходить, выключи запись": a temporal clause before an instruction.
  if (conjunctionLike && tokens.slice(i + 1).some(isImperativeLike)) return null;
  if (hasOpener || (token.qHeadStrong ? token.qHead <= 1 : token.qHead === 0 && !conjunctionLike)) return 'classic';
  const prev = tokens[i - 1]?.fold ?? '';
  if (
    (W.QUESTION_PREPOSITIONS.has(prev) && token.qHead <= 2) ||
    W.FILLERS.has(prev) || W.CLAUSE_LINKS.has(prev) || W.QUESTION_OPENERS.has(prev)
  ) {
    return 'classic';
  }
  // "с чего ваш первый шаг", "за счёт чего там цвет меняется", "чого клацає": an oblique interrogative
  // after a preposition or right before its verb.
  if (
    W.OBLIQUE_INTERROGATIVES.has(fold) &&
    (W.QUESTION_PREPOSITIONS.has(prev) ||
      (W.COMPOUND_PREPOSITION_HEADS.has(prev) && W.QUESTION_PREPOSITIONS.has(tokens[i - 2]?.fold ?? '')) ||
      (next1 !== undefined && (W.NEGATIONS.has(next1.fold) || (next1.norm.length >= 4 && W.FINITE_VERB_RE.test(next1.norm)))))
  ) {
    return 'classic';
  }
  const next2 = next1 && nextContent(tokens, tokens.indexOf(next1));
  if (
    (next1 && (W.QUESTION_AUXILIARIES.has(next1.fold) || (W.HOW_WORDS.has(fold) && W.QUESTION_PREPOSITIONS.has(next1.fold)))) ||
    (next2 && W.QUESTION_AUXILIARIES.has(next2.fold))
  ) {
    return 'classic';
  }

  if (conjunctionLike) return null;
  const prevContent = previousContent(tokens, i);
  const governed = prevContent !== undefined && isVerbLike(prevContent);
  if (!governed && framedAsQuestion(tokens, i)) return 'classic';
  // "як її показати", "что делать": an interrogative governing an infinitive.
  if (next1 && (isInfinitive(next1) || (W.PRONOUNS.has(next1.fold) && next2 && isInfinitive(next2)))) return 'classic';
  if (next1 && !WHO.has(fold) && W.PRONOUNS.has(next1.fold)) return 'extended';
  if (next1 && token.qHead <= 3 && W.FINITE_VERB_RE.test(next1.norm)) return 'extended';
  if (!next1 && contentCount <= 6) return 'extended'; // "а с этим что"
  // "…хоть я переставил скобки, где подвох": a short interrogative clause at the end, not governed by a verb.
  if (!governed && contentAfter(tokens, i) <= MAX_END_QUESTION_TAIL) return 'extended';
  return null;
}

/** "Интересно, кто предложит…", "если убрать сцену, чему тогда…": a frame that makes the interrogative a question. */
function framedAsQuestion(tokens: Token[], i: number): boolean {
  let conditional = false;
  for (let j = i - 1; j >= 0 && tokens[j]!.sentence === tokens[i]!.sentence; j--) {
    const { fold } = tokens[j]!;
    if (W.WONDER_WORDS.has(fold)) return true;
    if (W.CONDITIONALS.has(fold) && j < i - 1) conditional = true;
  }
  return conditional;
}

function isImperativeLike(token: Token): boolean {
  const { fold, norm } = token;
  if (W.IMPERATIVE_VERBS.has(fold)) return true;
  if (norm.length < 5 || W.NON_TASK_IMPERATIVES.has(fold)) return false;
  return W.PLURAL_IMPERATIVE_RE.test(norm) || (hasStem(fold, W.LOGISTICS_VERB_STEMS) && /(?:[^ш]ь|и|й|те)$/u.test(norm));
}

function imperativeAt(tokens: Token[], i: number): 'curated' | 'morph' | 'lets' | null {
  const token = tokens[i]!;
  const { fold, norm } = token;
  // English infinitives and imperatives share a form. Avoid "we will explain" and "to calculate".
  if (/^[a-z]/.test(norm) && token.head > 0 && tokens[i - 1]?.norm !== 'please') return null;
  if (W.IMPERATIVE_VERBS.has(fold) || nearMiss(fold, IMPERATIVE_LIST, true)) return 'curated';
  if (DAVAI.has(fold)) {
    const next = nextContent(tokens, i);
    const verb = next && !W.PRONOUNS.has(next.fold) && (W.FIRST_PLURAL_RE.test(next.norm) || isInfinitive(next));
    return verb && !hasStem(next.fold, W.LOGISTICS_VERB_STEMS) ? 'lets' : null;
  }
  if (norm.length < 5 || W.NON_TASK_IMPERATIVES.has(fold) || W.IMPERATIVE_LOOKALIKES.has(fold)) return null;
  if (hasStem(fold, W.LOGISTICS_VERB_STEMS)) return null;
  // "на сайте", "вы говорите": a noun after a preposition or an indicative after "вы".
  const prev = previousContent(tokens, i);
  if (prev && (W.QUESTION_PREPOSITIONS.has(prev.fold) || prev.fold === 'ви')) return null;
  if (W.PLURAL_IMPERATIVE_RE.test(norm)) return 'morph';
  if (token.head > 1) return null;
  if (norm.length >= 6 && W.UK_CONSONANT_IMPERATIVE_RE.test(norm)) return 'morph';
  if (W.SINGULAR_IMPERATIVE_RE.test(norm)) return 'morph';
  if (W.VERB_PREFIX_RE.test(norm) && W.PREFIXED_SINGULAR_IMPERATIVE_RE.test(norm)) return 'morph';
  if (W.LETS_IMPERATIVE_RE.test(norm)) return 'lets';
  return null;
}

/** "можете объяснить", "можеш на одному замовленні прогнати": a modal with an infinitive a few words later. */
function modalAt(tokens: Token[], i: number): 'request' | 'need' | null {
  const { fold } = tokens[i]!;
  const request = W.REQUEST_MODALS.has(fold);
  if (!request && !W.NEED_MODALS.has(fold)) return null;
  let infinitive: Token | undefined;
  for (let j = i + 1, seen = 0; j < tokens.length && seen <= MODAL_WINDOW; j++) {
    const t = tokens[j]!;
    if (t.filler || W.MODAL_GAP_WORDS.has(t.fold)) continue;
    if (seen > 0 && t.head === 0) break;
    if (isInfinitive(t)) infinitive = t;
    if (infinitive || isVerbLike(t)) break;
    seen++;
  }
  if (!infinitive || hasStem(infinitive.fold, W.LOGISTICS_VERB_STEMS)) return null;
  if (request) return 'request';
  return W.DISCOURSE_INFINITIVES.has(infinitive.fold) ? null : 'need';
}

/** "як розподілили б обов'язки", "какую протестили бы первой": a past verb and a conditional particle right after. */
function conditionalVerbAfter(tokens: Token[], i: number): boolean {
  for (let j = i + 1, seen = 0; j < tokens.length - 1 && seen < 2 && tokens[j]!.sentence === tokens[i]!.sentence; j++) {
    const t = tokens[j]!;
    if (t.filler) continue;
    if (t.norm.length >= 4 && W.PAST_VERB_RE.test(t.norm) && W.CONDITIONAL_PARTICLES.has(tokens[j + 1]!.fold)) {
      return !W.SPEECH_VERB_RE.test(t.norm);
    }
    seen++;
  }
  return false;
}

/**
 * "Бывало у вас такое…", "Вам траплялося скасовувати…", "За выпуск в одиночку доводилось отвечать": the
 * listener's experience, asked with a second-person word or a bare infinitive. "Мне доводилось" narrates.
 */
function experienceAt(tokens: Token[], i: number): boolean {
  const token = tokens[i]!;
  if (!W.EXPERIENCE_VERBS.has(token.fold)) return false;
  const sentence = tokens.filter((t) => t.sentence === token.sentence);
  if (sentence.some((t) => W.FIRST_PERSON_MARKERS.has(t.fold) || W.FIRST_PERSON_FRAMES.has(t.fold))) return false;
  if (sentence.some((t) => W.SECOND_PERSON_MARKERS.has(t.fold))) return true;
  const next = nextContent(tokens, i);
  return W.EXPERIENCE_INFINITIVE_VERBS.has(token.fold) && next?.sentence === token.sentence && isInfinitive(next);
}

/**
 * "Допустим, автор запретил менять термин. Ваш следующий шаг", "…а измерения ещё сырые, ваши действия": the
 * utterance ends with the listener's decision, as a phrase of its own ("спасибо за ваш ответ" and "мы учли
 * ваши действия" are statements).
 */
function asksForDecision(tokens: Token[]): boolean {
  const content = tokens.filter((t) => !t.filler);
  const last = content.length - 1;
  if (last < 1 || !W.DECISION_NOUNS.has(content[last]!.fold)) return false;
  const at = [last - 1, last - 2].find((j) => j >= 0 && W.SECOND_PERSON_POSSESSIVES.has(content[j]!.fold));
  if (at === undefined) return false;
  const sentence = content.filter((t) => t.sentence === content[at]!.sentence);
  if (sentence.some((t) => W.FIRST_PERSON_MARKERS.has(t.fold) || W.FIRST_PERSON_FRAMES.has(t.fold))) return false;
  const before = content[at - 1];
  return !before || content[at]!.head === 0 || (!W.QUESTION_PREPOSITIONS.has(before.fold) && !isVerbLike(before));
}

/**
 * "А оборот листа тоже входит в эту нумерацию", "Женю, а для притоки теж беремо середнє": a clause that opens
 * with "а / и" (after a name, if any) and asks whether the same holds, with a verb and no first-person speaker.
 */
function asksIfAlso(tokens: Token[]): boolean {
  const start = tokens[0] && W.isNameForm(tokens[0].norm) && tokens.length > 1 ? 1 : 0;
  const opener = tokens[start];
  if (!opener || !AND_BUT.has(opener.fold)) return false;
  const clause = tokens.slice(start + 1).filter((t) => t.sentence === opener.sentence);
  if (clause.filter((t) => !t.filler).length > 9) return false;
  const also = clause.findIndex((t) => W.SAMENESS_RE.test(t.norm));
  if (also < 0) return false;
  if (clause.some((t) => W.FIRST_PERSON_MARKERS.has(t.fold) || W.FIRST_PERSON_FRAMES.has(t.fold))) return false;
  return clause.some((t, j) => j !== also && !t.filler && isVerbLike(t));
}

/**
 * "вы работали с докером", "вы в резюме указали…": a clause-initial second-person pronoun with its verb
 * right after it or a past verb after a short prepositional phrase; "а в тебе середнє теж попливло": a possessive
 * "у вас / в тебе" with a past verb or "тоже" a few words later.
 */
function addressAt(tokens: Token[], i: number): boolean {
  const token = tokens[i]!;
  if (token.head > 1) return false;
  const verbOk = (t: Token) => t.norm.length >= 4 && !W.NON_TASK_IMPERATIVES.has(t.fold) && !hasStem(t.fold, W.LOGISTICS_VERB_STEMS);
  if (W.SECOND_PERSON_PRONOUNS.has(token.fold)) {
    const next1 = nextContent(tokens, i);
    const next2 = next1 && nextContent(tokens, tokens.indexOf(next1));
    if ([next1, next2].some((t) => t !== undefined && verbOk(t) && W.SECOND_PERSON_VERB_RE.test(t.norm))) return true;
    if (!next1 || !next2 || !W.QUESTION_PREPOSITIONS.has(next1.fold)) return false;
    let t = next2;
    for (let seen = 0; seen < 2; seen++) {
      const after = nextContent(tokens, tokens.indexOf(t));
      if (!after || after.head === 0) return false;
      if (verbOk(after) && W.PAST_VERB_RE.test(after.norm)) return true;
      t = after;
    }
    return false;
  }
  if (!POSSESSIVE_PREPOSITIONS.has(token.fold) || !W.SECOND_PERSON_OBJECTS.has(tokens[i + 1]?.fold ?? '')) return false;
  let seen = 0;
  for (let j = i + 2; j < tokens.length && seen < MODAL_WINDOW; j++) {
    const t = tokens[j]!;
    if (t.filler) continue;
    if (t.head === 0) break;
    seen++;
    if (W.SAMENESS_RE.test(t.norm) || (verbOk(t) && W.PAST_VERB_RE.test(t.norm))) return true;
  }
  return false;
}

/**
 * Alternative questions: UK "чи" anywhere; RU "или" with a short tail ("он ядро кушает или спит",
 * "то же самое для отрицательных или"). Returns the token index, or -1.
 */
function alternativeAt(tokens: Token[]): number {
  const uk = tokens.findIndex((t) => t.fold === UK_OR);
  if (uk >= 0) return uk;
  for (let i = tokens.length - 1; i > 0; i--) {
    if (tokens[i]!.fold !== OR) continue;
    const before = tokens.slice(0, i).some((t) => t.sentence === tokens[i]!.sentence && !t.filler);
    return before && contentAfter(tokens, i) <= MAX_ALTERNATIVE_TAIL ? i : -1;
  }
  return -1;
}

function isInfinitive(token: Token): boolean {
  return token.norm.length >= 4 && W.INFINITIVE_RE.test(token.norm) && !/дцать$/u.test(token.norm) &&
    !W.INFINITIVE_LOOKALIKES.has(token.fold);
}

/**
 * A short fragment right after other speech: "а при пересадке в другом поясе", "даже вот тот крайний",
 * "тоді назад уже ніяк", or a "the same for …" check ("через один так само буде").
 */
function isEllipticalFollowUp({ tokens, contentCount, logistics }: Cues, normalized: string): boolean {
  if (logistics || contentCount > MAX_ELLIPTICAL_WORDS) return false;
  const content = tokens.filter((t) => !t.filler && !W.CLAUSE_LINKS.has(t.fold));
  if (content.every((t) => W.TAG_WORDS.has(t.fold) || W.ACKNOWLEDGEMENTS.has(t.fold))) return false;
  if (W.SHORT_GREETING_PATTERNS.some((re) => re.test(normalized))) return false;
  const first = tokens[0]!.fold;
  const opener = tokens.find((t) => !t.filler);
  return first === 'а' || first === 'и' || first === 'ну' || (opener !== undefined && W.ELLIPTICAL_OPENERS.has(opener.fold)) ||
    W.SAMENESS_RE.test(normalized);
}

/**
 * The speaker answers their own question: a tail after `?` that opens like an answer, repeats the question
 * or moves on ("Что тут удивительного? Так и должно было получиться."), or, without `?`, an answer
 * marker after the interrogative clause ("почему именно май, а потому что…", "что на выходе, да ровно та же матрица").
 */
function isSelfAnswered(text: string): boolean {
  const lastQ = text.lastIndexOf('?');
  if (lastQ === -1) return answeredInline(tokenize(text));
  const tail = text.slice(lastQ + 1).trim();
  if (!tail) return false;
  if (/^(?:because|the answer is|that['’]s because)\b/.test(tail)) return true;
  if (W.SELF_ANSWER_TAIL_PATTERN.test(tail) || /^(?:как|як)\s+(?:же|ж)(?!\p{L})/u.test(tail)) return true;
  const tailCues = analyze(tail);
  if (tailCues.strong || tailCues.contextual || tailCues.imperative || tailCues.weak !== null || tailCues.yesNo) return false;
  const tailTokens = tailCues.tokens;
  if (tailTokens.length === 0) return false;
  // "Ну и кому нужен каталог без шифров? Никому": the speaker gives the answer the question implied.
  const tailContent = tailTokens.filter((t) => !t.filler);
  if (tailContent.length <= 3 && W.NEGATIVE_ANSWERS.has(tailContent.at(-1)?.fold ?? '')) return true;
  // "Кто бы сомневался? Опять сработал кэш.": a rhetorical question and the speaker goes on.
  if (W.ANSWER_OPENERS.has(tailTokens[0]!.fold) || isRhetorical(text.slice(0, lastQ + 1))) return true;
  if (tailTokens.some((t) => t.norm.length >= 5 && W.FIRST_PERSON_VERB_RE.test(t.norm))) return true;
  const question = tokenize(text.slice(0, lastQ));
  const lastSentence = question.at(-1)?.sentence;
  const questionFirst = question.find((t) => t.sentence === lastSentence && !t.filler);
  const tailFirst = tailTokens.find((t) => !t.filler);
  return questionFirst !== undefined && tailFirst !== undefined && questionFirst.fold === tailFirst.fold;
}

function answeredInline(tokens: Token[]): boolean {
  const w = tokens.findIndex((_, i) => isInterrogative(tokens, i) && !embeddedAt(tokens, i));
  if (w < 0) return false;
  const whFold = tokens[w]!.fold + (W.STRONG_INTERROGATIVES.has(tokens[w]!.fold) ? '' : (tokens[w + 1]?.fold ?? ''));
  const why = W.WHY_WORDS.has(tokens[w]!.fold) || W.WHY_WORDS.has(whFold) ||
    (W.OBLIQUE_INTERROGATIVES.has(tokens[w]!.fold) && W.WHY_PREPOSITIONS.has(tokens[w - 1]?.fold ?? ''));
  let content = 0;
  let firstPerson = false;
  for (let j = w + 1; j < tokens.length; j++) {
    const t = tokens[j]!;
    const prev = tokens[j - 1]!;
    const next = tokens[j + 1];
    if (W.FIRST_PERSON_SUBJECTS.has(t.fold)) firstPerson = true;
    if (content >= 1) {
      if (t.fold === DA && !(next && W.DA_COORDINATED.has(next.fold)) && contentAfter(tokens, j) >= 2) return true;
      if (why && (W.CAUSAL_MARKERS.has(t.fold) || (t.fold === BECAUSE_UK && next !== undefined && THAT_UK.has(next.fold)))) return true;
      if (why && W.PURPOSE_MARKERS.has(t.fold) && (W.ANSWER_PARTICLES.has(prev.fold) || W.CORRELATIVES.has(prev.fold) || firstPerson)) {
        return true;
      }
      if (
        W.NEGATIVE_ANSWERS.has(t.fold) && !W.NEGATIONS.has(prev.fold) &&
        !tokens.slice(j + 1, j + 3).some((n) => W.NEGATIONS.has(n.fold))
      ) {
        return true;
      }
      if (W.PRESENTATIVES.has(t.fold) && next !== undefined && W.PRONOUNS.has(next.fold)) return true;
      // "що це нам говорить, говорить що…": the question's verb echoed as the start of the answer.
      if (t.filler && t.fold === prev.fold && t.norm.length >= 5 && isVerbLike(t)) return true;
    }
    if (!t.filler) content++;
  }
  return false;
}

function hasStem(fold: string, stems: ReadonlySet<string>): boolean {
  for (let k = Math.max(2, fold.length - W.LOGISTICS_MAX_SUFFIX); k <= fold.length; k++) {
    if (stems.has(fold.slice(0, k))) return true;
  }
  return false;
}

/**
 * One-edit typo / mishearing of a cue word ("пачему", "обьесните"). The first letter and the last three
 * letters must match, so a different grammatical ending ("найдете" vs "найдите") never matches.
 */
function nearMiss(word: string, candidates: readonly string[], verb = false): boolean {
  const min = verb ? FUZZY_VERB_MIN_LENGTH : FUZZY_MIN_LENGTH;
  if (word.length < min || W.FUZZY_EXCLUSIONS.has(word)) return false;
  return candidates.some(
    (c) => c.length >= min && (!verb || c.length === word.length) && c[0] === word[0] &&
      c.slice(-3) === word.slice(-3) && withinOneEdit(word, c),
  );
}

function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  return s.length === l.length ? s.slice(i + 1) === l.slice(i + 1) : s.slice(i) === l.slice(i + 1);
}

function isPureSmallTalk(normalized: string, cues: Cues): boolean {
  if (cues.tokens.length > MAX_SHORT_SKIP_WORDS || cues.strong || cues.imperative) return false;
  return [...W.SHORT_TECH_CHECK_PATTERNS, ...W.SHORT_SMALL_TALK_PATTERNS, ...W.SHORT_GREETING_PATTERNS].some((re) =>
    re.test(normalized),
  );
}

/**
 * The utterance addresses the local user by first name, as a vocative at a clause start or at the end
 * ("Дмитре, як би ви…", "…, Dmytro"). Display names in Latin match Cyrillic captions and vice versa, and a
 * known name matches its short forms both ways ("Саш" for "Oleksandr", "Дмитрий" for "Діма").
 */
function addressesName(tokens: Token[], name: string | undefined): boolean {
  const first = name?.trim().split(/\s+/)[0];
  const forms = first ? W.nameForms(first) : [];
  if (forms.length === 0) return false;
  const last = tokens.findLast((t) => !t.filler);
  return tokens.some((t) => {
    if (t.head > 1 && t !== last) return false;
    const word = W.nameKey(t.norm);
    return forms.some((form) => W.matchesNameForm(word, form));
  });
}
