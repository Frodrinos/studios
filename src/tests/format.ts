/**
 * Turns a model's Tests answer string (and optional parsed OCR options) into the structured view data for the
 * Tests card: single-choice hero line, multi-select summary + option badges, plain direct answer, or plain prose.
 */
import type { AnswerLanguage, ScreenText } from '@/src/core/contracts';
import { splitReason } from '@/src/ocr/answer-reason';
import {
  answerLine,
  CHOICE_LIST_SEP,
  joinPrefixLine,
  parseAnswerLabelSelection,
  SEGMENT_PUNCTUATED_LABEL,
  splitChoiceReason,
} from '@/src/ocr/choice';
import { labelKey } from '@/src/ocr/structure';
import { plainAnswerText } from './answer-text';
import { getTestsStrings } from './i18n';
import type { ParsedTestsAnswer, TestsMultiItem } from './messages';

function cleanBadge(label: string): string {
  return label.replace(/[^0-9A-Za-zА-ЯЁЄІЇҐа-яёєіїґ]/g, '').toUpperCase();
}

/** Splits the model output into its first non-empty line and the remaining explanation lines. */
function splitFirstLine(raw: string): { first: string; rest: string } {
  const lines = raw.split('\n');
  const firstIndex = lines.findIndex((line) => line.trim().length > 0);
  if (firstIndex < 0) return { first: '', rest: '' };
  const first = lines[firstIndex]!.trim();
  const rest = lines
    .slice(firstIndex + 1)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
  return { first, rest };
}

/** Parses a multi-select answer line into structured badge+text items when options are known or unambiguously labelled. */
function parseMultiItems(line: string, screenText?: ScreenText): TestsMultiItem[] {
  const selection = parseAnswerLabelSelection(line);
  if (selection.keys.length < 2) return [];
  const uniqueKeys = [...new Set(selection.keys)];
  if (uniqueKeys.length < 2) return [];

  const hasOptions = Boolean(screenText?.options.length);
  // Without real option context, only turn unambiguous punctuated labels (e.g. "A) ..., C) ...") into badges;
  // bare numbers/decimals like "1.5, 2.5" or "2, 3" stay plain direct answers.
  if (!hasOptions && !selection.punctuated) return [];

  const byKey = new Map(
    (screenText?.options ?? [])
      .filter((opt) => opt.label)
      .map((opt) => [labelKey(opt.label), opt]),
  );
  if (hasOptions && byKey.size > 0 && !uniqueKeys.every((key) => byKey.has(key))) {
    return [];
  }

  // Extract inline "A) text, C) text" segments (including "B] text" and localized conjunctions).
  // Prefer the model's clean inline text over OCR text (e.g. "TCP" over garbled OCR "ТСР") once validated.
  const inlineParts = line.split(CHOICE_LIST_SEP).map((part) => part.trim()).filter(Boolean);
  const inlineMap = new Map<string, string>();
  let currentKey: string | undefined;
  for (const part of inlineParts) {
    const match = SEGMENT_PUNCTUATED_LABEL.exec(part);
    if (match) {
      currentKey = labelKey(match[1]!);
      const body = (match[4] ?? '').trim();
      if (body) inlineMap.set(currentKey, body);
    } else if (currentKey) {
      const existing = inlineMap.get(currentKey);
      if (existing) inlineMap.set(currentKey, `${existing}, ${part}`);
    }
  }

  return uniqueKeys.map((key) => {
    const ocrOpt = byKey.get(key);
    const badge = ocrOpt ? cleanBadge(ocrOpt.label) : key;
    const text = inlineMap.get(key) || ocrOpt?.text || '';
    return { badge, text };
  });
}

/** A code answer: a code block after the prefix or at the start, with at most a reason under it. */
const CODE_ANSWER = /^(?:[*_]{0,2}(?:ответ|відповідь|answer)[*_]{0,2}:[*_]{0,2}\s*)?(```[^\n`]*\n[\s\S]*?\n[ \t]*```)[ \t]*(?:\n([\s\S]*))?$/i;

/** An indented line of code, not a list or a sentence. */
const CODE_LINE = /^(?: {2,}|\t)\s*[^\s\-*•\p{Script=Cyrillic}].*[=()[\]{};:<>]|^(?: {2,}|\t)\s*(?:return|pass|end)\b/u;

/** Splits a code answer from the reason under it, or returns null when the answer is not code of several lines. */
function splitCode(reply: string): { code: string; rest: string } | null {
  const block = CODE_ANSWER.exec(reply);
  if (block) return block[2]?.includes('```') ? null : { code: block[1]!, rest: block[2]?.trim() ?? '' };

  // "Answer: def f(s):" with the body under it and no code block.
  const [first, ...below] = reply.split('\n');
  const start = answerLine(first!);
  if (!start || !CODE_LINE.test(below[0] ?? '')) return null;
  let end = below.findLastIndex((line) => CODE_LINE.test(line)) + 1;
  if (/^(?:[)\]}]|end\b)/.test(below[end] ?? '')) end += 1;
  return { code: ['```', start, ...below.slice(0, end), '```'].join('\n'), rest: below.slice(end).join('\n').trim() };
}

export function formatTestsAnswer(
  raw: string,
  language: AnswerLanguage,
  screenText?: ScreenText,
): ParsedTestsAnswer {
  const trimmed = joinPrefixLine(raw.replace(/\r\n/g, '\n').trim());
  const prefix = getTestsStrings(language).answer.prefix;

  const code = screenText?.options.length ? null : splitCode(trimmed);
  if (code) {
    return { kind: 'plain-direct', prefix, headline: code.code, why: code.rest, copyText: plainAnswerText(code.code) };
  }

  const { first, rest } = splitFirstLine(trimmed);
  const extracted = answerLine(first);

  if (extracted) {
    const split = screenText?.options.length ? splitChoiceReason(extracted, screenText) : splitReason(extracted);
    const headline = split?.answer ?? extracted;
    const why = [split?.reason, rest].filter(Boolean).join('\n');
    const multiItems = parseMultiItems(headline, screenText);
    if (multiItems.length >= 2) {
      const summary = multiItems.map((item) => item.badge).join(', ');
      return {
        kind: 'multi',
        prefix,
        summary,
        items: multiItems,
        why,
        copyText: plainAnswerText(multiItems.map(({ badge, text }) => (text ? `${badge}) ${text}` : badge)).join(', ')),
      };
    }

    const copyText = plainAnswerText(headline);
    if (screenText?.options.length) {
      return {
        kind: 'single',
        prefix,
        headline,
        why,
        copyText,
      };
    }

    return {
      kind: 'plain-direct',
      prefix,
      headline,
      why,
      copyText,
    };
  }

  return {
    kind: 'plain-prose',
    text: trimmed,
    copyText: plainAnswerText(trimmed),
  };
}
