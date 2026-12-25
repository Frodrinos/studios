/**
 * Helpers for answering a test question read from the screen: the part of the screenshot that holds the question
 * and its options, and a check that an answer's first line names options that exist.
 */
import type { ScreenText } from '@/src/core/contracts';
import { isReason, REASON_OPENER, withoutBoldStart, type SplitAnswer } from './answer-reason';
import { isPageControl } from './page-controls';
import type { PixelRect } from './preprocess';
import { labelKey, LETTER_LABEL, normalizeChoice, TO_LATIN, type OcrBox, type OcrLine } from './structure';

/** The question block (`StructuredScreen.box`) with a margin, within the image. */
export function questionCrop(box: OcrBox, image: { width: number; height: number }, margin = 24): PixelRect {
  const x = Math.max(0, Math.floor(box.x0 - margin));
  const y = Math.max(0, Math.floor(box.y0 - margin));
  const right = Math.min(image.width, Math.ceil(box.x1 + margin));
  const bottom = Math.min(image.height, Math.ceil(box.y1 + margin));
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

/** Leading markdown block syntax (`> `, `### `, `- `) only at the start of the first line. */
const LEADING_BLOCK_MD = /^\s*(?:>\s*|#{1,6}\s+|[-*•]\s+)*/;
/** Matched prefix formatting (`**Ответ:**`, `__Answer__:`, `*Відповідь:*`, `` `Answer:` ``) without touching content. */
const ANSWER_PREFIX =
  /^(?:(\*\*|__|[*_`])(ответ|відповідь|answer)\s*([:：]?)\1\s*([:：]?)|(ответ|відповідь|answer)\s*([:：]))\s*(.+)$/i;

/** `**Answer: False.** The first …`: bold closed after the answer, with the reason outside it. */
const BOLD_PREFIX_AND_ANSWER = /^(\*\*|__)((?:ответ|відповідь|answer)\s*[:：])\s*([^*]+?)\1(?=\s)/i;

/** The prefix alone on its line, with the answer under it. */
const LONE_PREFIX = /^\s*(\*\*|__)?(ответ|відповідь|answer)(?:\1?\s*[:：]|\s*[:：]\1?)[ \t]*\n\s*(?!```)/i;

/** Puts an answer written under "Answer:" on the same line. */
export function joinPrefixLine(reply: string): string {
  return reply.replace(LONE_PREFIX, '$2: ');
}

/** Every part of the answer in bold of its own: `**A) 3**, **C) 5**`. */
const BOLD_ANSWERS = /^\*\*[^*]+\*\*(?:\s*[,;]\s*\*\*[^*]+\*\*)*\.?$/;

/** Unicode-aware list separators between choices: commas, semicolons, and RU/UK/EN conjunctions. */
export const CHOICE_LIST_SEP = /(?:\s*[,;]\s*(?:(?:и|і|та|and|or)(?=\s|$)\s*)?|\s+(?:и|і|та|and|or)\s+)/iu;

/** Punctuated label at the start of a segment, sharing the OCR parser's grammar (`[).:\]]`, excluding decimals like `1.5`). */
export const SEGMENT_PUNCTUATED_LABEL =
  /^\(?\s*([A-Za-z]|[А-ЯЁЄІЇҐа-яёєіїґ]|\d{1,2})\s*(?:([):\]])|(\.)(?!\d))(?:\s+(.*)|\s*$)/;

/** A bare label without trailing punctuation ("A", "C", "(b)", "3"). */
const BARE_LABEL = /^\(?([A-Za-z]|[А-ЯЁЄІЇҐа-яёєіїґ]|\d{1,2})\)?$/;

function foldLookalikes(text: string): string {
  return [...text].map((char) => TO_LATIN[char] ?? char).join('');
}

function plain(text: string): string {
  return foldLookalikes(text).toLowerCase().replace(/[^0-9a-zа-яёєіїґ]+/gi, '');
}

function isNumericKey(key: string): boolean {
  return /^\d+$/.test(key);
}

export interface ParsedLabelSelection {
  keys: string[];
  /** True when the selection used explicit punctuated labels (e.g. "A) foo, C) bar"), not bare tokens. */
  punctuated: boolean;
}

/**
 * Parses the full selection on an answer line using the shared label grammar and Unicode-aware separators.
 * Recognises punctuated labels ("B] 4", "A) 3, C) 5"), mixed trailing bare labels ("A) 3, Z" -> ["A", "Z"]),
 * and bare label lists ("A и C", "A, C, D"), while excluding decimals ("1.5, 2.5" -> []).
 */
export function parseAnswerLabelSelection(line: string): ParsedLabelSelection {
  const trimmed = line.trim();
  if (!trimmed) return { keys: [], punctuated: false };

  const segments = trimmed.split(CHOICE_LIST_SEP).map((part) => part.trim()).filter(Boolean);
  if (!segments.length) return { keys: [], punctuated: false };

  // Pass 1: punctuated label mode (at least one segment starts with an explicit punctuated label like "A)", "B]", "1.").
  const punctuatedKeys: string[] = [];
  let sawPunctuated = false;
  let punctuatedNumeric: boolean | undefined;

  for (const segment of segments) {
    const punct = SEGMENT_PUNCTUATED_LABEL.exec(segment);
    if (punct) {
      sawPunctuated = true;
      const key = labelKey(punct[1]!);
      if (punctuatedNumeric === undefined) punctuatedNumeric = isNumericKey(key);
      punctuatedKeys.push(key);
      continue;
    }
    if (sawPunctuated) {
      // Catch a trailing bare label after a punctuated option (e.g. "A) 3, Z" or "1) foo, 9")
      // while allowing prose/numbers of another kind inside option text (e.g. "A) Yes, indeed" or "A) 1, 2").
      const bare = BARE_LABEL.exec(segment);
      if (bare) {
        const key = labelKey(bare[1]!);
        if (isNumericKey(key) === punctuatedNumeric) {
          punctuatedKeys.push(key);
        }
      }
    }
  }

  if (sawPunctuated) return { keys: punctuatedKeys, punctuated: true };

  // Pass 2: bare label list ("A, C", "A и C", "1, 3 и 4") — every segment must be a valid bare label.
  const bareKeys: string[] = [];
  for (const segment of segments) {
    const bare = BARE_LABEL.exec(segment);
    if (!bare) return { keys: [], punctuated: false };
    bareKeys.push(labelKey(bare[1]!));
  }
  return { keys: bareKeys, punctuated: false };
}

/** Extracts option label keys referenced on an answer line ("B) 42", "A) foo, C) bar", or "A и C"). */
export function extractAnswerLabelKeys(line: string): string[] {
  return parseAnswerLabelSelection(line).keys;
}

/**
 * The first line's answer text ("B) 42" from "**Ответ:** B) 42"), or null when it is not an answer line.
 * Strips only leading block markers and matched formatting around the prefix, preserving literal symbols
 * (`x > 3`, `a_b * c`, `C#`) in the answer content.
 */
export function answerLine(answer: string): string | null {
  const rawFirst = joinPrefixLine(answer).split('\n').map((line) => line.trim()).find(Boolean);
  if (!rawFirst) return null;
  let candidate = rawFirst.replace(LEADING_BLOCK_MD, '').trim();
  // Unwrap matched outer bold/underscore framing the entire line (e.g. "**Answer: B) 4**").
  const outerBold = /^\*\*(.+)\*\*$/.exec(candidate) ?? /^__(.+)__$/.exec(candidate);
  if (outerBold && ANSWER_PREFIX.test(outerBold[1]!.trim())) {
    candidate = outerBold[1]!.trim();
  }
  const match = ANSWER_PREFIX.exec(candidate.replace(BOLD_PREFIX_AND_ANSWER, '$2 **$3**'));
  if (!match) return null;
  const hasColon = Boolean(match[3] || match[4] || match[6]);
  if (!hasColon) return null;
  const value = match[7]!.trim();
  return (BOLD_ANSWERS.test(value) ? value.replaceAll('**', '') : value) || null;
}

/** Allow one misread letter in a long option. Never insert or remove words or change digits. */
function sameText(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 15 || a.length !== b.length) return false;
  const slip = [...a].findIndex((char, i) => char !== b[i]);
  return !/\d/.test(a[slip]! + b[slip]!) && a.slice(slip + 1) === b.slice(slip + 1);
}

// Only strip likely control glyphs. A short word can reverse the meaning (“not allowed”).
const MARKER = /^(?:[^\p{L}\d\s]{1,3}|[OО0ПГШ]|BH|Ml|[A-ZА-Я]\]?)\s+/u;

/** An option can wrap over this many rows. */
const MAX_OPTION_ROWS = 6;

/**
 * Whether the answer is a whole option on the screen, put together from the rows OCR read under one another. It does
 * not depend on how the options were parsed.
 */
function wholeOptionOnScreen(answer: string, lines: OcrLine[]): boolean {
  if (isPageControl(answer)) return false;
  const body = LETTER_LABEL.exec(answer)?.[4];
  const targets = [answer, ...(body ? [body] : [])].map(plain).filter(Boolean);
  const longest = Math.max(0, ...targets.map((target) => target.length));
  // A very short weak row is as likely an icon as an option.
  const readable = lines.filter((line) => line.confidence >= 30 || plain(line.text.replace(MARKER, '')).length > 2);
  const rows = readable.flatMap((line) => (line.cells ?? [line]).map(({ text, box }) => ({ text: text.trim(), box, card: line.card })));
  type Row = (typeof rows)[number];
  const sameCard = (a: Row, b: Row) => a.card && b.card && a.card.x0 === b.card.x0 && a.card.y0 === b.card.y0;
  const below = (row: Row): Row | undefined => rows
    .filter(({ box, card }) => {
      const height = Math.max(box.y1 - box.y0, row.box.y1 - row.box.y0);
      const gap = box.y0 - row.box.y1;
      return box.y0 > row.box.y0 && gap > -height / 2 && Math.abs(box.x0 - row.box.x0) < 2 * height &&
        (row.card && card ? card.x0 === row.card.x0 && card.y0 === row.card.y0 : gap < height);
    })
    .sort((a, b) => a.box.y0 - b.box.y0)[0];
  // A control before the text is read as a short word.
  const readings = (row: Row) => {
    // Tesseract sometimes reads Ukrainian і as ! at a word ending (“персональн!”).
    const normalized = row.text.replace(/(?<=\p{Script=Cyrillic})!(?=\s|$)/gu, 'і');
    return [...new Set([plain(row.text), plain(normalized), plain(normalized.replace(MARKER, ''))])];
  };
  return rows.some((first) => {
    if (first.card && rows.some((row) => sameCard(row, first) && row.box.y0 < first.box.y0)) return false;
    let joined = readings(first);
    let last = first;
    for (let count = 1; count <= MAX_OPTION_ROWS; count++) {
      const next = below(last);
      const cutShort = next !== undefined && (sameCard(last, next) || /^\p{Ll}/u.test(next.text));
      if (!cutShort && joined.some((text) => targets.some((target) => sameText(text, target)))) return true;
      if (!next || Math.min(...joined.map((text) => text.length)) > longest) return false;
      joined = [...new Set(joined.flatMap((text) => readings(next).map((more) => text + more)))];
      last = next;
    }
    return false;
  });
}

/** Matches an unlabelled answer value against whole normalized option values (with lookalike folding). */
function matchesWholeUnlabelledOption(part: string, expectedOptions: Set<string>): boolean {
  const direct = plain(part);
  if (direct && expectedOptions.has(direct)) return true;
  // Also tolerate a vision model adding a label prefix ("B) O(log n)") when OCR dropped the option labels.
  const stripped = LETTER_LABEL.exec(part);
  if (stripped) {
    const body = plain(stripped[4]!);
    if (body && expectedOptions.has(body)) return true;
  }
  return false;
}

/**
 * Whether an answer to a test question starts the required way: "Ответ: <label>) <text>" with labels that exist
 * among the options (one for a single choice, one or more for a multi-select). Unlabelled options are matched by
 * whole option values with cardinality enforced, then against the rows on the screen (`lines`).
 */
export function checkChoiceAnswer(answer: string, text: ScreenText, lines: OcrLine[] = []): boolean {
  if (!text.options.length) return true;
  const line = answerLine(answer);
  if (!line) return false;
  if (matchesParsedOptions(line, text) || splitChoiceReason(line, text)) return true;
  const parts = line.split(CHOICE_LIST_SEP);
  // Only a whole option body can rescue a weak reading. Exclude the prompt itself.
  const visible = new Set<string>();
  const prompt = lines.findLastIndex((row) => /[?:？]\s*$/.test(row.text));
  const candidates = lines.slice(prompt + 1);
  if (prompt >= 0 && !text.options.some((option) => option.label) && (wholeOptionOnScreen(line, candidates) ||
      (text.multiSelect && parts.every((part) => wholeOptionOnScreen(part, candidates))))) return true;
  if (parts.length > 1 && !text.multiSelect) return false;
  const known = new Set(text.options.map((o) => plain(o.text)));
  for (const row of candidates) {
    const raw = row.text.trim();
    const tail = raw.replace(MARKER, '');
    const marked = raw !== tail && known.has(plain(raw)) && !LETTER_LABEL.test(raw);
    const omitted = prompt >= 0 && (row.confidence < 30 ? plain(tail).length > 2 : text.question.includes(raw));
    if (!marked && !omitted) continue;
    visible.add(plain(raw));
    visible.add(plain(LETTER_LABEL.exec(tail)?.[4] ?? tail));
  }
  const labels = text.options.map(o => labelKey(o.label));
  const irregular = labels.some(Boolean) && (new Set(labels).size !== labels.length ||
    labels.some(k => !k) || (labels.some(k => /^\d+$/.test(k)) && labels.some(k => /^[A-Z]$/.test(k))));
  if (!visible.size && !irregular) return false;
  for (const value of known) visible.add(value);
  return parts.every((part) => matchesWholeUnlabelledOption(part.trim(), visible));
}

function matchesParsedOptions(line: string, text: ScreenText): boolean {
  const options = text.options.map(normalizeChoice);
  if (options.every((option) => option.label)) {
    const keys = new Set(options.map((option) => labelKey(option.label)));
    const named = extractAnswerLabelKeys(line);
    if (!named.length || !named.every((key) => keys.has(key))) return false;
    return text.multiSelect || new Set(named).size === 1;
  }

  const expected = new Set(options.map((option) => plain(option.text)).filter(Boolean));
  if (!expected.size) return false;

  // Whole-line match handles a single option whose own text contains commas or conjunctions.
  if (matchesWholeUnlabelledOption(line, expected)) return true;

  if (!text.multiSelect) return false;

  const parts = line.split(CHOICE_LIST_SEP).map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return false;
  return parts.every((part) => matchesWholeUnlabelledOption(part, expected));
}

/** Like `matchesParsedOptions`, but a labelled answer must also repeat the whole text of the options it names. */
function namesWholeOptions(line: string, text: ScreenText): boolean {
  if (!matchesParsedOptions(line, text)) return false;
  const options = text.options.map(normalizeChoice);
  if (!options.every((option) => option.label)) return true;
  const keys = new Set(extractAnswerLabelKeys(line));
  const named = options.filter((option) => keys.has(labelKey(option.label)));
  const joined = (list: string) => plain(list.split(CHOICE_LIST_SEP).join(' '));
  return joined(line) === joined(named.map((option) => `${option.label} ${option.text}`).join(', '));
}

const REASON_BREAK = new RegExp(`[.!;:]\\s+|\\s+[—–-]\\s+|,?\\s+(?=${REASON_OPENER})`, 'giu');

/**
 * Splits "False. The first machines …" into the options it names and the reason written on the same line. Returns null
 * unless the line starts with whole options and what follows is neither another option nor the rest of a longer one.
 */
export function splitChoiceReason(line: string, text: ScreenText): SplitAnswer | null {
  const content = withoutBoldStart(line);
  if (namesWholeOptions(content, text)) return null;
  const options = text.options.map(normalizeChoice);
  const comparable = (value: string) => foldLookalikes(value).toLowerCase().replace(/[—–]/g, '-');
  // The longest match first: an option can have a period or a dash inside.
  for (const cut of [...content.matchAll(REASON_BREAK)].reverse()) {
    const answer = content.slice(0, cut.index);
    const reason = content.slice(cut.index + cut[0].length);
    if (!namesWholeOptions(answer, text)) continue;
    const next = reason.split(/[.!;]\s+|[.!]$/)[0]!.split(CHOICE_LIST_SEP).map(plain);
    const anotherOption = LETTER_LABEL.test(reason) || options.some((option) => next.includes(plain(option.text)));
    const start = comparable(answer + (cut[0].trimEnd() || ' '));
    const longerOption = options.some((option) => comparable(option.text).startsWith(start) && plain(option.text) !== plain(answer));
    if (anotherOption || longerOption || !isReason(reason)) return null;
    // An option that is a sentence keeps its period.
    const period = options.some((option) => option.text.trim().endsWith(`${answer}.`)) ? '.' : '';
    return { answer: answer + period, reason };
  }
  return null;
}
