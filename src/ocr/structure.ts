/**
 * Turns OCR lines from a screenshot into a test question: the question text and its answer options with their
 * labels as shown ("A)", "б.", "2)", bullets, checkboxes). Pure, so it runs anywhere and is unit tested.
 */
import type { ScreenOption, ScreenText } from '@/src/core/contracts';
import { isAnswerControl, isPageControl, isTextField } from './page-controls';

export interface OcrBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrLine {
  text: string;
  /** Tesseract's line confidence, 0–100. */
  confidence: number;
  box: OcrBox;
  /** The parts of a line that wide gaps separate, when there are several: options side by side are read as one line. */
  cells?: OcrCell[];
  /** The coloured or framed area the line is on (an answer card, a button), when there is one. */
  card?: OcrBox;
  /** A native input was found next to the text before recognition. */
  control?: 'checkbox' | 'radio';
}

export interface OcrCell {
  text: string;
  box: OcrBox;
}

export interface StructuredScreen {
  text: ScreenText;
  /** The question block and its options, when options were found: the part of the screen to show the model. */
  box?: OcrBox;
  /** The options alone. */
  optionsBox?: OcrBox;
}

/** Lines below this confidence are noise (icons, video texture), not text. */
const MIN_LINE_CONFIDENCE = 30;
/** Caps that keep a busy screen from flooding the prompt. */
const MAX_QUESTION_CHARS = 1500;
const MAX_TEXT_CHARS = 3000;
const MAX_OPTION_CHARS = 300;
/** Plain options: short lines after a line that ends with "?" or ":". */
const MAX_PLAIN_OPTION_CHARS = 80;
const MAX_PLAIN_OPTIONS = 8;

type Family = 'latin' | 'cyrillic' | 'number' | 'bullet' | 'box' | 'radio' | 'glyph';

interface Item {
  text: string;
  box: OcrBox;
  family?: Family;
  /** The label as shown, e.g. "B)" ('' for bullets, boxes and radios). */
  label?: string;
  /** Comparable form of the label: "B" for "B)", "(b)" and Cyrillic "В)". */
  key?: string;
  body?: string;
  /** True when the option began with a checkbox prefix (`☐ A) ...`), preserving multi-select semantics. */
  fromBox?: boolean;
}

// Cyrillic letters that look like Latin ones: OCR and slide authors mix them up in labels.
const LOOKALIKE: Record<string, string> = {
  А: 'A', В: 'B', С: 'C', Е: 'E', Н: 'H', К: 'K', М: 'M', О: 'O', Р: 'P', Т: 'T', Х: 'X',
};

const CYRILLIC_ORDER = 'АБВГҐДЕЁЄЖЗИІЇЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ';
const LATIN_TO_CYRILLIC = Object.fromEntries(Object.entries(LOOKALIKE).map(([cyrillic, latin]) => [latin, cyrillic]));
/** Letters only Cyrillic has: one of them among the labels makes "В)" a Cyrillic В rather than a Latin B. */
const ONLY_CYRILLIC = /[БГҐДЁЄЖЗИІЇЙЛПУФЦЧШЩЪЫЬЭЮЯ]/i;

/**
 * Sort positions of a run's labels in their own alphabet: "А) Б) В) Г)" is Cyrillic even where OCR read the
 * lookalike "В" as a Latin "B", and "A) B) C) D)" is Latin even where it read "С" as Cyrillic.
 */
function labelOrder(labels: string[]): number[] {
  const letters = labels.map((label) => label.replace(/[^0-9A-Za-zА-ЯЁЄІЇҐа-яёєіїґ]/g, '').toUpperCase());
  if (letters.every((letter) => /^\d+$/.test(letter))) return letters.map(Number);
  const cyrillic = letters.some((letter) => ONLY_CYRILLIC.test(letter));
  return letters.map((letter) => (cyrillic
    ? CYRILLIC_ORDER.indexOf(LATIN_TO_CYRILLIC[letter] ?? letter)
    : (LOOKALIKE[letter] ?? letter).charCodeAt(0)));
}

/**
 * The labels written in the run's own alphabet, so the AI (and a check of its answer) sees "A) B) C) D)" rather than
 * a mix of Cyrillic lookalikes and Latin letters. A run with no letter only one alphabet has ("А) В) С)") is left
 * as read.
 */
function inOneAlphabet(labels: string[]): string[] {
  const letters = labels.join('');
  const target = ONLY_CYRILLIC.test(letters) ? LATIN_TO_CYRILLIC : /[A-Za-z]/.test(letters) ? LOOKALIKE : undefined;
  if (!target) return labels;
  return labels.map((label) => [...label].map((char) => {
    const upper = char.toUpperCase();
    const mapped = target[upper];
    if (!mapped) return char;
    return char === upper ? mapped : mapped.toLowerCase();
  }).join(''));
}

/** Whether letter labels skip one, as when OCR lost an option: "A) C)" or "Б) В)". "А) Б) В)" and "Д) Е) Є)" do not. */
export function skipsLabel(labels: string[]): boolean {
  const letters = labels.map((label) => label.replace(/[^A-Za-zА-ЯЁЄІЇҐа-яёєіїґ]/g, '').toUpperCase()).filter((letter) => letter.length === 1);
  const cyrillic = letters.some((letter) => ONLY_CYRILLIC.test(letter));
  // Letters that some lists leave out never count as skipped.
  const order = cyrillic ? 'АБВГДЕЖЗИКЛМН' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  return letters.map((letter) => order.indexOf((cyrillic ? LATIN_TO_CYRILLIC : LOOKALIKE)[letter] ?? letter))
    .filter((position) => position >= 0).some((position, index) => position !== index);
}

/** The comparable key of a label: letters upper-cased with Cyrillic lookalikes mapped to Latin, digits as is. */
export function labelKey(label: string): string {
  const core = label.replace(/[^0-9A-Za-zА-ЯЁЄІЇҐа-яёєіїґ]/g, '').toUpperCase();
  return [...core].map((char) => LOOKALIKE[char] ?? char).join('');
}

/**
 * Matches a leading option label (`A)`, `(b)`, `1.`, `B]`, `А:`) while excluding decimals like `1.5`.
 * Shared by the OCR parser and the answer validator.
 */
export const LETTER_LABEL = /^\(?\s*([A-Za-z]|[А-ЯЁЄІЇҐа-яёєіїґ]|\d{1,2})\s*(?:([):\]])\s*|(\.)(?!\d)\s*)(\S.*)$/;
const BOX_LABEL = /^(?:[☐☑☒□■▢◻◼❏❑]|\[\s?[xXvV✓✔]?\s?\])\s*(\S.*)$/;
const RADIO_LABEL = /^(?:[○◯●◉⦿◎]|\(\s?[xX•·]?\s?\))\s*(\S.*)$/;
const BULLET_LABEL = /^[•◦▪‣⁃·*–—-]\s+(\S.*)$/;
/**
 * How OCR often reads an empty checkbox or radio ("O", "0", "(О", "П"): only trusted when several lines start
 * the same way.
 */
const GLYPH_LABEL = /^\(?([OoОо0CcСс@©®Пп])\)?\s+(\S.*)$/;
/** Several "A) …" options on one line. Only ")" counts here: "A." inside a sentence is too common. */
const INLINE_LABEL = /(^|\s)\(?([A-Za-zА-ЯЁЄІЇҐа-яёєіїґ]|\d{1,2})\)\s/g;

const MULTI_SELECT_HINT = new RegExp([
  'выберите (?:все|несколько)', 'отметьте (?:все|несколько)', 'укажите (?:все|несколько)', 'несколько (?:вариантов|ответов)',
  'все правильные', 'все верные',
  'оберіть (?:усі|всі|декілька|кілька)', 'виберіть (?:усі|всі|декілька|кілька)', 'позначте (?:усі|всі|декілька|кілька)',
  'декілька (?:варіантів|відповідей)', 'кілька (?:варіантів|відповідей)', 'усі правильні', 'всі правильні',
  'select all', 'choose all', 'check all', 'all that apply', 'multiple answers', 'more than one',
].join('|'), 'i');

/** OCR reads "ы" as "ьі" when it takes the word for Ukrainian ("Вьіберите"). No word has these letters together. */
const SPLIT_YERU = /([ьЬ])[іІi]/g;

function clean(text: string): string {
  return fixScripts(text.replace(/\s+/g, ' ').trim().replace(SPLIT_YERU, (_, sign) => (sign === 'Ь' ? 'Ы' : 'ы')));
}

export const TO_LATIN: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', к: 'k', п: 'n', і: 'i',
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', І: 'I',
};
const TO_CYRILLIC: Record<string, string> = Object.fromEntries(
  Object.entries(TO_LATIN).filter(([cyrillic]) => cyrillic !== 'п').map(([cyrillic, latin]) => [latin, cyrillic]),
);
const LATIN_LETTER = /[A-Za-z]/;
const CYRILLIC_LETTER = /[А-ЯЁЄІЇҐа-яёєіїґ]/;

/**
 * Undoes Latin/Cyrillic mix-ups the multi-language OCR makes: a word mixing both scripts gets its lookalike
 * letters in the word's main script ("Мeльбурн"), and in a mostly Latin line a word made only of Cyrillic
 * lookalikes becomes Latin ("O(log п)"). Latin words in Cyrillic lines ("KiB", "HTTPS") are left alone.
 */
export function fixScripts(line: string): string {
  const letters = [...line];
  const latin = letters.filter((char) => LATIN_LETTER.test(char)).length;
  const cyrillic = letters.filter((char) => CYRILLIC_LETTER.test(char)).length;
  const latinLine = latin >= 3 && latin >= (latin + cyrillic) * 0.75;
  return line.replace(/[A-Za-zА-ЯЁЄІЇҐа-яёєіїґ]+/g, (word) => {
    const chars = [...word];
    const wordLatin = chars.filter((char) => LATIN_LETTER.test(char)).length;
    const wordCyrillic = chars.length - wordLatin;
    if (wordLatin && wordCyrillic) {
      const map = wordLatin >= wordCyrillic ? TO_LATIN : TO_CYRILLIC;
      return chars.map((char) => map[char] ?? char).join('');
    }
    if (latinLine && wordCyrillic && chars.every((char) => TO_LATIN[char])) return chars.map((char) => TO_LATIN[char]).join('');
    return word;
  });
}

function parseLetterLabel(text: string): Pick<Item, 'family' | 'label' | 'key' | 'body'> | null {
  const match = LETTER_LABEL.exec(text);
  if (!match) return null;
  const char = match[1]!;
  const mark = match[2] ?? match[3]!;
  const body = match[4]!;
  const family: Family = /\d/.test(char) ? 'number' : /[A-Za-z]/.test(char) ? 'latin' : 'cyrillic';
  const opening = text.trimStart().startsWith('(') ? '(' : '';
  // A lookalike letter ("В", "С") is Latin or Cyrillic depending on its neighbours: compare by key.
  return { family, label: `${opening}${char}${mark}`, key: labelKey(char), body };
}

// Vertical strokes are ambiguous without a following label (e.g. "1 byte").
const CONTROL_STROKE = /^[|1lI](?:\s+|(?=[A-Za-zА-Яа-я]))/;
const CONTROL_CIRCLE = /^[OoОо0]\s*(?=[A-Za-zА-Яа-я])/;

export function normalizeChoice(option: ScreenOption): ScreenOption {
  if (option.label) return option;
  const text = option.text.trim();
  const body = BOX_LABEL.exec(text)?.[1] ?? RADIO_LABEL.exec(text)?.[1] ?? text.replace(CONTROL_STROKE, '').replace(CONTROL_CIRCLE, '');
  const parsed = parseLetterLabel(body);
  return parsed?.label && parsed.body ? { label: parsed.label, text: parsed.body } : option;
}

function classify(text: string, box: OcrBox): Item {
  const item: Item = { text, box };
  let match: RegExpExecArray | null;
  if ((match = BOX_LABEL.exec(text))) {
    const inner = parseLetterLabel(match[1]!);
    if (inner) return { ...item, ...inner, fromBox: true };
    return { ...item, family: 'box', label: '', key: '', body: match[1], fromBox: true };
  }
  if ((match = RADIO_LABEL.exec(text))) {
    const inner = parseLetterLabel(match[1]!);
    if (inner) return { ...item, ...inner };
    return { ...item, family: 'radio', label: '', key: '', body: match[1] };
  }
  if (CONTROL_CIRCLE.test(text)) {
    const inner = parseLetterLabel(text.replace(CONTROL_CIRCLE, ''));
    if (inner) return { ...item, ...inner };
  }
  if (CONTROL_STROKE.test(text)) {
    const inner = parseLetterLabel(text.replace(CONTROL_STROKE, ''));
    if (inner) return { ...item, ...inner, fromBox: true };
  }
  const lettered = parseLetterLabel(text);
  if (lettered) return { ...item, ...lettered };
  if ((match = BULLET_LABEL.exec(text))) return { ...item, family: 'bullet', label: '', key: '', body: match[1] };
  if ((match = GLYPH_LABEL.exec(text))) {
    const inner = parseLetterLabel(match[2]!);
    if (inner) return { ...item, ...inner };
    // A box or circle read as "O", "0" or "C" is the same glyph.
    const key = /[OoОо0CcСс]/.test(match[1]!) ? 'O' : match[1]!.toUpperCase();
    return { ...item, family: 'glyph', label: '', key, body: match[2] };
  }
  return item;
}

/** Families that may continue each other: "А) Б) В)" mixes lookalike letters both ways. */
function sameFamily(a: Family, b: Family): boolean {
  const letters = (f: Family) => f === 'latin' || f === 'cyrillic';
  return a === b || (letters(a) && letters(b));
}

/** A label or control on its own: the gap after it belongs to its option. */
const BARE_CONTROL = /^(?:\(?(?:\p{L}|\d{1,2})[).:\]]|[^\p{L}\d]{1,3})$/u;

/** Groups the words of a line into cells: a gap much wider than a space separates two columns. */
export function splitAtGaps(words: OcrCell[]): OcrCell[] {
  const cells: OcrCell[] = [];
  for (const word of words) {
    const text = word.text.trim();
    if (!text) continue;
    const last = cells.at(-1);
    if (last && (word.box.x0 - last.box.x1 < 1.5 * Math.max(height(last.box), height(word.box)) || BARE_CONTROL.test(last.text))) {
      last.text = `${last.text} ${text}`;
      last.box = union([last.box, word.box]);
    } else {
      cells.push({ text, box: word.box });
    }
  }
  return cells;
}

/** Splits "A) 3   B) 4   C) 5" read as one line into one item per option (boxes split by character share). */
function splitInline(line: OcrLine): OcrLine[] {
  const text = clean(line.text);
  const starts = [...text.matchAll(INLINE_LABEL)].map((match) => (match.index ?? 0) + match[1]!.length);
  if (starts.length < 2) return [{ ...line, text }];
  const width = line.box.x1 - line.box.x0;
  const parts: OcrLine[] = [];
  if (starts[0]! > 0) starts.unshift(0);
  starts.forEach((start, index) => {
    const end = starts[index + 1] ?? text.length;
    const part = text.slice(start, end).trim();
    if (!part) return;
    parts.push({
      text: part,
      confidence: line.confidence,
      box: {
        x0: line.box.x0 + Math.round((width * start) / text.length),
        x1: line.box.x0 + Math.round((width * end) / text.length),
        y0: line.box.y0,
        y1: line.box.y1,
      },
    });
  });
  return parts;
}

function height(box: OcrBox): number {
  return Math.max(1, box.y1 - box.y0);
}

function union(boxes: OcrBox[]): OcrBox {
  return {
    x0: Math.min(...boxes.map((b) => b.x0)),
    y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)),
    y1: Math.max(...boxes.map((b) => b.y1)),
  };
}

/** A wrapped option line: just below the option, indented at least to its text, without a label of its own. */
function continues(previous: Item, line: Item, optionStart: OcrBox): boolean {
  const gap = line.box.y0 - previous.box.y1;
  const lineHeight = height(previous.box);
  return gap >= -lineHeight / 2 && gap < lineHeight * 0.7 && line.box.x0 > optionStart.x0 + lineHeight * 0.4;
}

/** The label after `label` in its alphabet, in the same format: "b." → "c.", "Б)" → "В)", "2)" → "3)". */
function missingLabel(label: string): string {
  return label.replace(/[0-9]+|[A-Za-zА-ЯЁЄІЇҐа-яёєіїґ]/, (core) => {
    if (/^\d+$/.test(core)) return String(Number(core) + 1);
    const upper = core.toUpperCase();
    const cyrillic = CYRILLIC_LETTERS.indexOf(upper);
    const next = cyrillic >= 0 ? CYRILLIC_LETTERS[cyrillic + 1] ?? upper : String.fromCharCode(upper.charCodeAt(0) + 1);
    return core === upper ? next : next.toLowerCase();
  });
}

/** Cyrillic option labels in order (no Ё, Ґ, Й, Ъ, Ь: they do not label options). */
const CYRILLIC_LETTERS = 'АБВГДЕЄЖЗИІЇКЛМНОПРСТУФХЦЧШЩЭЮЯ';

/** An unlabeled (or garbled glyph-prefixed) line between two labeled options whose labels skip exactly one step. */
function fillsGap(run: Run, item: Item, next: Item | undefined): boolean {
  const canFill = !item.family || item.family === 'glyph' || item.family === 'radio' || item.family === 'box';
  if (!canFill || !next?.family || !sameFamily(next.family, run.family)) return false;
  if (run.family !== 'latin' && run.family !== 'cyrillic' && run.family !== 'number') return false;
  const last = run.options.at(-1)!;
  const expected = missingLabel(last.label);
  return labelKey(missingLabel(expected)) === next.key && Math.abs(item.box.x0 - last.first.x0) < height(item.box) * 2;
}

function isGlyphLookalike(item: Item): boolean {
  return (item.family === 'latin' || item.family === 'cyrillic' || item.family === 'number') && /^[O0]$/.test(item.key ?? '');
}

/** Whether a run starting at `head` is a run of boxes: the head looks like "О)" and the next line is "О …". */
function startsGlyphRun(head: Item, next: Item | undefined): boolean {
  return isGlyphLookalike(head) && next?.family === 'glyph' && next.key === 'O';
}

interface Run {
  start: number;
  end: number;
  options: Array<{ label: string; key: string; text: string; box: OcrBox; first: OcrBox }>;
  family: Family;
  fromBox?: boolean;
}

function findRuns(items: Item[]): Run[] {
  const runs: Run[] = [];
  for (let i = 0; i < items.length; i++) {
    const head = items[i]!;
    if (!head.family) continue;
    const glyphHead = startsGlyphRun(head, items[i + 1]);
    const run: Run = {
      start: i, end: i, family: glyphHead ? 'glyph' : head.family,
      fromBox: head.fromBox,
      options: [{
        label: glyphHead ? '' : head.label!, key: glyphHead ? 'O' : head.key!, text: head.body!, box: head.box, first: head.box,
      }],
    };
    let j = i + 1;
    for (; j < items.length; j++) {
      const item = items[j]!;
      const last = run.options.at(-1)!;
      // "☐" read as "О)" or "0." on one line of a run of "О …" boxes is one more box.
      if (run.family === 'glyph' && isGlyphLookalike(item)) {
        run.options.push({ label: '', key: run.options[0]!.key, text: item.body!, box: item.box, first: item.box });
      } else if (item.family && sameFamily(item.family, run.family)) {
        if (item.fromBox) run.fromBox = true;
        run.options.push({ label: item.label!, key: item.key!, text: item.body!, box: item.box, first: item.box });
      } else if (fillsGap(run, item, items[j + 1])) {
        // One option whose label OCR garbled ("Cs 7" or "O ©) O(n)" between "b." and "d."): it takes the missing label.
        if (item.fromBox) run.fromBox = true;
        const label = missingLabel(last.label);
        const rawBody = item.body ?? item.text;
        run.options.push({ label, key: labelKey(label), text: rawBody.replace(/^\S{1,3}\s+/, ''), box: item.box, first: item.box });
      } else if (!item.family && continues(items[j - 1]!, item, last.first)) {
        last.text = `${last.text} ${item.text}`;
        last.box = union([last.box, item.box]);
      } else {
        break;
      }
    }
    run.end = j;
    // A rejected run is not skipped over: its second line may start a real one.
    if (run.options.length >= 2 && validRun(run, items[i - 1])) {
      runs.push(run);
      i = j - 1;
    }
  }
  return runs;
}

const ASKS = /[?:？]\s*$/;

/**
 * Labels that make a list of options rather than prose: distinct letters or numbers, a repeated glyph, or boxes.
 * Plain bullets only count after a line that asks something, so a bulleted slide is not a test question.
 */
function validRun(run: Run, previous: Item | undefined): boolean {
  if (run.family === 'bullet') return previous !== undefined && ASKS.test(previous.text);
  if (run.family === 'glyph') return new Set(run.options.map((o) => o.key)).size === 1;
  if (run.family === 'latin' || run.family === 'cyrillic' || run.family === 'number') {
    return new Set(run.options.map((o) => o.key)).size === run.options.length;
  }
  return true;
}

/** Recognize a column even when each native control produces a different OCR token.
 * Keep weak lines only inside a regular run, never as independent question text. */
function alignedRows(lines: OcrLine[]): Set<OcrLine> {
  const rows = new Set<OcrLine>();
  for (let i = 0; i + 3 < lines.length; i++) {
    let prompt = lines[i]!;
    if (prompt.confidence < MIN_LINE_CONFIDENCE || !(ASKS.test(prompt.text) || MULTI_SELECT_HINT.test(prompt.text))) continue;
    // The selection instruction can wrap after its cue. A sentence ending
    // adjacent to the heading, before the larger option gap, belongs to it.
    const wrap = lines[i + 1]!;
    if (i + 4 < lines.length && !ASKS.test(prompt.text) && /[.:?!]$/.test(wrap.text.trim()) &&
        !classify(wrap.text, wrap.box).family &&
        wrap.box.y0 - prompt.box.y1 < lines[i + 2]!.box.y0 - wrap.box.y1 &&
        Math.abs(wrap.box.x0 - prompt.box.x0) < height(prompt.box)) {
      prompt = wrap;
      i++;
    }
    const first = lines[i + 1]!.box;
    const h = height(first);
    const step = lines[i + 2]!.box.y0 - first.y0;
    if (step < h * 1.15 || step > h * 4 || first.y0 - prompt.box.y1 > 4 * h) continue;
    const group: OcrLine[] = [];
    for (const row of lines.slice(i + 1, i + 1 + MAX_PLAIN_OPTIONS)) {
      const b = row.box;
      if (Math.abs(b.x0 - first.x0) > 2 * h || height(b) < h * 0.55 || height(b) > h * 1.8 ||
          Math.abs(b.y0 - first.y0 - step * group.length) > step * 0.4 ||
          row.text.length > MAX_PLAIN_OPTION_CHARS || ASKS.test(row.text)) break;
      group.push(row);
    }
    if (group.length < 3 || group.filter((r) => r.confidence >= MIN_LINE_CONFIDENCE).length < 2) continue;
    for (const row of group) rows.add(row);
    i += group.length;
  }
  return rows;
}

/** A checkbox read as half a bracket pair ("[Z", "J]", "[R]"), not a list or an interval ("[1, 2]", "[0 1]"). */
const BROKEN_BOX = /^(?:\[[^\s,;\]]{0,2}\s+[^\]]*$|\[[^\s,;\d]\]\s|[^\s[(,;]{0,2}\]\s)/u;
/** A row that starts with a token as short as a misread control or label. */
const SHORT_PREFIX = /^\S{1,3}\s+(?=\S)/;
/** Short words that really start an option: "На каждом шаге", "In a loop". */
const SHORT_WORD = /^(?:[авкояузійи]|без|для|до|за|из|или|как|на|над|не|ни|от|по|под|при|так|это|або|від|між|ні|над|під|та|це|чи|що|як|a|an|as|at|by|for|if|in|is|it|no|not|of|on|or|the|to|yes)\s/iu;

function classifyRow(line: OcrLine): Item {
  const item = classify(line.text, line.box);
  if (item.fromBox) return item;
  const tail = line.text.replace(SHORT_PREFIX, '');
  const inner = parseLetterLabel(tail);
  const bracket = BROKEN_BOX.test(line.text) && !LETTER_LABEL.test(line.text);
  if (inner && tail !== line.text) return { ...item, ...inner, fromBox: bracket || item.fromBox };
  if (bracket && tail !== line.text) return { ...item, family: 'box', key: '', label: '', body: tail, fromBox: true };
  return item;
}

/** The options of an aligned column. One "C", "О" or "–" at the start of a row is a word or a sign ("C compiler",
 * "С помощью цикла", "– 5"). It is a control only next to
 * readable boxes or when it repeats and nearly every other row has one too. */
function alignedRun(items: Item[], start: number, end: number): Run {
  const rows = items.slice(start, end);
  const ambiguous = (row: Item) => row.family === 'glyph' || row.family === 'bullet';
  const controls = rows.some((row) => row.family === 'box' || row.family === 'radio') || rows.filter(ambiguous).length >= 2 &&
    rows.filter((row) => row.family || (SHORT_PREFIX.test(row.text) && !SHORT_WORD.test(row.text))).length >= rows.length - 1;
  const options = rows.map((row) => ({
    label: row.family === 'glyph' ? '' : row.label ?? '', key: '',
    text: ambiguous(row) && !controls ? row.text : row.body ?? row.text, box: row.box, first: row.box,
  }));
  return { start, end, family: 'bullet', options, fromBox: rows.some((row) => row.fromBox) };
}

/** A labelled run from its first label on, such as "A) B) C)" or "1. 2.". */
function startsAtFirstLabel(run: Run): boolean {
  return ['latin', 'cyrillic', 'number'].includes(run.family) && run.options.some(({ key }) => key === 'A' || key === '1');
}

/** Whether marked options outrank an aligned column that is really prose, code or a page button next to them. */
function outranks(run: Run, column: Run, items: Item[]): boolean {
  if (startsAtFirstLabel(run)) {
    // Only rows with a misread label may extend the list: "ГП Четверта", not "Clear my choice".
    return run.start !== column.start || run.end >= column.end ||
      !items.slice(run.end, column.end).every((item) => SHORT_PREFIX.test(item.text));
  }
  if (run.options.length < 3) return false;
  const overlaps = run.start < column.end && run.end > column.start;
  const other = items.slice(column.start, overlaps ? Math.max(run.start, column.start) : column.end);
  // One unmarked row above the run is an option whose control was not read.
  return other.length >= 2 && other.every((item) => !item.family);
}

/** Options without labels: short lines right after a line that ends with "?" or ":". */
function plainRun(items: Item[]): Run | undefined {
  for (let i = 0; i < items.length - 2; i++) {
    if (!ASKS.test(items[i]!.text)) continue;
    const options: Run['options'] = [];
    let j = i + 1;
    for (; j < items.length && options.length < MAX_PLAIN_OPTIONS; j++) {
      const item = items[j]!;
      const previous = items[j - 1]!;
      const gap = item.box.y0 - previous.box.y1;
      if (item.text.length > MAX_PLAIN_OPTION_CHARS || /[?？]\s*$/.test(item.text) || gap > height(previous.box) * 3) break;
      options.push({ label: '', key: '', text: item.text, box: item.box, first: item.box });
    }
    if (options.length >= 2) return { start: i + 1, end: j, options, family: 'bullet' };
  }
  return undefined;
}

const overlapY = (a: OcrBox, b: OcrBox) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
const asksAbove = (text: string) => /[?？]/.test(text) || ASKS.test(text) || MULTI_SELECT_HINT.test(text);

/** What OCR makes of a drawn radio or checkbox before an option: "©", "@®", "~", "||", "(O", "[J". Not a sign or a bracket. */
const CONTROL_NOISE = /^(?:[([]?[©®@○]{1,3}[)\]]?\s+(?=\S)|(?:[([]?[|~*°]{1,3}|\([OО]?\)?|[OО]{2})\s+(?=[\p{L}\d]))/u;

/** A piece of an option without the control in front of it, and moved to where its text starts. */
function withoutNoise({ text, box }: OcrCell): OcrCell {
  const cleaned = clean(text);
  const rest = cleaned.replace(CONTROL_NOISE.test(cleaned) ? CONTROL_NOISE : BROKEN_BOX.test(cleaned) ? SHORT_PREFIX : '', '');
  const cut = cleaned.length - rest.length;
  return { text: rest, box: cut ? { ...box, x0: box.x0 + Math.round(((box.x1 - box.x0) * cut) / cleaned.length) } : box };
}

/**
 * A run made of whole options that were put together from their lines, with their labels or controls told apart.
 * `cells` are the pieces as read.
 */
function wholeRun(start: number, end: number, blocks: OcrCell[], cells: OcrCell[]): Run {
  let parsed = blocks.map(({ text, box }) => classify(text, box));
  // "QC)" next to "A)" and "B)" is a control read together with the label.
  if (parsed.filter((item) => item.label).length >= 2) {
    parsed = parsed.map((item) => (item.family ? item : classify(item.text.replace(/^\S(?=[A-Za-zА-ЯІЇЄҐ\d][).]\s)/u, ''), item.box)));
  }
  const keys = new Set(parsed.map((item) => item.key));
  const labelled = parsed.every((item) => item.label) && keys.size === parsed.length && (keys.has('A') || keys.has('1'));
  // One "C" or "О" at the start is a word. Next to other controls it is one more.
  const controls = parsed.filter((item) => item.family).length + cells.filter((cell) => CONTROL_NOISE.test(clean(cell.text))).length >= 2;
  return {
    start, end,
    family: labelled ? parsed[0]!.family! : 'bullet',
    fromBox: cells.filter((cell) => isBox(clean(cell.text))).length >= 2 || parsed.filter((item) => item.fromBox).length >= 2,
    options: withoutBoxLetters(parsed.map((item) => ({
      label: labelled ? item.label! : '', key: labelled ? item.key! : '',
      text: labelled || controls || item.fromBox ? item.body ?? item.text : item.text, box: item.box, first: item.box,
    }))),
  };
}

const isBox = (text: string) => BOX_LABEL.test(text) || BROKEN_BOX.test(text);

/** Options on cards of one size: each card is one option, however its text wraps and wherever it stands. */
function cardRun(items: Array<Item & { line: OcrLine }>): Run | undefined {
  const cards = new Map<string, { box: OcrBox; items: number[] }>();
  items.forEach(({ line: { card } }, index) => {
    if (!card) return;
    const id = [card.x0, card.y0, card.x1, card.y1].join();
    const known = cards.get(id);
    if (known) known.items.push(index);
    else cards.set(id, { box: card, items: [index] });
  });
  const width = ({ box }: { box: OcrBox }) => box.x1 - box.x0;
  const area = (group: Array<{ box: OcrBox }>) => group.reduce((sum, card) => sum + width(card) * height(card.box), 0);
  const text = (card: { items: number[] }) => card.items.map((index) => items[index]!.text).join(' ');
  let best: Array<{ box: OcrBox; items: number[] }> = [];
  for (const first of cards.values()) {
    // A long word can stretch its column.
    const group = [...cards.values()].filter((card) => Math.abs(width(card) - width(first)) <= width(first) * 0.25 &&
      height(card.box) <= height(first.box) * 3 && height(first.box) <= height(card.box) * 3);
    if (group.length < 2 || group.length > 16 ||
        group.some((card) => text(card).length > MAX_OPTION_CHARS)) continue;
    if (area(group) > area(best)) best = group;
  }
  if (!best.length) return undefined;
  // A shorter submit button can be as wide as a column in narrow grids.
  const tallest = Math.max(...best.map(({ box }) => height(box)));
  best = best.filter((card) => height(card.box) >= tallest * 0.65 || !isPageControl(text(card)));
  if (best.length < 2) return undefined;
  const own = best.flatMap((card) => card.items);
  const start = Math.min(...own);
  const end = Math.max(...own) + 1;
  const above = items.slice(0, start);
  const grid = union(best.map((card) => card.box));
  if (!above.slice(-3).some((item) => asksAbove(item.text) && item.box.y1 <= grid.y0)) {
    // A statement can introduce the choices. A Save button alone also appears under dashboards and menus.
    const prompt = above.at(-1);
    const button = items[end];
    if (!prompt || prompt.box.y1 > grid.y0 || grid.y0 - prompt.box.y1 > 3 * height(prompt.box) ||
        prompt.box.x1 <= grid.x0 || prompt.box.x0 >= grid.x1 || isPageControl(prompt.text) ||
        (prompt.text.match(/\p{L}+/gu)?.length ?? 0) < 3 || best.every((card) => isPageControl(text(card))) ||
        !button || button.box.y0 < grid.y1 || !isAnswerControl(button.text) || isTextField(button.text)) return undefined;
  }
  best.sort((a, b) => a.items[0]! - b.items[0]!);
  return wholeRun(start, end, best.map((card) => ({
    text: card.items.map((index) => withoutNoise(items[index]!).text).join(' ').replace(CONTROL_NOISE, ''),
    box: union(card.items.map((index) => items[index]!.box)),
  })), own.map((index) => items[index]!));
}

/** Options in columns without cards, right after a line that asks: "36    42    48", two by two, or wrapped in place. */
function columnRun(items: Array<Item & { line: OcrLine }>): Run | undefined {
  for (let i = 0; i < items.length - 1; i++) {
    if (!asksAbove(items[i]!.text)) continue;
    let end = i + 1;
    while (end < items.length && (items[end]!.line.cells || !isPageControl(items[end]!.text)) && !/[?？]\s*$/.test(items[end]!.text) &&
      items[end]!.box.y0 - Math.max(...items.slice(i, end).map((item) => item.box.y1)) <= height(items[end - 1]!.box) * 3) end++;
    // OCR can put a column after the button that is below it.
    const top = items[i]!.box.y1;
    const bottom = items[end]?.box.y0 ?? 0;
    const late = items.slice(end + 1).filter(({ box }) => box.y0 > top && box.y1 < bottom);
    const cells = [...items.slice(i + 1, end), ...late].flatMap((item): OcrCell[] => item.line.cells ?? [{ text: item.text, box: item.box }]);
    const parts = cells.map(withoutNoise).filter((part) => /[\p{L}\d]/u.test(part.text) && !/^[OО]$/u.test(part.text))
      .sort((a, b) => a.box.y0 - b.box.y0);
    const blocks: Array<OcrCell & { last: OcrBox }> = [];
    for (const part of parts) {
      const above = blocks.find(({ box, last }) => {
        const h = Math.max(height(part.box), height(last));
        const gap = part.box.y0 - last.y1;
        // A wrapped line starts under the text, or under the control in front of it.
        return Math.abs(part.box.x0 - box.x0) < h * 1.5 && gap > -h / 2 && gap < h && /^\p{Ll}/u.test(part.text);
      });
      if (above) {
        above.text = `${above.text} ${part.text}`;
        above.box = union([above.box, part.box]);
        above.last = part.box;
      } else {
        blocks.push({ ...part, last: part.box });
      }
    }
    const rows: OcrCell[][] = [];
    for (const { text, box } of blocks) {
      const row = rows.find((cells) => cells.some((cell) => overlapY(cell.box, box) > Math.min(height(cell.box), height(box)) / 2));
      if (row) row.push({ text, box });
      else rows.push([{ text, box }]);
    }
    const columns = rows[0]?.length ?? 0;
    // Uneven rows are a list next to something else.
    if (columns < 2 || blocks.length > MAX_PLAIN_OPTIONS || !rows.slice(0, -1).every((row) => row.length === columns) ||
        rows.at(-1)!.length > columns || blocks.some(({ text }) => text.length > MAX_PLAIN_OPTION_CHARS)) continue;
    const run = wholeRun(i + 1, end, rows.flatMap((row) => row.sort((a, b) => a.box.x0 - b.box.x0)), cells);
    if (!run.options.some((option) => option.label)) return run;
  }
  return undefined;
}

/** A checkbox read as a letter that is not a word: "Ш Мышь", "ГІ Принтер", "Г] Він". */
const BOX_LETTER = /^(?:[БГҐДЖЗЛМНПРТФХЦЧШЩ]|ГІ|Г[ПТ])[^\p{L}\d\s]{0,2}\s+(?=\S)/u;

/** Options without the checkboxes OCR read as letters. One such letter alone can be a word. */
function withoutBoxLetters(options: Run['options']): Run['options'] {
  if (options.filter((option) => BOX_LETTER.test(option.text)).length < 2) return options;
  return options.map((option) => ({ ...option, text: option.text.replace(BOX_LETTER, '') }));
}

/**
 * An unlabelled list without the buttons read as its last options. Undefined when nothing else is left, or when a text
 * field follows: then the lines under the question are code or a passage it is about.
 */
function withoutControls(run: Run, items: Array<Item & { line: OcrLine }>): Run | undefined {
  if (run.family !== 'bullet') return run;
  if (items.slice(run.start).some((item) => !item.line.control && isTextField(item.text))) return undefined;
  const options = run.options.slice(0, run.options.findLastIndex((option, i) => items[run.start + i]?.line.control || !isPageControl(option.text)) + 1);
  if (options.length < 2) return undefined;
  return { ...run, options: withoutBoxLetters(options.map((option) => ({ ...option, text: withoutNoise(option).text }))) };
}

/** The lines just above the options that belong to the question (no big vertical gap in between). */
function questionBlock(items: Item[], runStart: number): { block: Item[]; start: number } {
  const block: Item[] = [];
  let start = runStart;
  for (let i = runStart - 1; i >= 0; i--) {
    const item = items[i]!;
    const below = block[0] ?? items[runStart]!;
    if (below.box.y0 - item.box.y1 > height(item.box) * 3) break;
    block.unshift(item);
    start = i;
  }
  return { block, start };
}

/** True when sorted vertical spans leave a large non-text gap (likely a diagram or figure). */
function hasLargeNonTextGap(boxes: OcrBox[]): boolean {
  if (boxes.length < 2) return false;
  const sorted = [...boxes].sort((a, b) => a.y0 - b.y0);
  let maxY1 = sorted[0]!.y1;
  let prevHeight = height(sorted[0]!);
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!;
    const gap = cur.y0 - maxY1;
    if (gap > Math.max(prevHeight, height(cur)) * 3) return true;
    if (cur.y1 > maxY1) {
      maxY1 = cur.y1;
      prevHeight = height(cur);
    }
  }
  return false;
}

/**
 * The part of the screen with the question and its options. Undefined when blocks are disconnected (empty question
 * block, or a question prompt sits above a large gap) or a large non-text gap exists between question and options
 * (likely a diagram/figure): callers then use the full frame instead of cropping out the visual content.
 */
function screenArea(items: Item[], runStart: number, optionBoxes: OcrBox[]): OcrBox | undefined {
  const { block, start } = questionBlock(items, runStart);
  if (!block.length || items.slice(0, start).some((item) => ASKS.test(item.text))) return undefined;
  const top = Math.min(...block.map((item) => item.box.y0));
  const bottom = Math.max(...optionBoxes.map((box) => box.y1));
  const between = items.filter((item) => item.box.y1 >= top && item.box.y0 <= bottom).map((item) => item.box);
  const boxes = [...block.map((item) => item.box), ...between, ...optionBoxes];
  return hasLargeNonTextGap(boxes) ? undefined : union(boxes);
}

function capEnd(text: string, max: number): string {
  return text.length <= max ? text : `…${text.slice(text.length - max + 1)}`;
}

function capStart(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** Structures OCR lines (in reading order) as a question with options, or a plain question. */
export function structureScreenText(lines: OcrLine[]): StructuredScreen | undefined {
  const aligned = alignedRows(lines);
  const readableCards = new Set(lines.filter((line) => line.card && line.confidence >= MIN_LINE_CONFIDENCE)
    .map((line) => [line.card!.x0, line.card!.y0].join()));
  const items = lines
    .filter((line) => (aligned.has(line) || line.confidence >= MIN_LINE_CONFIDENCE ||
      (line.card && readableCards.has([line.card.x0, line.card.y0].join()) && /\p{L}{3}/u.test(line.text))) && clean(line.text))
    .flatMap((line) => splitInline(line).map((part) => aligned.has(line)
      ? { ...classifyRow(part), aligned: true, line }
      : { ...classify(part.text, part.box), aligned: false, line }));
  if (!items.length) return undefined;

  const marked = findRuns(items);
  const runs = [...marked];
  // Prefer a complete column over a short suffix of coincidentally identical markers.
  for (let i = 0; i < items.length; i++) {
    if (!items[i]!.aligned) continue;
    const start = i;
    while (items[i + 1]?.aligned) i++;
    const column = alignedRun(items, start, i + 1);
    const winner = marked.find((run) => outranks(run, column, items));
    if (!winner) {
      runs.push(column);
      continue;
    }
    // Weak rows were only let in as part of this column.
    const noise = new Set(items.slice(start, i + 1)
      .filter((item, k) => item.line.confidence < MIN_LINE_CONFIDENCE && (start + k < winner.start || start + k >= winner.end))
      .map((item) => item.line));
    if (noise.size) return structureScreenText(lines.filter((line) => !noise.has(line)));
  }
  const largest = runs.reduce<Run | undefined>((best, next) => (!best || next.options.length > best.options.length ? next : best), undefined);
  const labelled = largest?.options.some((option) => option.label);
  const columns = labelled ? undefined : columnRun(items);
  const found = largest ?? plainRun(items);
  // A separate card or column is stronger evidence than a word also used by the site's buttons.
  const run = cardRun(items) ?? columns ?? (found && withoutControls(found, items));
  if (!run) {
    return { text: { question: capEnd(items.map((item) => item.text).join('\n'), MAX_TEXT_CHARS), options: [], multiSelect: false } };
  }

  const before = items.slice(0, run.start);
  const question = capEnd(before.map((item) => item.text).join('\n'), MAX_QUESTION_CHARS);
  // Letter and number options are put in label order: a 2×2 grid is read column by column.
  const lettered = run.family === 'latin' || run.family === 'cyrillic' || run.family === 'number';
  const order = lettered ? labelOrder(run.options.map((option) => option.label)) : [];
  const ordered = lettered
    ? run.options.map((option, index) => ({ option, rank: order[index]! })).sort((a, b) => a.rank - b.rank).map(({ option }) => option)
    : run.options;
  const labels = lettered ? inOneAlphabet(ordered.map((option) => option.label)) : ordered.map((option) => option.label);
  const options: ScreenOption[] = ordered.map((option, index) => ({ label: labels[index]!, text: capStart(option.text, MAX_OPTION_CHARS) }));
  const multiSelect = run.family === 'box' || run.fromBox === true || MULTI_SELECT_HINT.test(question) ||
    items.slice(run.start, run.end).some((item) => item.line.control === 'checkbox');
  const optionBoxes = run.options.map((option) => option.box);
  const box = screenArea(items, run.start, optionBoxes);
  return {
    text: { question, options, multiSelect },
    ...(box ? { box } : {}),
    optionsBox: union(optionBoxes),
  };
}
