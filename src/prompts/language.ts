import type { AnswerLanguage, QuestionCandidate, Utterance } from '@/src/core/contracts';
import { ENGLISH_AUXILIARIES, ENGLISH_SUBJECTS, foldWord } from '@/src/engine/detector-words';

export const LANGUAGE_NAMES = { en: 'English', ru: 'Russian', uk: 'Ukrainian' };
export const ANSWER_PREFIX = { en: 'Answer:', ru: 'Ответ:', uk: 'Відповідь:' };

// Require a language cue so identifiers, acronyms and code alone keep the speaker's language.
const EN_WORDS = new Set([
  'what', 'how', 'who', 'whom', 'whose', 'when', 'where', 'which', 'why', 'whether', 'whats', 'hows', 'whos',
  'can', 'could', 'would', 'should', 'will', 'might', 'must', 'does', 'did', 'do',
  'is', 'are', 'was', 'were', 'has', 'have', 'had', 'you', 'your', 'we', 'the', 'this', 'that',
  'explain', 'describe', 'compare', 'define', 'calculate', 'solve', 'find', 'give', 'tell', 'show',
  'any', 'design', 'derive', 'compute', 'implement', 'estimate', 'outline', 'summarize', 'evaluate',
  'choose', 'select', 'write', 'list', 'name', 'prove', 'please', 'about', 'and', 'or',
]);

const UK_WORDS = new Set([
  'якому', 'якими', 'якої', 'назвіть', 'назви', 'поясніть', 'поясни', 'перелічіть',
  'визначте', 'порівняйте', 'укажіть', 'доведіть', 'обчисліть', 'розкажіть',
  'що', 'як', 'це', 'та', 'і', 'й', 'є', 'чи', 'таке',
  'чому', 'коли', 'який', 'яка', 'яке', 'які', 'яку', 'яких', 'яким', 'якого',
  'якщо', 'треба', 'можна', 'навіщо', 'скільки', 'хто', 'де', 'куди', 'звідки', 'чого', 'чим', 'або', 'але',
]);
const RU_WORDS = new Set([
  'чему', 'какому', 'какими', 'каком', 'назовите', 'назови', 'объясните', 'объясни',
  'перечислите', 'определите', 'сравните', 'укажите', 'докажите', 'вычислите', 'расскажите',
  'что', 'как', 'это', 'и', 'или', 'пожалуйста', 'такое',
  'почему', 'когда', 'какой', 'какая', 'какое', 'какие', 'какую', 'каких', 'каким', 'какого',
  'если', 'надо', 'нужно', 'можно', 'зачем', 'сколько', 'кто', 'где', 'куда', 'откуда', 'чего', 'чем', 'но',
]);

export interface DetectedAnswerLanguage {
  language: AnswerLanguage;
  source: 'target' | 'transcript' | 'fallback';
}

function hasEnglishAuxSubject(prose: string): boolean {
  const tokens = (prose.match(/[\p{L}]+(?:['’][\p{L}]+)*/gu) ?? []).map((word) => foldWord(word.replace(/[’']/g, '')));
  for (let i = 0; i < tokens.length - 1; i++) {
    const a = tokens[i]!;
    const b = tokens[i + 1]!;
    if ((ENGLISH_AUXILIARIES.has(a) && ENGLISH_SUBJECTS.has(b)) ||
        (ENGLISH_SUBJECTS.has(a) && ENGLISH_AUXILIARIES.has(b))) {
      return true;
    }
  }
  return false;
}

// A tie (null) uses the fallback immediately. No evidence (undefined) allows transcript lookup.
export function languageEvidence(text: string): AnswerLanguage | null | undefined {
  const prose = text.replace(/`{3}[\s\S]*?`{3}|`[^`\n]*`/g, ' ').toLowerCase().normalize('NFC');
  const uk = prose.match(/[іїєґ]|(?<=[а-яіїєґ])['’ʼ](?=[яюєї])/gu)?.length ?? 0;
  const ru = prose.match(/[ыэъё]/gu)?.length ?? 0;

  const words = prose.match(/\p{L}+/gu) ?? [];
  let ukWords = 0;
  let ruWords = 0;
  for (const [i, word] of words.entries()) {
    // Shared words such as "можете" provide no evidence for either language.
    if (UK_WORDS.has(word) || (word === 'ласка' && words[i - 1] === 'будь')) ukWords++;
    if (RU_WORDS.has(word)) ruWords++;
  }
  if (!(uk || ru || ukWords || ruWords)) {
    if (!/\p{Script=Cyrillic}/u.test(prose) && (words.some((word) => EN_WORDS.has(word)) || hasEnglishAuxSubject(prose))) {
      return 'en';
    }
    return undefined;
  }
  const letters = uk - ru;
  // Prefer distinctive spelling on a tie, but several words outweigh a single ASR slip.
  const score = letters + ukWords - ruWords || letters;
  return score === 0 ? null : score > 0 ? 'uk' : 'ru';
}

export function detectAnswerLanguageWithSource(
  target: Pick<QuestionCandidate, 'speaker' | 'utteranceId' | 'question'>,
  transcript: readonly Utterance[],
  fallback: AnswerLanguage,
): DetectedAnswerLanguage {
  const targetLanguage = languageEvidence(target.question);
  if (targetLanguage !== undefined) {
    return targetLanguage
      ? { language: targetLanguage, source: 'target' }
      : { language: fallback, source: 'fallback' };
  }
  for (let i = transcript.length - 1; i >= 0; i--) {
    const turn = transcript[i]!;
    if (turn.speaker !== target.speaker || turn.id === target.utteranceId) continue;
    const turnLanguage = languageEvidence(turn.text);
    if (turnLanguage !== undefined) {
      return turnLanguage
        ? { language: turnLanguage, source: 'transcript' }
        : { language: fallback, source: 'fallback' };
    }
  }
  return { language: fallback, source: 'fallback' };
}

export function detectAnswerLanguage(
  target: Pick<QuestionCandidate, 'speaker' | 'utteranceId' | 'question'>,
  transcript: readonly Utterance[],
  fallback: AnswerLanguage,
): AnswerLanguage {
  return detectAnswerLanguageWithSource(target, transcript, fallback).language;
}
