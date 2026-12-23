/**
 * The language of a question read from a page. The site's own fields, buttons, counters and menus are often in
 * another language than the question, so they never decide.
 */
import type { AnswerLanguage, ScreenText } from '@/src/core/contracts';
import {
  CONTEXTUAL_INTERROGATIVES, foldWord, IMPERATIVE_VERBS, STRONG_INTERROGATIVES,
} from '@/src/engine/detector-words';
import { isAnswerControl, isPageControl } from '@/src/ocr/page-controls';
import { type DetectedAnswerLanguage, languageEvidence } from './language';

const CYRILLIC_WORD = /\p{Script=Cyrillic}{2,}/u;
const TIMER = /^\P{L}*(?:\p{L}\P{L}+)?\d{1,2}(?::\d{2}){1,2}\P{L}*$/u;
/** "Питання 5. …", "Question 3 of 10: …" before the question, and "(1 бал)" after it. */
const NUMBERING = /^\P{L}*(\p{L}+)\s*(?:№|#)?\s*\d+(?:\s*(?:\/|з|із|из|of)\s*\d+)?\s*[.:)]?\s+(?=\S)/u;
const POINTS = /[([]?\s*\d+(?:[.,]\d+)?\s*(?:бал\p{L}*|points?|pts?)(?!\p{L})\s*[)\]]?/giu;

const CODE_LINE =
  /^\s*(?:(?:return|import|const|let|var|def|elif|function|public|private|static)\s|(?:if|for|while|else|with|try)\b.*[:;{]\s*$|(?:SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\s)/;
const CODE_TOKENS = /`[^`]*`|[\w.]+\([^)]*\)|\S*(?:[{}=;<>\\]|\w[._/]\w)\S*/g;
const ENGLISH_FUNCTION_WORDS = new Set(
  'a an the of in on at to for from by with as into than not no be it its his her their he she they'.split(' '),
);
/** Common words of other languages written in Latin letters: their text is not English. */
const OTHER_LATIN_WORDS = /\b(?:der|das|und|ist|ein|eine|nicht|ich|les|des|est|une|du|que|los|las|por|il|che|di|della|je|nous|vous|jest|nie|czy|jak)\b/i;

/** Whether a line without Cyrillic is an English phrase, rather than code, a formula, names or acronyms. */
function isEnglish(line: string): boolean {
  if (CODE_LINE.test(line)) return false;
  const prose = line.replace(CODE_TOKENS, ' ');
  if (languageEvidence(prose) === 'en') return true;
  if (/[^\P{L}A-Za-z]/u.test(prose) || OTHER_LATIN_WORDS.test(prose)) return false;
  const words = prose.match(/(?<![\w'’-])[A-Za-z][a-z]+(?:['’-][a-z]+)*(?!\w)/g) ?? [];
  const lowerCase = words.filter((word) => /^[a-z]/.test(word));
  if (words.length === 2 && /^[A-Z][a-z]+est [a-z]+[?.!]?$/u.test(prose.trim())) return true;
  return words.length >= 3 &&
    (lowerCase.some((word) => ENGLISH_FUNCTION_WORDS.has(word)) || (/^\P{L}*[A-Z]/u.test(prose) && lowerCase.length >= 2));
}

/** Whether a Russian or Ukrainian line asks or instructs, so it sets the language of the content around it. */
function asks(line: string): boolean {
  if (/[?？]|:\s*$/.test(line)) return true;
  const words = line.toLowerCase().normalize('NFC').match(/[\p{L}'’ʼ]+/gu) ?? [];
  if (words.some((word) => /(?:іть|йте|ьте)$/.test(word))) return true;
  if (/(?:[аиі]ти|[аеиоуыя]ть)$/.test(words[0] ?? '')) return true;
  return words.slice(0, 2).some((word) => {
    const key = foldWord(word.replace(/[’ʼ]/g, "'"));
    return /(?:ите|[рчжшв]те)$/.test(word) || STRONG_INTERROGATIVES.has(key) || CONTEXTUAL_INTERROGATIVES.has(key) ||
      IMPERATIVE_VERBS.has(key);
  });
}

/** Tells Russian from Ukrainian by endings and letter pairs the other one does not use, for text without a clearer cue. */
function spelling(text: string): AnswerLanguage | undefined {
  if (/и[еиюя]|(?:\p{L}ит|[ое])е(?!\p{L})/iu.test(text)) return 'ru';
  return /ння|ття|ськ|цьк/i.test(text) ? 'uk' : undefined;
}

interface Phrase {
  text: string;
  cyrillic: boolean;
}

function phrase(line: string): Phrase | undefined {
  const text = line.replace(POINTS, ' ').replace(NUMBERING, (label, word: string) => (isPageControl(word) ? '' : label));
  if (isPageControl(text)) return undefined;
  // A quoted word being translated is not the language of the surrounding question.
  const outside = text.replace(/["“«‘'](?:[^"”»’'\n]+)["”»’']/gu, ' ');
  if (outside !== text && !CYRILLIC_WORD.test(outside) && isEnglish(outside)) return { text: outside, cyrillic: false };
  if (CYRILLIC_WORD.test(text)) return { text, cyrillic: true };
  const latin = text.replace(/\p{Script=Cyrillic}/gu, ' ');
  return isEnglish(latin) ? { text: latin, cyrillic: false } : undefined;
}

/** The phrases above the place for the answer, and whether that place was found. */
function questionPhrases(text: ScreenText): { phrases: Phrase[]; placed: boolean } {
  const lines = text.question.split('\n').filter((line) => line.trim() && !TIMER.test(line));
  const field = text.options.length
    ? -1
    : lines.findIndex((line, index) => isAnswerControl(line) &&
      lines.slice(0, index).some((above) => /[\p{L}=+]/u.test(above) && !isPageControl(above)));
  return {
    phrases: (field < 0 ? lines : lines.slice(0, field)).map(phrase).filter((item) => item !== undefined),
    placed: text.options.length > 0 || field >= 0,
  };
}

const letters = (phrases: Phrase[]) => phrases.reduce((sum, { text }) => sum + (text.match(/\p{L}/gu)?.length ?? 0), 0);
const join = (phrases: Phrase[]) => phrases.map(({ text }) => text).join('\n');

/**
 * A Russian or Ukrainian line that asks or instructs decides. Then a full English question. Then the line right
 * above the answer field or the options, because page titles come before it. Without such a place, the language
 * most of the text is in. Code, formulas, names and acronyms alone leave the choice to the options, then `fallback`.
 */
export function detectQuestionLanguage(text: ScreenText | undefined, fallback: AnswerLanguage): DetectedAnswerLanguage {
  if (!text) return { language: fallback, source: 'fallback' };
  const { phrases, placed } = questionPhrases(text);
  const options = text.options.filter((option) => !isPageControl(option.text)).map((option) => option.text).join(' ');
  const cyrillic = phrases.filter((item) => item.cyrillic);
  const english = phrases.filter((item) => !item.cyrillic);
  const last = phrases.at(-1);
  // A site heading may itself be a question. Keep instructions such as “translate” before quoted material.
  const finalQuestion = last && !last.cyrillic && /[?？]\s*$/.test(last.text);
  const asking = cyrillic.filter((item) => asks(item.text) && !(finalQuestion && /[?？]\s*$/.test(item.text)));

  const isCyrillic = asking.length > 0 || (cyrillic.length > 0 &&
    !english.some((item) => /\?\s*$/.test(item.text) && item.text.trim().split(/\s+/).length >= 3) &&
    (placed ? phrases.at(-1)!.cyrillic : letters(cyrillic) >= letters(english)));

  if (isCyrillic) {
    const deciding = asking.length ? asking : placed ? cyrillic.slice(-1) : cyrillic;
    for (const sample of [join(deciding), join(cyrillic), CYRILLIC_WORD.test(options) ? options : '']) {
      const found = languageEvidence(sample) ?? spelling(sample);
      if (found) return { language: found, source: 'target' };
    }
    // The words are the same in both languages: the page around them is the best hint left.
    const site = languageEvidence(text.question);
    if (site) return { language: site, source: 'target' };
    // English is certainly wrong here, and Ukrainian text rarely has no letter of its own.
    return fallback === 'en' ? { language: 'ru', source: 'target' } : { language: fallback, source: 'fallback' };
  }
  if (english.length) return { language: 'en', source: 'target' };
  const found = languageEvidence(options);
  return found ? { language: found, source: 'target' } : { language: fallback, source: 'fallback' };
}