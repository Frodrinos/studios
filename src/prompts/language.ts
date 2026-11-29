import type { AnswerLanguage, QuestionCandidate, Utterance } from '@/src/core/contracts';

const UK_WORDS = new Set([
  'що', 'як', 'це', 'та', 'і', 'й', 'є', 'чи', 'таке',
  'чому', 'коли', 'який', 'яка', 'яке', 'які', 'яку', 'яких', 'яким', 'якого',
  'якщо', 'треба', 'можна', 'навіщо', 'скільки', 'хто', 'де', 'куди', 'звідки', 'чого', 'чим', 'або', 'але',
]);
const RU_WORDS = new Set([
  'что', 'как', 'это', 'и', 'или', 'пожалуйста', 'такое',
  'почему', 'когда', 'какой', 'какая', 'какое', 'какие', 'какую', 'каких', 'каким', 'какого',
  'если', 'надо', 'нужно', 'можно', 'зачем', 'сколько', 'кто', 'где', 'куда', 'откуда', 'чего', 'чем', 'но',
]);

export interface DetectedAnswerLanguage {
  language: AnswerLanguage;
  source: 'target' | 'transcript' | 'fallback';
}

// Positive favors Ukrainian, negative favors Russian.
function evidence(text: string): number | undefined {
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
  if (!(uk || ru || ukWords || ruWords)) return undefined;
  const letters = uk - ru;
  // Prefer distinctive spelling on a tie, but several words outweigh a single ASR slip.
  return letters + ukWords - ruWords || letters;
}

export function detectAnswerLanguageWithSource(
  target: Pick<QuestionCandidate, 'speaker' | 'utteranceId' | 'question'>,
  transcript: readonly Utterance[],
  fallback: AnswerLanguage,
): DetectedAnswerLanguage {
  const targetScore = evidence(target.question);
  if (targetScore !== undefined) {
    return targetScore
      ? { language: targetScore > 0 ? 'uk' : 'ru', source: 'target' }
      : { language: fallback, source: 'fallback' };
  }
  for (let i = transcript.length - 1; i >= 0; i--) {
    const turn = transcript[i]!;
    if (turn.speaker !== target.speaker || turn.id === target.utteranceId) continue;
    const turnScore = evidence(turn.text);
    if (turnScore !== undefined) {
      return turnScore
        ? { language: turnScore > 0 ? 'uk' : 'ru', source: 'transcript' }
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
